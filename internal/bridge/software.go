package bridge

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/opensoha/soha-connect/internal/logging"
	"github.com/opensoha/soha-connect/internal/software"
)

type activeServerSoftwareCatalog struct {
	host *Host
}

func (catalog activeServerSoftwareCatalog) List(ctx context.Context, authorization string) ([]software.Item, error) {
	target, _ := ctx.Value(proxyTargetContextKey{}).(*url.URL)
	if target == nil && catalog.host != nil {
		target = catalog.host.target.Load()
	}
	if target == nil {
		return nil, errors.New("active server is unavailable")
	}
	serverCatalog, err := software.NewServerCatalog(target.String())
	if err != nil {
		return nil, err
	}
	return serverCatalog.List(ctx, authorization)
}

type softwareListResponse struct {
	Items []software.Package `json:"items"`
}

type softwareInstallTask struct {
	ID         string             `json:"id"`
	SoftwareID string             `json:"softwareId"`
	Name       string             `json:"name"`
	State      software.TaskState `json:"state"`
	Progress   int                `json:"progress"`
	Message    string             `json:"message"`
}

type softwareTaskResponse struct {
	Task softwareInstallTask `json:"task"`
}

type softwareLibrary struct {
	host              *Host
	catalog           software.Catalog
	installedSoftware func(context.Context) software.InstalledVersions
	client            *http.Client
	downloadDir       string
	openFile          func(string) error
	installMu         sync.Mutex
	tasksMu           sync.RWMutex
	tasks             map[string]softwareInstallTask
}

func newSoftwareLibrary(host *Host, catalog software.Catalog) *softwareLibrary {
	cacheDir, err := os.UserCacheDir()
	if err != nil {
		cacheDir = os.TempDir()
	}
	return &softwareLibrary{
		host:              host,
		catalog:           catalog,
		installedSoftware: software.DiscoverInstalled,
		client: &http.Client{
			Timeout:       30 * time.Minute,
			CheckRedirect: software.CheckRedirect,
		},
		downloadDir: filepath.Join(cacheDir, "Soha", "downloads"),
		tasks:       make(map[string]softwareInstallTask),
	}
}

func (library *softwareLibrary) ServeHTTP(writer http.ResponseWriter, request *http.Request) bool {
	switch {
	case request.URL.Path == "/app/v1/software":
		if request.Method != http.MethodGet {
			writeError(writer, http.StatusMethodNotAllowed, "method_not_allowed", "请求方法不受支持")
			return true
		}
		library.list(writer, request)
		return true
	case strings.HasPrefix(request.URL.Path, "/app/v1/software/tasks/"):
		if request.Method != http.MethodGet {
			writeError(writer, http.StatusMethodNotAllowed, "method_not_allowed", "请求方法不受支持")
			return true
		}
		library.getTask(writer, strings.TrimPrefix(request.URL.Path, "/app/v1/software/tasks/"))
		return true
	case strings.HasPrefix(request.URL.Path, "/app/v1/software/") && strings.HasSuffix(request.URL.Path, "/install"):
		if request.Method != http.MethodPost {
			writeError(writer, http.StatusMethodNotAllowed, "method_not_allowed", "请求方法不受支持")
			return true
		}
		id := strings.TrimSuffix(strings.TrimPrefix(request.URL.Path, "/app/v1/software/"), "/install")
		library.install(writer, request, id)
		return true
	default:
		return false
	}
}

func (library *softwareLibrary) list(writer http.ResponseWriter, request *http.Request) {
	if library.host != nil {
		if library.host.hasPendingSwitch() {
			writeError(writer, http.StatusServiceUnavailable, "server_switch_pending", "Server switch is pending")
			return
		}
		if library.host.credentialsBlocked.Load() {
			writeError(writer, http.StatusUnauthorized, "session_required", "请登录后查看软件目录")
			return
		}
	}
	items, err := library.loadCatalog(request.Context(), request.Header.Get("Authorization"))
	if err != nil {
		writeCatalogError(writer, request, err)
		return
	}
	writeJSON(writer, http.StatusOK, softwareListResponse{Items: software.Packages(request.Context(), items, library.installedSoftware)})
}

func (h *Host) softwareInstallContext() context.Context {
	if h == nil {
		return nil
	}
	h.sessionMu.Lock()
	defer h.sessionMu.Unlock()
	if !h.nativeScope.Authenticated || h.credentialsBlocked.Load() {
		return nil
	}
	if h.softwareInstallCtx == nil {
		ctx := context.WithValue(context.Background(), proxyTargetContextKey{}, h.target.Load())
		h.softwareInstallCtx, h.cancelSoftwareInstall = context.WithCancel(ctx)
	}
	return h.softwareInstallCtx
}

func (library *softwareLibrary) install(writer http.ResponseWriter, request *http.Request, id string) {
	session := library.host.softwareInstallContext()
	if session == nil {
		writeError(writer, http.StatusUnauthorized, "session_required", "请登录后安装软件")
		return
	}
	ctx, cancel := context.WithCancel(request.Context())
	defer cancel()
	stop := context.AfterFunc(session, cancel)
	defer stop()
	ctx = context.WithValue(ctx, proxyTargetContextKey{}, session.Value(proxyTargetContextKey{}))
	items, err := library.loadCatalog(ctx, request.Header.Get("Authorization"))
	if session.Err() != nil {
		writeError(writer, http.StatusConflict, "software_session_changed", "登录状态已变化，安装已取消")
		return
	}
	if err != nil {
		writeCatalogError(writer, request, err)
		return
	}
	item, artifact, ok := software.Find(items, id, runtime.GOOS, runtime.GOARCH)
	if !ok {
		writeError(writer, http.StatusNotFound, "software_not_found", "未找到适用于当前设备的软件")
		return
	}
	if !library.installMu.TryLock() {
		writeError(writer, http.StatusConflict, "install_busy", "已有软件正在下载，请稍后再试")
		return
	}
	task := softwareInstallTask{
		ID:         newTaskID(),
		SoftwareID: item.ID,
		Name:       item.Name,
		State:      software.Queued,
		Message:    "等待下载",
	}
	library.setTask(task)
	go func() {
		defer library.installMu.Unlock()
		library.runInstall(session, task.ID, item, artifact)
	}()
	writeJSON(writer, http.StatusAccepted, softwareTaskResponse{Task: task})
}

func writeCatalogError(writer http.ResponseWriter, request *http.Request, err error) {
	var upstream *software.UpstreamStatusError
	if errors.As(err, &upstream) {
		switch upstream.StatusCode {
		case http.StatusUnauthorized:
			logging.Log.Warn("software catalog request unauthorized", "request_id", request.Header.Get("X-Request-Id"), "component", "software", "event", "app.software.catalog_unauthorized", "upstream_status", upstream.StatusCode)
			writeError(writer, http.StatusUnauthorized, "unauthorized", "登录已过期，请重新登录")
			return
		case http.StatusForbidden:
			logging.Log.Warn("software catalog request forbidden", "request_id", request.Header.Get("X-Request-Id"), "component", "software", "event", "app.software.catalog_forbidden", "upstream_status", upstream.StatusCode)
			writeError(writer, http.StatusForbidden, "forbidden", "无权访问软件目录")
			return
		default:
			logging.Log.Error("software catalog upstream failed", "request_id", request.Header.Get("X-Request-Id"), "component", "software", "event", "app.software.catalog_unavailable", "upstream_status", upstream.StatusCode)
			writeError(writer, http.StatusServiceUnavailable, "catalog_unavailable", "软件目录暂不可用")
			return
		}
	}
	logging.Log.Error("software catalog is unavailable", "request_id", request.Header.Get("X-Request-Id"), "component", "software", "event", "app.software.catalog_unavailable", "error_type", logging.ErrorType(err), "error", err.Error())
	writeError(writer, http.StatusServiceUnavailable, "catalog_unavailable", "软件目录暂不可用")
}

func (library *softwareLibrary) loadCatalog(ctx context.Context, authorization string) ([]software.Item, error) {
	items, err := library.catalog.List(ctx, authorization)
	if err != nil {
		return nil, err
	}
	if err := software.ValidateCatalog(items); err != nil {
		return nil, err
	}
	return items, nil
}

func (library *softwareLibrary) getTask(writer http.ResponseWriter, id string) {
	library.tasksMu.RLock()
	task, ok := library.tasks[id]
	library.tasksMu.RUnlock()
	if !ok {
		writeError(writer, http.StatusNotFound, "task_not_found", "安装任务不存在")
		return
	}
	writeJSON(writer, http.StatusOK, softwareTaskResponse{Task: task})
}

var errSoftwareSessionChanged = errors.New("software install session changed")

func (library *softwareLibrary) runInstall(ctx context.Context, taskID string, item software.Item, artifact software.Artifact) {
	library.updateTask(taskID, software.Downloading, 0, "正在下载安装包")
	path, err := software.Download(ctx, library.client, library.downloadDir, item, artifact, func(state software.TaskState, percent int, message string) {
		library.updateTask(taskID, state, percent, message)
	})
	if err != nil {
		if ctx.Err() != nil {
			library.updateTask(taskID, software.Failed, 0, "登录状态已变化，安装已取消")
			return
		}
		logging.Log.Error("software download failed", "component", "software", "event", "app.software.download_failed", "software_id", item.ID, "task_id", taskID, "error_type", logging.ErrorType(err))
		library.updateTask(taskID, software.Failed, 0, "安装包下载或校验失败")
		return
	}
	if err := library.openInstaller(ctx, taskID, path); err != nil {
		if errors.Is(err, errSoftwareSessionChanged) {
			if err := os.RemoveAll(filepath.Dir(path)); err != nil {
				logging.Log.Warn("cancelled software installer cleanup failed", "component", "software", "event", "app.software.cleanup_failed", "task_id", taskID, "error_type", logging.ErrorType(err))
			}
			library.updateTask(taskID, software.Failed, 0, "登录状态已变化，安装已取消")
			return
		}
		library.updateTask(taskID, software.Failed, 100, "无法打开系统安装器")
		return
	}
	library.updateTask(taskID, software.Completed, 100, "安装器已打开")
}

func (library *softwareLibrary) openInstaller(ctx context.Context, taskID, path string) error {
	// Serialize the process start with changes to the authenticated session.
	library.host.sessionMu.Lock()
	defer library.host.sessionMu.Unlock()
	if library.host.softwareInstallCtx != ctx || ctx.Err() != nil {
		return errSoftwareSessionChanged
	}
	library.updateTask(taskID, software.Opening, 100, "正在打开系统安装器")
	if library.openFile == nil {
		return errors.New("system installer launcher is unavailable")
	}
	return library.openFile(path)
}

func (library *softwareLibrary) setTask(task softwareInstallTask) {
	library.tasksMu.Lock()
	library.tasks[task.ID] = task
	library.tasksMu.Unlock()
}

func (library *softwareLibrary) updateTask(id string, state software.TaskState, progress int, message string) {
	library.tasksMu.Lock()
	task := library.tasks[id]
	task.State = state
	task.Progress = progress
	task.Message = message
	library.tasks[id] = task
	library.tasksMu.Unlock()
}

func newTaskID() string {
	value := make([]byte, 16)
	if _, err := rand.Read(value); err != nil {
		return fmt.Sprintf("task-%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(value)
}

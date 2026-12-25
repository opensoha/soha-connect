package software

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/opensoha/soha-connect/internal/cleanup"
)

type TaskState string

const (
	Queued      TaskState = "queued"
	Downloading TaskState = "downloading"
	Verifying   TaskState = "verifying"
	Opening     TaskState = "opening"
	Completed   TaskState = "completed"
	Failed      TaskState = "failed"
)

func Download(ctx context.Context, client *http.Client, downloadDir string, item Item, artifact Artifact, progress func(TaskState, int, string)) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if err := os.MkdirAll(downloadDir, 0o700); err != nil {
		return "", err
	}
	directory, err := os.MkdirTemp(downloadDir, item.ID+"-")
	if err != nil {
		return "", err
	}
	keep := false
	defer func() {
		if !keep {
			_ = os.RemoveAll(directory)
		}
	}()

	partialName := ".download.part"
	if strings.EqualFold(strings.TrimRight(artifact.FileName, " ."), partialName) {
		partialName = ".download.tmp"
	}
	partialPath := filepath.Join(directory, partialName)
	file, err := os.OpenFile(partialPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return "", err
	}
	hash := sha256.New()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, artifact.URL, nil)
	if err != nil {
		_ = file.Close()
		return "", err
	}
	if artifact.Authorization != "" {
		request.Header.Set("Authorization", artifact.Authorization)
	}
	response, err := client.Do(request)
	if err != nil {
		_ = file.Close()
		return "", err
	}
	defer cleanup.Close(response.Body)
	if response.StatusCode != http.StatusOK {
		_ = file.Close()
		return "", fmt.Errorf("unexpected download status %d", response.StatusCode)
	}

	writer := &softwareDownloadWriter{
		writer: io.MultiWriter(file, hash),
		total:  artifact.Size,
		onProgress: func(percent int) {
			progress(Downloading, percent, "正在下载安装包")
		},
	}
	written, copyErr := io.Copy(writer, io.LimitReader(response.Body, artifact.Size+1))
	closeErr := file.Close()
	if copyErr != nil {
		return "", copyErr
	}
	if closeErr != nil {
		return "", closeErr
	}
	if written != artifact.Size {
		return "", fmt.Errorf("downloaded size %d does not match expected size %d", written, artifact.Size)
	}
	progress(Verifying, 100, "正在校验安装包")
	if !strings.EqualFold(hex.EncodeToString(hash.Sum(nil)), artifact.SHA256) {
		return "", errors.New("software package checksum mismatch")
	}

	finalPath := filepath.Join(directory, artifact.FileName)
	if err := os.Rename(partialPath, finalPath); err != nil {
		return "", err
	}
	// ponytail: completed installers remain cached; add age-based cleanup once retention is defined.
	keep = true
	return finalPath, nil
}

type softwareDownloadWriter struct {
	writer     io.Writer
	total      int64
	written    int64
	percent    int
	onProgress func(int)
}

func (writer *softwareDownloadWriter) Write(data []byte) (int, error) {
	written, err := writer.writer.Write(data)
	writer.written += int64(written)
	percent := int(writer.written * 100 / writer.total)
	if percent > 100 {
		percent = 100
	}
	if percent != writer.percent {
		writer.percent = percent
		writer.onProgress(percent)
	}
	return written, err
}

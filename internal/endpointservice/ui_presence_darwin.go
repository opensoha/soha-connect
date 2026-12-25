//go:build darwin && cgo

package endpointservice

/*
#cgo LDFLAGS: -framework Security -framework CoreFoundation
#include <stdlib.h>
int soha_verify_ui_code_path(const char *path, const char *requirement);
int soha_verify_ui_code_audit(const unsigned int *words, const char *requirement, const char *expected_path, const char *expected_bundle);
*/
import "C"

import (
	"errors"
	"fmt"
	"net"
	"path/filepath"
	"strings"
	"unsafe"

	"github.com/opensoha/soha-connect/internal/appidentity"
)

func parseDarwinCodeRequirement(identity string) (string, error) {
	if strings.HasPrefix(identity, "cdhash:") {
		hash := strings.TrimPrefix(identity, "cdhash:")
		if len(hash) != 20*2 && len(hash) != 32*2 {
			return "", errors.New("macOS code identity must contain a 40 or 64 character CodeDirectory hash")
		}
		for i := 0; i < len(hash); i++ {
			if (hash[i] < '0' || hash[i] > '9') && (hash[i] < 'a' || hash[i] > 'f') {
				return "", errors.New("macOS CodeDirectory hash must be lowercase hexadecimal")
			}
		}
		return `cdhash H"` + hash + `"`, nil
	}
	if strings.HasPrefix(identity, "team:") {
		value := strings.TrimPrefix(identity, "team:")
		slash := strings.IndexByte(value, '/')
		if slash != 10 || len(value) <= slash+1 {
			return "", errors.New("macOS publisher identity must contain a 10 character team ID and bundle identifier")
		}
		team, bundle := value[:slash], value[slash+1:]
		for i := 0; i < len(team); i++ {
			if (team[i] < 'A' || team[i] > 'Z') && (team[i] < '0' || team[i] > '9') {
				return "", errors.New("macOS team ID must contain only uppercase letters and digits")
			}
		}
		for i := 0; i < len(bundle); i++ {
			if (bundle[i] < 'A' || bundle[i] > 'Z') && (bundle[i] < 'a' || bundle[i] > 'z') &&
				(bundle[i] < '0' || bundle[i] > '9') && bundle[i] != '-' && bundle[i] != '.' {
				return "", errors.New("macOS bundle identifier contains an unsupported character")
			}
		}
		return `anchor apple generic and identifier "` + bundle + `" and certificate leaf[subject.OU] = "` + team + `"`, nil
	}
	return "", errors.New("macOS code identity must use cdhash:<hash> or team:<team-id>/<bundle-id>")
}

func NewUIProcessPresence(config Config) (*UIProcessPresence, error) {
	if config.UIExecutable == "" && config.UICodeIdentity == "" {
		return nil, nil
	}
	requirement, err := parseDarwinCodeRequirement(config.UICodeIdentity)
	if err != nil || config.AllowedUserUID == nil {
		return nil, errors.New("macOS UI presence requires a valid code identity and desktop UID")
	}
	resolvedExecutable, err := filepath.EvalSymlinks(config.UIExecutable)
	if err != nil {
		return nil, errors.New("macOS UI executable path cannot be resolved")
	}
	if err := verifyDarwinUICodePath(resolvedExecutable, requirement); err != nil {
		return nil, err
	}
	bundlePath := ""
	if strings.HasSuffix(resolvedExecutable, appidentity.MacUI) {
		bundlePath = strings.TrimSuffix(resolvedExecutable, appidentity.MacUI)
	}
	return &UIProcessPresence{verify: func(connection net.Conn) error {
		token, err := darwinNativePeer(connection)
		if err != nil || token[0] != *config.AllowedUserUID || token[1] != *config.AllowedUserUID || token[3] != *config.AllowedUserUID || token[5] == 0 {
			return errors.New("UI process does not match the enrolled desktop user")
		}
		if err := verifyDarwinUICodeAudit(token, requirement, resolvedExecutable, bundlePath); err != nil {
			return err
		}
		after, err := darwinNativePeer(connection)
		if err != nil || after != token {
			return errors.New("UI process changed during code verification")
		}
		return nil
	}, verifyAdmission: func(connection net.Conn) error {
		token, err := darwinNativePeer(connection)
		if err != nil || token[0] != *config.AllowedUserUID || token[6] == 0 {
			return errors.New("UI process has no authenticated desktop session")
		}
		return darwinNativeConsole(*config.AllowedUserUID, token[6])
	}}, nil
}

func verifyDarwinUICodePath(path, requirement string) error {
	cPath, cRequirement := C.CString(path), C.CString(requirement)
	defer C.free(unsafe.Pointer(cPath))
	defer C.free(unsafe.Pointer(cRequirement))
	if status := C.soha_verify_ui_code_path(cPath, cRequirement); status != 0 {
		return fmt.Errorf("UI code does not match the administrator-pinned code identity (OSStatus %d)", int(status))
	}
	return nil
}

func verifyDarwinUICodeAudit(token [8]uint32, requirement, expectedPath, expectedBundle string) error {
	cRequirement := C.CString(requirement)
	cPath := C.CString(expectedPath)
	cBundle := C.CString(expectedBundle)
	defer C.free(unsafe.Pointer(cRequirement))
	defer C.free(unsafe.Pointer(cPath))
	defer C.free(unsafe.Pointer(cBundle))
	if status := C.soha_verify_ui_code_audit((*C.uint)(unsafe.Pointer(&token[0])), cRequirement, cPath, cBundle); status != 0 {
		return fmt.Errorf("UI code does not match the administrator-pinned code identity (OSStatus %d)", int(status))
	}
	return nil
}

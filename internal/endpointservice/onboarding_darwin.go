//go:build darwin && cgo

package endpointservice

/*
#include <stdlib.h>
int ni_code(const unsigned int *, const char *, const char *);
*/
import "C"

import (
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"unsafe"

	"github.com/opensoha/soha-connect/internal/appidentity"
)

func NewDarwinOnboardingService(directory, version, allocator string, uid uint32) (*OnboardingService, error) {
	helper, err := os.Executable()
	bundle := appidentity.InstalledMacBundle(helper, appidentity.MacHelper)
	if err != nil || bundle == "" {
		return nil, errors.New("managed service requires the installed macOS bundle")
	}
	resolved, err := filepath.EvalSymlinks(helper)
	if err != nil || resolved != helper {
		return nil, errors.New("managed service bundle cannot be symlinked")
	}
	result, err := exec.Command("/usr/bin/codesign", "-dv", "--verbose=4", helper).CombinedOutput()
	if err != nil {
		return nil, errors.New("managed service signing identity is unavailable")
	}
	var team string
	for _, line := range strings.Split(string(result), "\n") {
		if value, ok := strings.CutPrefix(line, "TeamIdentifier="); ok {
			team = value
			break
		}
	}
	identity := "team:" + team + "/com.opensoha.app"
	requirement, err := parseDarwinCodeRequirement(identity)
	if err != nil {
		return nil, errors.New("managed service requires a Developer ID signed helper")
	}
	const developerID = ` and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate 1[field.1.2.840.113635.100.6.2.6] exists`
	helperRequirement := `anchor apple generic and identifier "com.opensoha.network-service" and certificate leaf[subject.OU] = "` + team + `"` + developerID
	requirement += developerID
	if verifyDarwinUICode(0, helper, helperRequirement) != nil || verifyDarwinUICode(0, bundle, requirement) != nil {
		return nil, errors.New("managed service requires a matching Developer ID signed App")
	}
	executable := bundle + appidentity.MacUI
	store := &darwinOnboardingStore{
		onboardingStore: unixOnboardingStore{filepath.Join(directory, unixOnboardingFilename)},
		publisherPath:   filepath.Join(directory, "desktop-publisher.json"),
		executable:      executable,
		publisher:       identity,
		uid:             uid,
		verifyLegacy: func() error {
			legacy := appidentity.MacLegacyInstalledBundle + appidentity.MacUI
			actual, err := filepath.EvalSymlinks(legacy)
			if err != nil || actual != legacy {
				return errors.New("the original Soha.app must be available at its enrolled path")
			}
			return verifyDarwinUICode(0, appidentity.MacLegacyInstalledBundle, requirement)
		},
	}
	service, err := newUnixOnboardingService(directory, executable, identity, version, allocator, uid, store,
		func(connection net.Conn, uid uint32, executable string) (onboardingPeer, error) {
			token, err := darwinNativePeer(connection)
			if err != nil || token[0] != uid || token[1] != uid || token[3] != uid || token[5] == 0 || token[6] == 0 || token[7] == 0 ||
				darwinNativeConsole(uid, token[6]) != nil || !verifyDarwinOnboardingCode(token, requirement, bundle) {
				return onboardingPeer{}, errors.New("endpoint onboarding requires the signed App in the selected console session")
			}
			after, err := darwinNativePeer(connection)
			if err != nil || after != token {
				return onboardingPeer{}, errors.New("endpoint onboarding peer changed during verification")
			}
			return onboardingPeer{uid: uid, executable: executable}, nil
		})
	if err != nil {
		return nil, err
	}
	if err := store.pinPublisher(service.state); err != nil {
		return nil, err
	}
	return service, nil
}

func verifyDarwinOnboardingCode(token [8]uint32, requirement, bundlePath string) bool {
	signingRequirement, bundle := C.CString(requirement), C.CString(bundlePath)
	defer C.free(unsafe.Pointer(signingRequirement))
	defer C.free(unsafe.Pointer(bundle))
	return C.ni_code((*C.uint)(unsafe.Pointer(&token[0])), signingRequirement, bundle) == 0
}

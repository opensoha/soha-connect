//go:build darwin && cgo

#include <CoreFoundation/CoreFoundation.h>
#include <Security/Security.h>
#include <string.h>

int soha_verify_ui_code_path(const char *path, const char *requirement) {
    CFStringRef text = CFStringCreateWithCString(NULL, requirement, kCFStringEncodingUTF8);
    SecRequirementRef expected = NULL;
    OSStatus status = text ? SecRequirementCreateWithString(text, kSecCSDefaultFlags, &expected) : errSecParam;
    if (text) CFRelease(text);
    if (status != errSecSuccess) return (int)status;
    CFURLRef url = CFURLCreateFromFileSystemRepresentation(NULL, (const UInt8 *)path, strlen(path), false);
    SecStaticCodeRef code = NULL;
    status = url ? SecStaticCodeCreateWithPath(url, kSecCSDefaultFlags, &code) : errSecParam;
    if (status == errSecSuccess) status = SecStaticCodeCheckValidity(code, kSecCSStrictValidate, expected);
    if (code) CFRelease(code);
    if (url) CFRelease(url);
    CFRelease(expected);
    return (int)status;
}

int soha_verify_ui_code_audit(const unsigned int *words, const char *requirement, const char *expected_path, const char *expected_bundle) {
    audit_token_t token;
    memcpy(&token, words, sizeof(token));
    CFDataRef data = CFDataCreate(NULL, (const UInt8 *)&token, sizeof(token));
    const void *keys[] = { kSecGuestAttributeAudit };
    const void *values[] = { data };
    CFDictionaryRef attrs = data ? CFDictionaryCreate(NULL, keys, values, 1, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks) : NULL;
    CFStringRef text = CFStringCreateWithCString(NULL, requirement, kCFStringEncodingUTF8);
    SecRequirementRef expected = NULL;
    OSStatus status = (attrs && text) ? SecRequirementCreateWithString(text, kSecCSDefaultFlags, &expected) : errSecParam;
    SecCodeRef code = NULL;
    if (status == errSecSuccess) status = SecCodeCopyGuestWithAttributes(NULL, attrs, kSecCSDefaultFlags, &code);
    if (status == errSecSuccess) status = SecCodeCheckValidity(code, kSecCSStrictValidate, expected);
    CFURLRef url = NULL;
    if (status == errSecSuccess) status = SecCodeCopyPath(code, kSecCSDefaultFlags, &url);
    if (status == errSecSuccess && url != NULL) {
        char actual[4096];
        if (!CFURLGetFileSystemRepresentation(url, true, (UInt8 *)actual, sizeof(actual))) {
            status = errSecCSReqFailed;
        } else {
            size_t len = strlen(actual);
            while (len > 1 && actual[len - 1] == '/') {
                actual[--len] = '\0';
            }
            int matchPath = expected_path && expected_path[0] != '\0' && strcmp(actual, expected_path) == 0;
            int matchBundle = expected_bundle && expected_bundle[0] != '\0' && strcmp(actual, expected_bundle) == 0;
            if (!matchPath && !matchBundle) {
                status = errSecCSReqFailed;
            }
        }
    }
    if (url) CFRelease(url);
    if (code) CFRelease(code);
    if (expected) CFRelease(expected);
    if (text) CFRelease(text);
    if (attrs) CFRelease(attrs);
    if (data) CFRelease(data);
    return (int)status;
}

#!/usr/bin/env bash
set -euo pipefail

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

verify_app() {
  local app="$1" helper="$1/Contents/Library/Helpers/soha-app-service" requirement
  [[ -x "$app/Contents/MacOS/soha-app" && -x "$helper" && ! -L "$app" && ! -L "$helper" ]] || fail "Missing or unsafe macOS App or Helper in $app"
  if [[ "$MODE" == test ]]; then
    codesign --verify --deep --strict "$app"
    codesign --verify --strict "$helper"
    return
  fi
  requirement="anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = \"$team\""
  codesign --verify --deep --strict -R "=$requirement and identifier \"com.opensoha.app\"" "$app"
  codesign --verify --strict -R "=$requirement and identifier \"com.opensoha.network-service\"" "$helper"
}

case "$MODE" in
  production)
    team="${SOHA_MACOS_TEAM_ID:-}"
    [[ "$team" =~ ^[A-Z0-9]{10}$ ]] || fail "Set SOHA_MACOS_TEAM_ID to the trusted 10-character Apple Team ID."
    ;;
  test) ;;
  *) fail "Unknown macOS verification mode" ;;
esac
if [[ "$1" == *.app ]]; then
  verify_app "$1"
  exit 0
fi
archive="$1/soha-app-v$VERSION-darwin-arm64"
work="$(mktemp -d "$RUNNER_TEMP/verify-macos.XXXXXXXX")"
mounted=false
cleanup() {
  if $mounted; then hdiutil detach "$work/image" || exit 1; fi
  rm -rf "$work"
}
trap cleanup EXIT
ditto -x -k "$archive.zip" "$work/zip"
verify_app "$work/zip/Soha Connect.app"
hdiutil verify "$archive.dmg"
if [[ "$MODE" == production ]]; then
  spctl --assess --type execute --verbose=4 "$work/zip/Soha Connect.app"
  xcrun stapler validate "$work/zip/Soha Connect.app"
  xcrun stapler validate "$archive.dmg"
  hdiutil attach -nobrowse -readonly -mountpoint "$work/image" "$archive.dmg"
  mounted=true
  verify_app "$work/image/Soha Connect.app"
fi

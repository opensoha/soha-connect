#!/usr/bin/env bash
set -euo pipefail

verify_app() {
  local app="$1" helper="$1/Contents/Library/Helpers/soha-app-service" requirement
  [[ -x "$app/Contents/MacOS/soha-app" && -x "$helper" && ! -L "$app" && ! -L "$helper" ]] || exit 1
  if [[ "$MODE" == test ]]; then
    codesign --verify --deep --strict "$app"
    codesign --verify --strict "$helper"
    return
  fi
  [[ "$MODE" == production ]] || exit 1
  if [[ -z "$team" ]]; then
    team="$(codesign --display --verbose=4 "$app" 2>&1 | sed -n 's/^TeamIdentifier=//p')"
    [[ "$team" =~ ^[A-Z0-9]{10}$ ]] || exit 1
  fi
  requirement="anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = \"$team\""
  codesign --verify --deep --strict -R "=$requirement and identifier \"com.opensoha.app\"" "$app"
  codesign --verify --strict -R "=$requirement and identifier \"com.opensoha.network-service\"" "$helper"
}

team=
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

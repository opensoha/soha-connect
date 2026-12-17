#!/usr/bin/env bash
set -euo pipefail
umask 077
key="$(mktemp "$RUNNER_TEMP/notary.XXXXXXXX")"
trap 'rm -f "$key"' EXIT
printf '%s' "$MACOS_NOTARY_KEY" | base64 --decode > "$key"
unset MACOS_NOTARY_KEY
xcrun notarytool submit "$1" --key "$key" --key-id "$MACOS_NOTARY_KEY_ID" --issuer "$MACOS_NOTARY_ISSUER" --wait
xcrun stapler staple "$2"
xcrun stapler validate "$2"

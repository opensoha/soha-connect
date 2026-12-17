#!/bin/sh
set -eu

adb=$1
kind=$2
apk=$3
package=$4
device=${SOHA_ANDROID_DEVICE_ID:-${DEVICE_ID:-}}

devices=$("$adb" devices)
devices=$(printf '%s\n' "$devices" | awk -v kind="$kind" '
  $2 == "device" && (($1 ~ /^emulator-/) == (kind == "emulator")) { print $1 }
')
if [ -z "$device" ]; then
    set -f
    set -- $devices
    if [ "$#" -ne 1 ]; then
        printf 'Expected one connected %s Android device, found %s. Use DEVICE_ID=<serial> (see adb devices).\n' "$kind" "$#" >&2
        exit 1
    fi
    device=$1
elif ! printf '%s\n' "$devices" | grep -Fxq -- "$device"; then
    printf 'Android device %s is not an online %s target.\n' "$device" "$kind" >&2
    exit 1
fi

"$adb" -s "$device" install -r "$apk"
"$adb" -s "$device" shell am start -n "$package/com.wails.app.MainActivity"

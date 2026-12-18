#!/bin/sh
set -eu

PATH=/usr/bin:/bin:/usr/sbin:/sbin
export PATH
umask 077

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

team_id() {
  output=$(/usr/bin/codesign --display --verbose=4 "$1" 2>&1) || return 1
  printf '%s\n' "$output" | /usr/bin/sed -n 's/^TeamIdentifier=//p'
}

valid_team() {
  [ "${#1}" = 10 ] && case $1 in
    *[!ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789]*) return 1 ;;
    *) return 0 ;;
  esac
}

developer_id_requirement() {
  printf '%s' "anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = \"$1\""
}

protected() {
  [ ! -L "$1" ] && [ "$(/usr/bin/stat -f %u "$1")" = 0 ] &&
    [ "$((0$(/usr/bin/stat -f %Lp "$1") & 022))" -eq 0 ]
}

exists() {
  [ -e "$1" ] || [ -L "$1" ]
}

[ "$(/usr/bin/id -u)" = 0 ] || fail 'Administrator authorization is required.'
team=
adhoc=false
case ${1:-} in
  --team-id)
    team=${2:-}
    valid_team "$team" || fail 'Supply the trusted Apple Developer Team ID.'
    shift 2
    ;;
  --development-adhoc) adhoc=true; shift ;;
esac
[ "$#" -le 1 ] || fail 'Usage: install-network-service.sh [--team-id TEAM_ID | --development-adhoc] [provision-directory]'
provision=${1:-}
if [ "$#" = 1 ]; then
  [ -n "$provision" ] && [ -d "$provision" ] || fail 'Provisioning directory is unavailable.'
fi
resources=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
bundle=$(CDPATH= cd -- "$resources/../.." && pwd -P)
state=/var/db/opensoha/network-service
target=/Library/PrivilegedHelperTools/com.opensoha.network-service
plist=/Library/LaunchDaemons/com.opensoha.network-service.plist
job=system/com.opensoha.network-service
lock="$state/.installer-lock"

for directory in /var/db/opensoha "$state" /var/run/opensoha "${target%/*}" "${plist%/*}"; do
  if exists "$directory"; then
    [ -d "$directory" ] && protected "$directory" || fail "Unsafe installation directory $directory."
  fi
done
/usr/bin/install -d -o root -g wheel -m 755 /var/db/opensoha /var/run/opensoha "${target%/*}"
/usr/bin/install -d -o root -g wheel -m 700 "$state"
[ -d "${plist%/*}" ] || fail 'System launch daemon directory is unavailable.'

/bin/mkdir "$lock" || fail 'Another installation is in progress or needs administrator recovery.'
stage=
daemon_stage=
created_provisioning=
old_loaded=false
old_install=false
replacing=false
starting=false
stopping=false

wait_stopped() {
  count=0
  while /bin/launchctl print "$job" >/dev/null 2>&1; do
    [ "$count" -lt 25 ] || return 1
    /bin/sleep 1
    count=$((count+1))
  done
  "$helper" wait-stopped
}

finish() {
  result=$?
  trap - EXIT
  trap '' HUP INT TERM
  if [ "$result" -ne 0 ]; then
    restored=true
    if $starting && /bin/launchctl print "$job" >/dev/null 2>&1; then
      /bin/launchctl bootout "$job" || restored=false
    fi
    if $restored && { $starting || $stopping; }; then
      wait_stopped || restored=false
    fi
    if $restored && $replacing; then
      if $old_install; then
        /bin/cp -p "$stage/previous-helper" "$stage/restore-helper" &&
          /bin/mv -f "$stage/restore-helper" "$target" || restored=false
        /bin/cp -p "$daemon_stage/previous-plist" "$daemon_stage/restore-plist" &&
          /bin/mv -f "$daemon_stage/restore-plist" "$plist" || restored=false
      else
        /bin/rm -f "$target" "$plist" || restored=false
      fi
    fi
    if $restored && $old_loaded && ! /bin/launchctl print "$job" >/dev/null 2>&1; then
      if /bin/launchctl bootstrap system "$plist" && "$target" wait-ready && /bin/launchctl print "$job" >/dev/null; then
        printf '%s\n' 'Previous network service was restored.' >&2
      else
        restored=false
      fi
    fi
    if $restored && $starting && [ -n "$created_provisioning" ]; then
      printf '%s\n' 'Provisioning was retained because the daemon may have consumed the enrollment token. Retry installation without the provisioning directory.' >&2
    elif $restored; then
      for file in $created_provisioning; do
        /bin/rm -f "$state/$file" || restored=false
      done
    fi
    if ! $restored; then
      printf 'Automatic rollback failed. Recovery files remain in %s and %s.\n' "$stage" "$daemon_stage" >&2
      exit "$result"
    fi
  fi
  [ -z "$stage" ] || /bin/rm -rf "$stage"
  [ -z "$daemon_stage" ] || /bin/rm -rf "$daemon_stage"
  /bin/rmdir "$lock"
  exit "$result"
}
trap finish EXIT
trap 'exit 1' HUP INT TERM

if exists "$state/managed/desktop-uid.json"; then
  fail 'Managed Soha enrollment already exists. Explicit administrator migration is required.'
fi
if exists "$target" || exists "$plist"; then
  for file in "$target" "$plist"; do
    [ -f "$file" ] && protected "$file" || fail "Incomplete or unsafe installed network service at $file."
  done
  old_install=true
  /usr/bin/codesign --verify --strict "$target"
  installed_team=$(team_id "$target") || fail 'Installed helper signing identity is unavailable.'
  if valid_team "$installed_team"; then
    /usr/bin/codesign --verify --strict -R "=$(developer_id_requirement "$installed_team")" "$target"
    if $adhoc || { [ -n "$team" ] && [ "$team" != "$installed_team" ]; }; then
      fail 'The update must retain the installed Developer ID team.'
    fi
    team="$installed_team"
  elif [ "$installed_team" != 'not set' ]; then
    fail 'Installed helper signing identity is invalid.'
  fi
fi
if ! $adhoc && [ -z "$team" ]; then
  fail 'Pass --team-id with the trusted Apple Developer Team ID when installing a signed helper for the first time.'
fi
if /bin/launchctl print "$job" >/dev/null 2>&1; then
  $old_install || fail 'A different network service is already registered.'
  old_loaded=true
fi

stage=$(/usr/bin/mktemp -d "${target%/*}/.soha-network.XXXXXXXX")
daemon_stage=$(/usr/bin/mktemp -d "${plist%/*}/.soha-network.XXXXXXXX")
staged_app="$stage/Soha Connect.app"
# Verifying a private cached bundle binds the copied helper and the launch plist to the App signature.
/usr/bin/ditto "$bundle" "$staged_app"
helper="$staged_app/Contents/Library/Helpers/soha-app-service"
launch_plist="$staged_app/Contents/Resources/com.opensoha.network-service.plist"
for directory in Contents Contents/Library Contents/Library/Helpers Contents/Resources; do
  [ -d "$staged_app/$directory" ] && [ ! -L "$staged_app/$directory" ] ||
    fail 'The bundled network service directories are unsafe.'
done
for file in "$helper" "$launch_plist"; do
  [ -f "$file" ] && [ ! -L "$file" ] || fail 'The bundled network service is incomplete.'
done
if $adhoc; then
  /usr/bin/codesign --verify --strict --deep "$staged_app"
  /usr/bin/codesign --verify --strict "$helper"
  [ "$(team_id "$staged_app")" = 'not set' ] && [ "$(team_id "$helper")" = 'not set' ] ||
    fail 'Development mode requires an ad-hoc App and helper.'
else
  requirement=$(developer_id_requirement "$team")
  /usr/bin/codesign --verify --strict --deep -R "=$requirement and identifier \"com.opensoha.app\"" "$staged_app"
  /usr/bin/codesign --verify --strict -R "=$requirement and identifier \"com.opensoha.network-service\"" "$helper"
fi
/usr/bin/plutil -lint -s -- "$launch_plist"
/usr/bin/install -o root -g wheel -m 755 "$helper" "$stage/next-helper"
/usr/bin/install -o root -g wheel -m 644 "$launch_plist" "$daemon_stage/next-plist"
if $old_install; then
  /bin/cp -p "$target" "$stage/previous-helper"
  /bin/cp -p "$plist" "$daemon_stage/previous-plist"
fi

if [ -n "$provision" ]; then
  [ -f "$provision/service.json" ] || fail 'Provisioning service.json is missing.'
  ! exists "$state/service.json" || fail 'A service configuration already exists. Explicit administrator reprovisioning is required.'
  /bin/mkdir "$stage/provisioning"
  for file in service.json control-ca.pem control-cert.pem control-key.pem ingest-ca.pem ingest-cert.pem ingest-key.pem enrollment-token; do
    if exists "$provision/$file"; then
      [ -f "$provision/$file" ] && [ ! -L "$provision/$file" ] || fail "Unsafe provisioning file $file."
      ! exists "$state/$file" || fail "Refusing to replace existing provisioning file $file."
      /usr/bin/install -o root -g wheel -m 600 "$provision/$file" "$stage/provisioning/$file"
    fi
  done
  for file in "$stage/provisioning/"*; do
    name=${file##*/}
    created_provisioning="$created_provisioning $name"
    /usr/bin/install -o root -g wheel -m 600 "$file" "$state/$name"
  done
fi
[ -f "$state/service.json" ] || fail 'An administrator-issued service configuration is required.'
"$stage/next-helper" verify-config
if $old_loaded; then
  /bin/launchctl bootout "$job"
  stopping=true
fi
wait_stopped
stopping=false
replacing=true
/bin/mv -f "$stage/next-helper" "$target"
/bin/mv -f "$daemon_stage/next-plist" "$plist"
starting=true
/bin/launchctl bootstrap system "$plist"
"$target" wait-ready
/bin/launchctl print "$job"

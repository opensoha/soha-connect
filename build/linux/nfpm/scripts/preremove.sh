#!/bin/sh
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
set -eu

# Package upgrades replace staged assets only; the active helper is administrator-managed.
case "${1:-remove}" in
  upgrade|1) exit 0 ;;
  remove|purge|0) ;;
  *) echo "Unknown package removal action; service was preserved." >&2; exit 1 ;;
esac

profile=/etc/apparmor.d/soha-app
profiles=/sys/kernel/security/apparmor/profiles
profile_loaded() {
  grep -q '^soha-app (' "$profiles" && return 0
  if [ "$?" -ne 1 ]; then
    echo "Cannot verify AppArmor profile state." >&2
    exit 1
  fi
  return 1
}

require_profile() {
  if [ ! -f "$profile" ] || [ -L "$profile" ] || ! command -v apparmor_parser >/dev/null 2>&1; then
    echo "AppArmor profile soha-app is loaded. Restore the regular package profile and apparmor_parser before removal." >&2
    exit 1
  fi
}

if [ -e "$profiles" ] && profile_loaded; then
  require_profile
fi
/usr/bin/python3 /usr/share/soha-app/network-service/manage.py uninstall

if [ -e "$profiles" ] && profile_loaded; then
  require_profile
  apparmor_parser -R "$profile"
  if profile_loaded; then
    echo "AppArmor profile soha-app is still loaded after removal." >&2
    exit 1
  fi
fi

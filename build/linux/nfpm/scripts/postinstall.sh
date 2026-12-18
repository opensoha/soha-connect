#!/bin/sh
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH

if [ -d /sys/kernel/security/apparmor ] &&
   [ ! -e /etc/apparmor.d/disable/soha-app ]; then
  profile=/etc/apparmor.d/soha-app
  if [ ! -f "$profile" ] || [ -L "$profile" ]; then
    echo "Cannot load AppArmor profile soha-app. Restore the regular packaged profile." >&2
    exit 1
  elif command -v apparmor_parser >/dev/null 2>&1; then
    apparmor_parser -r "$profile" || exit 1
  else
    echo "Warning: apparmor_parser is unavailable. The soha-app profile was not loaded." >&2
  fi
fi

# Update desktop database for .desktop file changes
# This makes the application appear in application menus and registers its capabilities.
if command -v update-desktop-database >/dev/null 2>&1; then
  echo "Updating desktop database..."
  update-desktop-database -q /usr/share/applications
else
  echo "Warning: update-desktop-database command not found. Desktop file may not be immediately recognized." >&2
fi

# Update MIME database for custom URL schemes (x-scheme-handler)
# This ensures the system knows how to handle your custom protocols.
if command -v update-mime-database >/dev/null 2>&1; then
  echo "Updating MIME database..."
  update-mime-database -n /usr/share/mime
else
  echo "Warning: update-mime-database command not found. Custom URL schemes may not be immediately recognized." >&2
fi

exit 0

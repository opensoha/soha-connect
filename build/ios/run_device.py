"""Build and deploy the application target for a specific iOS device."""

import json
import plistlib
import subprocess
import sys
from pathlib import Path


def run_device(project, scheme, config, derived, udid, bundle_id, team_id):
    if not all((project, scheme, udid, bundle_id)):
        raise ValueError("Set PROJECT, SCHEME, UDID, and BUNDLE_ID before deploying to a device.")
    xcode = [
        "xcodebuild", "-project", project, "-scheme", scheme, "-configuration", config,
        "-sdk", "iphoneos", "-destination", f"id={udid}", "-derivedDataPath", derived,
        "-allowProvisioningUpdates", "-allowProvisioningDeviceRegistration",
        f"PRODUCT_BUNDLE_IDENTIFIER={bundle_id}",
    ]
    if team_id:
        xcode.append(f"DEVELOPMENT_TEAM={team_id}")

    subprocess.run([*xcode, "build"], check=True)
    targets = json.loads(subprocess.check_output([*xcode, "-showBuildSettings", "-json"]))
    apps = set()
    for target in targets:
        settings = target.get("buildSettings", {})
        if (settings.get("PRODUCT_BUNDLE_IDENTIFIER") != bundle_id
                or settings.get("PLATFORM_NAME") != "iphoneos"
                or settings.get("WRAPPER_EXTENSION") != "app"):
            continue
        name = settings["WRAPPER_NAME"]
        if Path(name).name != name or Path(name).suffix != ".app":
            raise ValueError(f"Invalid app wrapper name: {name}")
        apps.add(Path(settings["TARGET_BUILD_DIR"]) / name)
    if len(apps) != 1:
        raise ValueError(f"Expected one {bundle_id} app for {scheme} ({config}), found {len(apps)}")

    (app,) = apps
    with (app / "Info.plist").open("rb") as info:
        if plistlib.load(info).get("CFBundleIdentifier") != bundle_id:
            raise ValueError(f"Unexpected bundle identifier in {app}")
    subprocess.run(["xcrun", "devicectl", "device", "install", "app", "--device", udid, str(app)], check=True)
    subprocess.run(["xcrun", "devicectl", "device", "process", "launch", "--device", udid,
                    "--stderr", "console", "--stdout", "console", bundle_id], check=True)


if __name__ == "__main__":
    try:
        run_device(*sys.argv[1:])
    except (OSError, ValueError, KeyError, plistlib.InvalidFileException, subprocess.CalledProcessError) as error:
        sys.exit(str(error))

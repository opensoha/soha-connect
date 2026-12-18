"""Verify APK deployment against a fake ADB endpoint."""

import os
from pathlib import Path
import subprocess
import tempfile
import unittest


DEPLOY = Path(__file__).with_name("deploy-apk.sh")


class AndroidCompatibility(unittest.TestCase):
    def test_api23_network_receiver_and_api24_default_callback(self):
        source = (DEPLOY.parent / "app/src/main/java/com/wails/app/MainActivity.java").read_text()
        guard = source.index("if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {", source.index("private void registerSystemEventReceivers"))
        callback = source.index("connectivityManager.registerDefaultNetworkCallback(")
        fallback = source.index("} else {", callback)
        self.assertLess(guard, callback)
        self.assertIn("ConnectivityManager.CONNECTIVITY_ACTION", source[fallback:source.index("private void unregisterSystemEventReceivers")])
        self.assertIn("safeUnregister(connectivityReceiver)", source)
        self.assertIn("connectivityManager.unregisterNetworkCallback(networkCallback)", source)


class TestDeployAPK(unittest.TestCase):
    def setUp(self):
        fixture = tempfile.TemporaryDirectory()
        self.addCleanup(fixture.cleanup)
        root = Path(fixture.name)
        self.adb = root / "adb"
        self.trace = root / "trace"
        self.adb.write_text(
            '#!/bin/sh\n'
            'if [ "$1" = devices ]; then printf "%s\\n" "$FIXTURE_DEVICES"; exit; fi\n'
            'printf "%s\\n" "$*" >> "$FIXTURE_TRACE"\n'
            'if [ "$3" = install ]; then exit "$FIXTURE_INSTALL_STATUS"; fi\n'
        )
        self.adb.chmod(0o700)

    def deploy(self, devices, *, kind="physical", serial="", install_status=0):
        return subprocess.run(
            ["sh", str(DEPLOY), str(self.adb), kind, "staging/Soha Connect-debug.apk",
             "com.opensoha.app.debug"],
            env={**os.environ, "FIXTURE_DEVICES": f"List of devices attached\n{devices}",
                 "FIXTURE_TRACE": str(self.trace), "FIXTURE_INSTALL_STATUS": str(install_status),
                 "SOHA_ANDROID_DEVICE_ID": serial, "DEVICE_ID": ""},
            capture_output=True, text=True,
        )

    def test_multiple_devices_require_explicit_selection_before_install(self):
        result = self.deploy("phone1\tdevice\nphone2\tdevice")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("found 2", result.stderr)
        self.assertFalse(self.trace.exists())

    def test_explicit_target_installs_in_place_and_launches_debug_identity(self):
        result = self.deploy("phone1\tdevice\nphone2\tdevice", serial="phone2")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.trace.read_text().splitlines(), [
            "-s phone2 install -r staging/Soha Connect-debug.apk",
            "-s phone2 shell am start -n com.opensoha.app.debug/com.wails.app.MainActivity",
        ])

    def test_requested_target_must_be_online_and_match_kind(self):
        result = self.deploy("phone1\toffline\nemulator-5554\tdevice", serial="emulator-5554")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.trace.exists())

    def test_failed_install_does_not_launch_or_uninstall(self):
        result = self.deploy("phone1\tdevice\nemulator-5554\tdevice", kind="emulator", install_status=1)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(
            self.trace.read_text().splitlines(),
            ["-s emulator-5554 install -r staging/Soha Connect-debug.apk"],
        )


if __name__ == "__main__":
    unittest.main()

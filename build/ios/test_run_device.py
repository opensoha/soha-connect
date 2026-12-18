"""Verify device deployment order and target selection without Xcode or a device."""

import json
from pathlib import Path
import plistlib
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from run_device import run_device


BUNDLE_ID = "com.opensoha.app"


class TestRunDevice(unittest.TestCase):
    def setUp(self):
        fixture = tempfile.TemporaryDirectory()
        self.addCleanup(fixture.cleanup)
        self.derived = Path(fixture.name)
        self.app = self.derived / "Build/Products/Debug-iphoneos/Soha Connect.app"
        self.app.mkdir(parents=True)
        (self.app / "Info.plist").write_bytes(plistlib.dumps({"CFBundleIdentifier": BUNDLE_ID}))
        self.settings = {
            "PLATFORM_NAME": "iphoneos",
            "PRODUCT_BUNDLE_IDENTIFIER": BUNDLE_ID,
            "WRAPPER_EXTENSION": "app",
            "WRAPPER_NAME": self.app.name,
            "TARGET_BUILD_DIR": str(self.app.parent),
        }
        self.args = ("build/ios/Soha Connect.xcodeproj", "Soha Connect", "Debug",
                     str(self.derived), "test-device", BUNDLE_ID, "")

    @patch("run_device.subprocess.check_output")
    @patch("run_device.subprocess.run")
    def test_failed_build_never_inspects_or_installs_stale_bundle(self, run, settings):
        run.side_effect = subprocess.CalledProcessError(65, ["xcodebuild"])
        with self.assertRaises(subprocess.CalledProcessError):
            run_device(*self.args)
        self.assertEqual(run.call_count, 1)
        settings.assert_not_called()

    @patch("run_device.subprocess.check_output")
    @patch("run_device.subprocess.run")
    def test_installs_product_reported_for_same_device_and_scheme(self, run, settings):
        stale = self.derived / "Build/Products/Release-iphoneos/Stale.app"
        stale.mkdir(parents=True)
        settings.return_value = json.dumps([
            {"buildSettings": {**self.settings, "PLATFORM_NAME": "iphonesimulator"}},
            {"buildSettings": {**self.settings, "PRODUCT_BUNDLE_IDENTIFIER": "com.opensoha.other"}},
            {"buildSettings": self.settings},
        ])
        run_device(*self.args)
        build, install, launch = [call.args[0] for call in run.call_args_list]
        self.assertEqual(settings.call_args.args[0], [*build[:-1], "-showBuildSettings", "-json"])
        self.assertIn("id=test-device", build)
        self.assertEqual(install[-1], str(self.app))
        self.assertEqual(launch[-1], BUNDLE_ID)

    @patch("run_device.subprocess.check_output")
    @patch("run_device.subprocess.run")
    def test_bundle_identifier_mismatch_stops_before_installing(self, run, settings):
        (self.app / "Info.plist").write_bytes(plistlib.dumps({"CFBundleIdentifier": "com.opensoha.other"}))
        settings.return_value = json.dumps([{"buildSettings": self.settings}])
        with self.assertRaisesRegex(ValueError, "Unexpected bundle identifier"):
            run_device(*self.args)
        self.assertEqual(run.call_count, 1)


if __name__ == "__main__":
    unittest.main()

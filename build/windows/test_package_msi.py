"""Contract tests for Windows package metadata, MSI authoring, and staging inputs."""

import json
from pathlib import Path
import tempfile
import unittest
import uuid
from unittest.mock import patch
import xml.etree.ElementTree as xml

from package_nsis import BUILD, PAYLOAD_PATHS, msi_identity, package


class TestMSIPackage(unittest.TestCase):
    def test_windows_display_name_keeps_existing_installation_identity(self):
        display_name = "Soha Connect"
        version_info = json.loads((BUILD / "info.json").read_text(encoding="utf-8"))
        self.assertEqual(version_info["info"]["0000"]["ProductName"], display_name)

        nsis = (BUILD / "nsis/project.nsi").read_text(encoding="utf-8")
        self.assertIn(f'!define INFO_PRODUCTNAME "{display_name}"', nsis)
        self.assertIn('!define UNINST_KEY_NAME "OpenSohaSoha"', nsis)
        self.assertIn(r'!define SOHA_INSTALL_DIR "$PROGRAMFILES64\OpenSoha\Soha"', nsis)

        package = xml.parse(BUILD / "msi/Product.wxs").find("{*}Package")
        self.assertEqual(package.get("Name"), display_name)
        self.assertEqual(package.find(".//{*}Shortcut").get("Name"), display_name)
        self.assertEqual(package.get("UpgradeCode"), "$(var.UpgradeCode)")

        manifest = xml.parse(BUILD / "msix/app_manifest.xml")
        self.assertEqual(manifest.findtext(".//{*}DisplayName"), display_name)
        self.assertEqual(manifest.find(".//{*}VisualElements").get("DisplayName"), display_name)
        self.assertEqual(manifest.find(".//{*}Identity").get("Name"), "com.opensoha.app")

        template = xml.parse(BUILD / "msix/template.xml").find(".//{*}PackageInformation")
        self.assertEqual(template.get("PackageDisplayName"), display_name)
        self.assertEqual(template.get("PackageName"), "Soha")

    def test_product_codes_upgrade_by_channel_and_architecture(self):
        version, code, family = msi_identity("0.2.0", "amd64")
        self.assertEqual(version, "0.2.0")
        self.assertEqual(code, "{" + str(uuid.UUID(code)).upper() + "}")
        self.assertEqual(msi_identity("0.2.0", "amd64"), (version, code, family))
        _, next_code, next_family = msi_identity("0.3.0", "amd64")
        self.assertNotEqual(code, next_code)
        self.assertEqual(family, next_family)
        self.assertNotEqual(family, msi_identity("0.2.0", "arm64")[2])
        self.assertNotEqual(family, msi_identity("0.2.0-test.1", "amd64")[2])

    def test_rejects_versions_windows_installer_cannot_order(self):
        for value in ("0.02.0", "256.0.0", "0.256.0", "0.0.65536", "0.0.1-rc.2", "0.0.1+meta", "0.0.1-test.01"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                msi_identity(value, "amd64")

    def test_msi_consumes_exactly_the_shared_verified_payload(self):
        package = xml.parse(BUILD / "msi/Product.wxs").find("{*}Package")
        self.assertIsNotNone(package)
        self.assertEqual(package.get("Scope"), "perMachine")
        self.assertEqual(package.get("ProductCode"), "$(var.ProductCode)")
        paths = {
            node.get("Source").removeprefix("$(var.PayloadDir)\\").replace("\\", "/")
            for node in package.findall(".//{*}File")
        }
        self.assertEqual(paths, {*PAYLOAD_PATHS, "payload.json"})
        self.assertEqual(package.find("{*}MajorUpgrade").get("Schedule"), "afterInstallInitialize")

    def test_privileged_actions_use_the_package_stream_and_rollback(self):
        package = xml.parse(BUILD / "msi/Product.wxs").find("{*}Package")
        actions = {action.get("Id"): action for action in package.findall("{*}CustomAction")}
        sequence = {entry.get("Action"): entry for entry in package.findall("{*}InstallExecuteSequence/{*}Custom")}
        for key, action in actions.items():
            self.assertEqual(action.get("BinaryRef"), "EmbeddedSohaHelper")
            self.assertEqual(action.get("Impersonate"), "no")
            self.assertEqual(action.get("Return"), "check")
            self.assertNotIn("FileRef", action.attrib)
            self.assertIn(key, sequence)
        self.assertEqual(actions["SohaApply"].get("Execute"), "deferred")
        self.assertEqual(actions["SohaRollback"].get("Execute"), "rollback")
        self.assertEqual(actions["SohaCommit"].get("Execute"), "commit")
        self.assertEqual(actions["SohaRemove"].get("Execute"), "commit")
        self.assertEqual(sequence["SohaApply"].get("After"), "SohaRollback")
        self.assertIn("NOT UPGRADINGPRODUCTCODE", sequence["SohaRemove"].get("Condition"))
        self.assertEqual(package.find('.//{*}Shortcut').get("Arguments"), "launch")

    def test_protocol_uses_the_installed_version_launcher(self):
        package = xml.parse(BUILD / "msi/Product.wxs").find("{*}Package")
        launcher = package.find(".//{*}Component[@Id='SohaLauncher']")
        values = {
            (value.get("Key"), value.get("Name")): (value.get("Root"), value.get("Value"))
            for value in launcher.findall("{*}RegistryValue")
        }
        self.assertEqual(values[(r"Software\Classes\soha-connect", "URL Protocol")], ("HKLM", ""))
        self.assertEqual(values[(r"Software\Classes\soha-connect\shell\open\command", None)],
                         ("HKLM", '"[#SohaHelper]" launch'))


class TestNSISPackage(unittest.TestCase):
    def test_protocol_targets_the_active_executable_and_is_removed_on_uninstall(self):
        nsis = (BUILD / "nsis/project.nsi").read_text(encoding="utf-8")
        install, uninstall = nsis.split('Section "uninstall"', 1)
        active = r'StrCpy $Active "$INSTDIR\versions\$Active"'
        command = r"""WriteRegStr HKLM "${SOHA_PROTOCOL_KEY}\shell\open\command" "" '"$Active\${PRODUCT_EXECUTABLE}" "%1"'"""
        self.assertIn(r'!define SOHA_PROTOCOL_KEY "Software\Classes\soha-connect"', install)
        self.assertLess(install.index(active), install.index(command))
        self.assertIn('DeleteRegKey HKLM "${SOHA_PROTOCOL_KEY}"', uninstall)

    def setUp(self):
        fixture = tempfile.TemporaryDirectory()
        self.addCleanup(fixture.cleanup)
        self.binary_dir = Path(fixture.name)
        self.installer = self.binary_dir / "soha-app-arm64-installer.exe"
        self.installer.write_bytes(b"old installer")

    @patch("package_nsis.stage_payload")
    @patch("package_nsis.subprocess.run")
    def test_build_without_a_new_artifact_rejects_stale_installer(self, _run, _stage_payload):
        with self.assertRaisesRegex(ValueError, "expected nonempty output"):
            package(self.binary_dir / "components", "arm64", self.binary_dir, None)
        self.assertEqual(self.installer.read_bytes(), b"old installer")

    @patch("package_nsis.stage_payload")
    @patch("package_nsis.subprocess.run")
    def test_success_publishes_architecture_specific_artifact(self, run, _stage_payload):
        def makensis(args, **_):
            if args[0] == "makensis":
                destination = next(arg.split("=", 1)[1] for arg in args if arg.startswith("-DARG_SOHA_BINARY_DIR="))
                (Path(destination) / self.installer.name).write_bytes(b"new installer")

        run.side_effect = makensis
        package(self.binary_dir / "components", "arm64", self.binary_dir, None)
        self.assertEqual(self.installer.read_bytes(), b"new installer")
        self.assertEqual(list(self.binary_dir.iterdir()), [self.installer])


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).with_name("install-network-service.sh")
TEAM = "ABCDEFGHIJ"
OTHER_TEAM = "KLMNOPQRST"
MOCK = r'''
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

root = Path(os.environ["INSTALL_FIXTURE"])
args = sys.argv[2:]
command = sys.argv[1]
log = root / "operations"

def record(action):
    with log.open("a") as file:
        print(action, file=file)

if command == "root_id":
    print(0)
elif command == "stat":
    option, path = args[1:]
    print(0 if option == "%u" else f"{Path(path).stat().st_mode & 0o777:o}")
elif command == "install":
    kept = []
    it = iter(args)
    for arg in it:
        if arg in ("-o", "-g"):
            next(it)
        else:
            kept.append(arg)
    sys.exit(subprocess.call(["/usr/bin/install", *kept]))
elif command == "ditto":
    shutil.copytree(*args, symlinks=True)
elif command == "codesign":
    item = Path(args[-1])
    if item.is_dir():
        raw = (item / "App-signature").read_text()
    else:
        raw = item.read_text()
    signature = re.search(r"^# ([A-Z0-9]{10}|not set) (\S+)$", raw, re.M)
    if not signature or "TAMPERED" in raw:
        sys.exit(1)
    team, identifier = signature.groups()
    if "--display" in args:
        print(f"TeamIdentifier={team}", file=sys.stderr)
    if "-R" in args:
        requirement = args[args.index("-R") + 1]
        if not requirement.startswith("="):
            sys.exit(1)
        if f'certificate leaf[subject.OU] = "{team}"' not in requirement:
            sys.exit(1)
        if "identifier" in requirement and f'identifier "{identifier}"' not in requirement:
            sys.exit(1)
elif command == "launchctl":
    job = root / "daemon-active"
    if args[0] == "print":
        sys.exit(0 if job.exists() else 1)
    record(args[0])
    if args[0] == "bootout":
        if (root / "bootout-fails").exists():
            sys.exit(1)
        job.unlink()
    elif args[0] == "bootstrap":
        if (root / "bootstrap-fails-once").exists():
            (root / "bootstrap-fails-once").unlink()
            sys.exit(1)
        job.touch()
    else:
        sys.exit("unsupported launchctl invocation")
'''


@unittest.skipUnless(sys.platform == "darwin", "macOS installer uses BSD utilities")
class InstallNetworkServiceTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.state = self.root / "var/db/opensoha/network-service"
        self.target = self.root / "Library/PrivilegedHelperTools/com.opensoha.network-service"
        self.plist = self.root / "Library/LaunchDaemons/com.opensoha.network-service.plist"
        self.plist.parent.mkdir(parents=True)
        app = self.root / "Soha Connect.app"
        (app / "Contents/Resources").mkdir(parents=True)
        self.helper = app / "Contents/Library/Helpers/soha-app-service"
        self.helper.parent.mkdir(parents=True)
        self.app_signature = app / "App-signature"
        self.app_signature.write_text(f"# {TEAM} com.opensoha.app\n")
        self.write_helper(self.helper)
        self.new_plist = app / "Contents/Resources/com.opensoha.network-service.plist"
        shutil.copyfile(SCRIPT.with_name(self.new_plist.name), self.new_plist)

        mock = self.root / "mock.py"
        mock.write_text(MOCK)
        test_script = SCRIPT.read_text()
        for path in ("/Library/PrivilegedHelperTools", "/Library/LaunchDaemons", "/var/db/opensoha", "/var/run/opensoha"):
            self.assertIn(path, test_script)
            test_script = test_script.replace(path, str(self.root) + path)
        for executable, command in (
            ("/usr/bin/id", "root_id"),
            ("/usr/bin/stat", "stat"),
            ("/usr/bin/install", "install"),
            ("/usr/bin/codesign", "codesign"),
            ("/usr/bin/ditto", "ditto"),
            ("/bin/launchctl", "launchctl"),
        ):
            self.assertIn(executable, test_script)
            test_script = test_script.replace(executable, f'"{sys.executable}" "{mock}" {command}')
        self.assertNotIn("/bin/launchctl", test_script)
        self.script = app / "Contents/Resources/install-network-service.sh"
        self.script.write_text(test_script)

    @staticmethod
    def write_helper(path, team=TEAM, *, verify=0, ready=0):
        path.write_text(
            "#!/bin/sh\n"
            f"# {team} com.opensoha.network-service\n"
            'if [ "$1" = wait-stopped ]; then\n'
            '  echo stopped >> "$INSTALL_FIXTURE/checks"\n'
            '  if [ -f "$INSTALL_FIXTURE/busy-once" ]; then /bin/rm "$INSTALL_FIXTURE/busy-once"; exit 1; fi\n'
            'fi\n'
            'if [ "$1" = wait-ready ]; then echo ready >> "$INSTALL_FIXTURE/checks"; fi\n'
            f'case "$1" in verify-config) exit {verify} ;; wait-ready) exit {ready} ;; esac\n'
        )
        path.chmod(0o755)

    def seed_installed(self, team=TEAM, *, started=True):
        self.state.mkdir(parents=True)
        self.target.parent.mkdir(parents=True)
        self.write_helper(self.target, team)
        self.plist.write_text("previous plist")
        (self.state / "service.json").write_text("enrolled identity")
        (self.state / "control-key.pem").write_text("existing key")
        if started:
            (self.root / "daemon-active").touch()

    def run_install(self, *args):
        return subprocess.run(
            ["/bin/sh", str(self.script), *args],
            env={**os.environ, "INSTALL_FIXTURE": str(self.root)},
            text=True, capture_output=True, timeout=10,
        )

    def operations(self):
        path = self.root / "operations"
        return path.read_text().splitlines() if path.exists() else []

    def assert_preserved(self):
        self.assertEqual(self.plist.read_text(), "previous plist")
        self.assertEqual((self.state / "service.json").read_text(), "enrolled identity")
        self.assertEqual((self.state / "control-key.pem").read_text(), "existing key")
        self.assertTrue((self.root / "daemon-active").exists())

    def test_release_verification_pins_expected_team(self):
        verifier = SCRIPT.parents[1].parent / ".github/scripts/verify-macos.sh"
        app = self.app_signature.parent
        ui = app / "Contents/MacOS/soha-app"
        ui.parent.mkdir()
        ui.touch(mode=0o755)
        codesign = self.root / "codesign"
        codesign.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{self.root / "mock.py"}" codesign "$@"\n')
        codesign.chmod(0o755)

        def verify(expected):
            env = {**os.environ, "PATH": f"{self.root}:/usr/bin:/bin", "MODE": "production",
                   "INSTALL_FIXTURE": str(self.root), "SOHA_MACOS_TEAM_ID": expected}
            return subprocess.run(["/bin/bash", verifier, app], env=env, capture_output=True).returncode

        self.assertEqual(verify(TEAM), 0)
        self.assertNotEqual(verify(""), 0)
        self.assertNotEqual(verify("bad-team"), 0)
        self.assertNotEqual(verify(OTHER_TEAM), 0)
        self.write_helper(self.helper, OTHER_TEAM)
        self.assertNotEqual(verify(TEAM), 0)
        self.app_signature.write_text(f"# {OTHER_TEAM} com.opensoha.app\n")
        self.assertNotEqual(verify(TEAM), 0)

    def test_success_uses_installed_team_and_preserves_identity(self):
        self.seed_installed()
        result = self.run_install()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.operations(), ["bootout", "bootstrap"])
        self.assertEqual(self.plist.read_bytes(), self.new_plist.read_bytes())
        self.assertEqual((self.state / "control-key.pem").read_text(), "existing key")
        self.assertFalse((self.state / ".installer-lock").exists())

    def test_wrong_team_or_config_fails_while_previous_daemon_is_running(self):
        self.seed_installed()
        previous_helper = self.target.read_bytes()
        for args in (("--team-id", OTHER_TEAM), ("--development-adhoc",)):
            with self.subTest(args=args):
                self.assertNotEqual(self.run_install(*args).returncode, 0)
                self.assert_preserved()
        self.write_helper(self.helper, OTHER_TEAM)
        self.assertNotEqual(self.run_install().returncode, 0)
        self.write_helper(self.helper, verify=1)
        self.assertNotEqual(self.run_install().returncode, 0)
        self.assertEqual(self.operations(), [])
        self.assertEqual(self.target.read_bytes(), previous_helper)
        self.assert_preserved()

    def test_old_listener_blocks_upgrade_before_replacement(self):
        self.seed_installed()
        previous = self.target.read_bytes()
        self.write_helper(self.helper, ready=1)
        (self.root / "busy-once").touch()
        result = self.run_install()
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.operations(), ["bootout", "bootstrap"])
        self.assertEqual((self.root / "checks").read_text().splitlines(), ["stopped", "stopped", "ready"])
        self.assertEqual(self.target.read_bytes(), previous)
        self.assert_preserved()

    def test_bootout_failure_does_not_replace_previous_installation(self):
        self.seed_installed()
        (self.root / "bootout-fails").touch()
        previous_helper = self.target.read_bytes()
        self.assertNotEqual(self.run_install().returncode, 0)
        self.assertEqual(self.operations(), ["bootout"])
        self.assertEqual(self.target.read_bytes(), previous_helper)
        self.assert_preserved()

    def test_bootstrap_failure_rolls_back_files_and_restarts_previous_daemon(self):
        self.seed_installed()
        previous_helper = self.target.read_bytes()
        (self.root / "bootstrap-fails-once").touch()
        result = self.run_install()
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.operations(), ["bootout", "bootstrap", "bootstrap"])
        self.assertEqual(self.target.read_bytes(), previous_helper)
        self.assert_preserved()

    def test_readiness_failure_unloads_candidate_and_revives_previous_daemon(self):
        self.seed_installed()
        previous_helper = self.target.read_bytes()
        self.write_helper(self.helper, ready=1)
        result = self.run_install()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Previous network service was restored.", result.stderr)
        self.assertEqual((self.root / "checks").read_text().splitlines(), ["stopped", "ready", "stopped", "ready"])
        self.assertEqual(self.operations(), ["bootout", "bootstrap", "bootout", "bootstrap"])
        self.assertEqual(self.target.read_bytes(), previous_helper)
        self.assert_preserved()

    def test_first_install_requires_team_and_failed_preflight_cleans_up_provisioning(self):
        provision = self.root / "provision"
        provision.mkdir()
        (provision / "service.json").write_text("new identity")
        (provision / "control-key.pem").write_text("new key")
        self.assertNotEqual(self.run_install(str(provision)).returncode, 0)
        self.assertEqual(self.operations(), [])
        self.write_helper(self.helper, verify=1)
        self.assertNotEqual(self.run_install("--team-id", TEAM, str(provision)).returncode, 0)
        self.assertEqual(self.operations(), [])
        self.assertFalse(self.target.exists())
        self.assertFalse(self.plist.exists())
        self.assertFalse((self.state / "service.json").exists())
        self.assertFalse((self.state / "control-key.pem").exists())

    def test_first_install_retry_preserves_possible_enrollment_after_daemon_start(self):
        provision = self.root / "provision"
        provision.mkdir()
        (provision / "service.json").write_text("new identity")
        (provision / "control-key.pem").write_text("new key")
        self.write_helper(self.helper, ready=1)
        self.assertNotEqual(self.run_install("--team-id", TEAM, str(provision)).returncode, 0)
        self.assertEqual(self.operations(), ["bootstrap", "bootout"])
        self.assertFalse(self.target.exists())
        self.assertFalse(self.plist.exists())
        self.assertEqual((self.state / "service.json").read_text(), "new identity")
        self.assertEqual((self.state / "control-key.pem").read_text(), "new key")
        self.write_helper(self.helper)
        result = self.run_install("--team-id", TEAM)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_adhoc_can_upgrade_adhoc_and_signed_can_replace_adhoc_with_explicit_team(self):
        self.seed_installed("not set")
        self.write_helper(self.helper, "not set")
        self.app_signature.write_text("# not set com.opensoha.app\n")
        result = self.run_install("--development-adhoc")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.write_helper(self.helper)
        self.app_signature.write_text(f"# {TEAM} com.opensoha.app\n")
        result = self.run_install("--team-id", TEAM)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.state / "control-key.pem").read_text(), "existing key")

    def test_busy_or_managed_service_is_preserved(self):
        self.seed_installed()
        manager = self.state / "managed"
        manager.mkdir()
        (manager / "desktop-uid.json").touch()
        self.assertNotEqual(self.run_install().returncode, 0)
        self.assertEqual(self.operations(), [])
        self.assert_preserved()
        (manager / "desktop-uid.json").unlink()
        (self.state / ".installer-lock").mkdir()
        self.assertNotEqual(self.run_install().returncode, 0)
        self.assertEqual(self.operations(), [])
        self.assert_preserved()


if __name__ == "__main__":
    unittest.main()

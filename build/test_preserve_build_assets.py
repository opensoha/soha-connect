import json
from pathlib import Path
import tempfile
import unittest

from preserve_build_assets import preserve_metadata


class BuildMetadataTest(unittest.TestCase):
    def test_candidate_only_changes_versions(self):
        build = Path(__file__).parent
        with tempfile.TemporaryDirectory() as directory:
            candidate = Path(directory)
            windows = Path("windows/info.json")
            previous = json.loads((build / windows).read_text())["fixed"]["file_version"]
            raw = candidate / "wails" / windows
            raw.parent.mkdir(parents=True)
            raw.write_text('{"fixed":{"file_version":"9.8.7"},"info":{"0409":{}}}')
            preserve_metadata(build, candidate)
            versions = candidate / "versions"
            files = [path.relative_to(versions) for path in versions.rglob("*") if path.is_file()]
            self.assertEqual(len(files), 8)
            for path in files:
                self.assertEqual((versions / path).read_bytes(),
                                 (build / path).read_bytes().replace(previous.encode(), b"9.8.7"))


if __name__ == "__main__":
    unittest.main()

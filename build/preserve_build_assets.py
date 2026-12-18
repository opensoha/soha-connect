"""Propose version edits without replacing the maintained platform templates."""

import json
from pathlib import Path
import re
import sys

VERSION_FIELDS = {
    "windows/info.json": (r'("(?:file_version|ProductVersion)":\s*")', 2),
    "windows/wails.exe.manifest": (r'(<assemblyIdentity type="win32" name="com\.opensoha\.app" version=")', 1),
    "windows/nsis/wails_tools.nsh": (r'(!define INFO_PRODUCTVERSION ")', 1),
    "linux/nfpm/nfpm.yaml": (r'^(version: ")', 1),
}
PLIST_FIELD = r'(<key>CFBundle(?:ShortVersionString|Version)</key>\s*<string>)'


def preserve_metadata(build, output):
    raw = output / "wails"
    version = json.loads((raw / "windows/info.json").read_text(encoding="utf-8"))["fixed"]["file_version"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("Invalid Wails version")
    fields = VERSION_FIELDS.copy()
    for platform in ("darwin", "ios"):
        for name in ("Info.plist", "Info.dev.plist"):
            fields[f"{platform}/{name}"] = (PLIST_FIELD, 2)
    for path, (pattern, expected) in fields.items():
        source = (build / path).read_text(encoding="utf-8")
        updated, count = re.subn(pattern + r'[0-9]+\.[0-9]+\.[0-9]+(?=(?:-dev)?["<])',
                                 lambda match: match[1] + version, source, flags=re.MULTILINE)
        if count != expected:
            raise ValueError(f"Unexpected version fields in {path}")
        target = output / "versions" / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(updated, encoding="utf-8")


if __name__ == "__main__":
    preserve_metadata(Path(__file__).parent, Path(sys.argv[1]))

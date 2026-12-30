"""Exercise the actual importer and server with disposable exports."""

import gzip
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

script = Path(__file__).with_name("offline.py")
with tempfile.TemporaryDirectory() as temp:
    base = Path(temp)

    def run(action, name, *args, success=True):
        result = subprocess.run(
            [sys.executable, "-B", script, action, base / name, *args],
            capture_output=True,
            text=True,
        )
        if (result.returncode == 0) != success:
            raise RuntimeError(result.stderr)

    archive = base / "context.zip"
    with zipfile.ZipFile(archive, "w") as z:
        for i in range(50):
            z.writestr(f"Café/Note {i}.md", "---\nx: [\n---\nlocal\r\n")
        z.writestr("table.csv", "a,b")
    run("import", "copy", archive)
    run("import", "copy", archive, success=False)
    run("bench", "copy")
    with zipfile.ZipFile(archive, "w") as z:
        z.writestr("../escape.md", "invalid")
    run("import", "bad", archive, success=False)
    assert not (base / "bad").exists()
    with gzip.open(base / "notes.gz", "wt") as f:
        json.dump({"path": "one.md", "markdown": "# Hello"}, f)
    run("import", "second", base / "notes.gz")
    run("bench", "second")
    print("Local import and benchmark tests passed")

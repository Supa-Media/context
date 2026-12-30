"""Run after building. Opens Electron only against a temporary synthetic fixture."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from launch import console, launch

engine = console.parents[1] / "target/release/context"
runtime = console.parents[2] / "apps/desktop/node_modules/electron"


def execute(folder, **command):
    result = subprocess.check_output(
        [engine, folder, "exec", json.dumps(command)], text=True
    )
    return json.loads(result)["result"]


with TemporaryDirectory() as root:
    base = Path(root)
    seed, home = base / "seed", base / "devices"
    note = execute(seed, op="create", name="Example.md", kind="note", markdown="seed")
    electron = runtime / "dist" / (runtime / "path.txt").read_text().strip()
    status = launch(
        electron, [seed, home, "--writable-copy"], Path(__file__).with_name("smoke.cjs")
    )
    if status:
        sys.exit(status)
    assert execute(seed, op="read", id=note["id"])["markdown"] == "seed"
    assert execute(home / "supa-local", op="query", text="desktopfixture")
    print("Desktop opened the writable copy and saved without changing the original.")

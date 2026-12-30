"""Run with the debug engine built by engine/check.sh."""

import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest
from contextlib import closing
from copy_workspace import writable_copy

binary = Path(__file__).resolve().parents[2] / "target/debug/context"


def execute(folder, **command):
    result = subprocess.run(
        [binary, folder, "exec"],
        input=json.dumps(command),
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(result.stdout)["result"]


class CopyTest(unittest.TestCase):
    def test_wal_and_legacy_text(self):
        with tempfile.TemporaryDirectory() as root:
            src, home = Path(root) / "seed", Path(root) / "home"
            home.mkdir()
            node = execute(src, op="create", name="test.md", kind="note")
            key = node["id"]
            with closing(sqlite3.connect(src / "workspace.sqlite")) as conn:
                conn.execute("PRAGMA journal_mode=WAL")
                legacy = "---\na: [\n---\noriginal"
                conn.execute("UPDATE revisions SET markdown=?", [legacy])
                conn.commit()
                copy = writable_copy(src, home)
                self.assertEqual(execute(copy, op="read", id=key)["markdown"], legacy)
                edited = legacy + " offline"
                execute(copy, op="save", id=key, expected=1, markdown=edited)
                self.assertEqual(
                    execute(copy, op="query", text="offline")[0]["id"], key
                )
                self.assertEqual(
                    execute(writable_copy(src, home), op="read", id=key)["markdown"],
                    edited,
                )
                self.assertEqual(execute(src, op="read", id=key)["markdown"], legacy)
                other = Path(root) / "other"
                execute(other, op="create", name="other.md", kind="note")
                with self.assertRaises(ValueError):
                    writable_copy(other, home)
                alias = Path(root) / "alias"
                alias.mkdir()
                (alias / "supa-local").symlink_to(src)
                with self.assertRaises(ValueError):
                    writable_copy(src, alias)


if __name__ == "__main__":
    unittest.main()

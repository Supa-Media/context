"""Publish a private SQLite snapshot once, then preserve local edits across launches."""

import os
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path


def validate_folder(folder, original):
    db = folder / "workspace.sqlite"
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError("Expected a private workspace directory")
    for item in folder.glob("workspace.sqlite*"):
        if item.is_symlink() or not item.is_file() or item.stat().st_nlink != 1:
            raise ValueError("Refusing linked workspace files")
    if not db.is_file() or db.samefile(original):
        raise ValueError("Missing or aliased writable database")


def writable_copy(source: Path, home: Path):
    original = (source / "workspace.sqlite").resolve(strict=True)
    destination = home / "supa-local"
    marker = "snapshot-source"
    identity = original.as_uri()
    if destination.is_symlink():
        raise ValueError("Refusing linked snapshot directory")
    if not destination.exists():
        with tempfile.TemporaryDirectory(dir=home) as temp:
            staging = Path(temp) / "snapshot"
            staging.mkdir(mode=0o700)
            with closing(
                sqlite3.connect(identity + "?mode=ro", uri=True)
            ) as src, closing(sqlite3.connect(staging / "workspace.sqlite")) as dst:
                src.execute("BEGIN")
                count = src.execute("SELECT count(*) FROM nodes").fetchone()
                src.backup(dst)
                if (
                    dst.execute("PRAGMA integrity_check").fetchall() != [("ok",)]
                    or dst.execute("PRAGMA foreign_key_check").fetchone()
                    or dst.execute("SELECT count(*) FROM nodes").fetchone() != count
                ):
                    raise ValueError("Snapshot validation failed")
            (staging / marker).write_text(identity)
            os.rename(staging, destination)
    validate_folder(destination, original)
    stamp = destination / marker
    if stamp.is_symlink() or not stamp.is_file() or stamp.read_text() != identity:
        raise ValueError(
            "Existing snapshot belongs to another import. Choose a new home."
        )
    return destination

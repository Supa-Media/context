"""Import a trusted personal export into a new, private local workspace."""

import argparse
import gzip
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import uuid
import zipfile

ROOT = Path(__file__).resolve().parents[1]
ENGINE = (
    ROOT
    / "target"
    / ("debug" if os.getenv("CONTEXT_LOCAL_TEST_DEBUG") == "1" else "release")
    / "context"
)


class Failure(Exception):
    """Safe to show without exposing input content."""


def records(source):
    if source.suffix.lower() == ".zip":
        skipped = 0
        with zipfile.ZipFile(source) as archive:
            for entry in archive.infolist():
                if entry.is_dir():
                    continue
                path = entry.filename
                if not path.lower().endswith(".md") or path.startswith("__MACOSX/"):
                    skipped += 1
                    continue
                yield dict(path=path, markdown=archive.read(entry).decode("utf-8"))
        print(f"Skipped {skipped} non-Markdown or Mac metadata entries")
    else:
        opener = gzip.open if source.suffix == ".gz" else open
        with opener(source, "rb") as stream:
            for raw in stream:
                yield json.loads(raw.decode("utf-8"))


def stage(source, target, output):
    entries, paths, ids = [], {}, set()
    with output.open("xb") as normalized:
        for line_no, row in enumerate(records(source), 1):
            try:
                path, body = row["path"], row["markdown"]
                if not isinstance(path, str) or not isinstance(body, str):
                    raise ValueError()
                components = path.split("/")
                parent = None
                for i, name in enumerate(components):
                    if (
                        not name
                        or name in (".", "..")
                        or name.strip() != name
                        or "\\" in name
                        or any(ord(ch) < 32 or 127 <= ord(ch) <= 159 for ch in name)
                    ):
                        raise ValueError()
                    key = "/".join(components[: i + 1])
                    note = i == len(components) - 1
                    if key in paths:
                        node = paths[key]
                        if note or node["kind"] != "folder":
                            raise ValueError()
                        parent = node["id"]
                        continue
                    if note and row.get("id") is not None:
                        ident = str(uuid.UUID(row["id"]))
                    else:
                        ident = str(uuid.uuid5(uuid.NAMESPACE_URL, key))
                    if ident in ids:
                        raise ValueError()
                    ids.add(ident)
                    node = dict(
                        id=ident,
                        parent=parent,
                        path=key,
                        name=name,
                        version=1,
                        private=parent is None,
                        kind="note" if note else "folder",
                    )
                    entries.append(dict(node=node, revisions=[1] if note else []))
                    paths[key] = node
                    parent = ident
                directory = target / ident
                directory.mkdir()
                (directory / "1.md").write_bytes(body.encode("utf-8"))
                record = dict(id=ident, path=path, markdown=body)
                normalized.write(
                    (json.dumps(record, ensure_ascii=False) + "\n").encode("utf-8")
                )
            except (
                KeyError,
                TypeError,
                ValueError,
                AttributeError,
                UnicodeError,
            ) as exc:
                raise Failure(
                    f"Invalid path, body, duplicate or ID on line {line_no}"
                ) from exc
    manifest = {"format": 1, "entries": entries}
    (target / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return len(entries)


def verify(db, normalized, total):
    if db.execute("SELECT count(*) FROM nodes").fetchone()[0] != total:
        raise Failure("Unexpected node count")
    if db.execute("SELECT 1 FROM nodes WHERE parent IS NULL AND private=0").fetchone():
        raise Failure("A root node is visible")
    db.execute("""CREATE TEMP TABLE actual AS WITH RECURSIVE live(id,path) AS (
        SELECT id,name FROM nodes WHERE parent IS NULL
        UNION ALL SELECT n.id,live.path||'/'||n.name FROM live JOIN nodes n ON n.parent=live.id
    ) SELECT * FROM live""")
    db.execute("CREATE UNIQUE INDEX actual_id ON actual(id)")
    count = 0
    with normalized.open("rb") as rows:
        for raw in rows:
            record = json.loads(raw)
            found = db.execute(
                """SELECT path,markdown FROM actual JOIN revisions USING(id)
                JOIN indexed_notes USING(id) WHERE id=? AND version=1""",
                [record["id"]],
            ).fetchone()
            if found != (record["path"], record["markdown"]):
                raise Failure(f"Verification failed at record {count+1}")
            count += 1
    if db.execute("SELECT count(*) FROM revisions").fetchone()[0] != count:
        raise Failure("Unexpected revision count")
    return count


def import_copy(source, dest):
    if not source.is_file() or os.path.lexists(dest):
        raise Failure("Provide a readable archive and a new workspace directory")
    dest.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as temp:
        base = Path(temp)
        snapshot, normalized, native = (
            base / "snapshot",
            base / "notes.jsonl",
            base / "native",
        )
        snapshot.mkdir()
        total = stage(source, snapshot, normalized)
        if not total:
            raise Failure("No Markdown notes found")
        print("Importing and verifying the local copy…", flush=True)
        proc = subprocess.run([ENGINE, native, "import", snapshot], capture_output=True)
        if proc.returncode or not json.loads(proc.stdout)["ok"]:
            raise Failure("Engine rejected the snapshot")
        db = sqlite3.connect(native / "workspace.sqlite")
        try:
            db.execute("PRAGMA temp_store=MEMORY")
            if (
                db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]
                or db.execute("PRAGMA foreign_key_check").fetchone()
            ):
                raise Failure("SQLite integrity check failed")
            count = verify(db, normalized, total)
        finally:
            db.close()
        if os.path.lexists(dest):
            raise Failure("Destination already exists")
        native.rename(dest)
        print(f"Verified {count} notes and {total-count} folders", flush=True)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["import", "start", "bench", "compare"])
    parser.add_argument("workspace", type=Path)
    parser.add_argument("archive", type=Path, nargs="?")
    args = parser.parse_args()
    dest = args.workspace.resolve()
    if ROOT.parent in (dest, *dest.parents) or args.workspace.is_symlink():
        raise Failure("Choose a private location outside the checkout")
    if args.archive:
        if args.action not in ("import", "start"):
            parser.error("Only import and start accept archives")
        import_copy(args.archive, dest)
    elif args.action == "import" or not (dest / "workspace.sqlite").is_file():
        raise Failure("Supply an archive to create a new workspace")
    if args.action == "start":
        os.environ.pop("CONTEXT_GUEST_TOKEN", None)
        os.environ["CONTEXT_TOKEN"] = os.environ.pop("CONTEXT_LOCAL_TOKEN", "")
        if not os.environ["CONTEXT_TOKEN"]:
            from getpass import getpass

            os.environ["CONTEXT_TOKEN"] = getpass("Temporary owner token (hidden): ")
        os.execv(ENGINE, [ENGINE, dest, "view", "7400"])
    elif args.action == "bench":
        from native import benchmark

        benchmark(ENGINE, dest)
    elif args.action == "compare":
        from compare import benchmark

        benchmark(ROOT, dest)


if __name__ == "__main__":
    try:
        main()
    except Failure as exc:
        sys.exit(str(exc))
    except Exception as exc:
        sys.exit(
            f"Offline operation failed ({type(exc).__name__}). Check input format and disk space."
        )

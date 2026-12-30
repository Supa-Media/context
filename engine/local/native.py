"""Measure local HTTP including connection setup and response decoding."""

import http.client
import json
import os
import random
import secrets
import sqlite3
import statistics
import subprocess
import time
from urllib.parse import urlparse


def notes(dest):
    db = sqlite3.connect((dest / "workspace.sqlite").as_uri() + "?mode=ro", uri=True)
    try:
        yield from db.execute("""WITH RECURSIVE tree(id,path) AS (
            SELECT id,name FROM nodes WHERE parent IS NULL
            UNION ALL SELECT n.id,tree.path||'/'||n.name FROM nodes n JOIN tree ON n.parent=tree.id
        ) SELECT id,path,markdown FROM tree JOIN revisions USING(id) WHERE version=(SELECT MAX(version) FROM revisions r WHERE r.id=tree.id)
          ORDER BY path""")
    finally:
        db.close()


def benchmark(engine, dest):
    rng = random.Random(703)
    # Reservoir sample without retaining every document.
    sample = []
    for i, row in enumerate(notes(dest)):
        if i < 110:
            sample.append(row)
        else:
            j = rng.randrange(i + 1)
            if j < 110:
                sample[j] = row
    if not sample:
        raise ValueError("Empty workspace")
    token = secrets.token_hex(32)
    env = dict(os.environ, CONTEXT_TOKEN=token)
    env.pop("CONTEXT_GUEST_TOKEN", None)
    server = subprocess.Popen(
        [engine, dest, "view", "0"], env=env, stderr=subprocess.PIPE, text=True
    )
    try:
        url = urlparse(server.stderr.readline().strip().split()[-1])
        if url.hostname != "127.0.0.1":
            raise RuntimeError("Expected loopback")

        def call(command, auth=token, expected=200):
            conn = http.client.HTTPConnection("127.0.0.1", url.port, timeout=30)
            try:
                conn.request(
                    "POST",
                    "/v1/execute",
                    json.dumps(command),
                    {
                        "Content-Type": "application/json",
                        "Authorization": "Bearer " + auth,
                    },
                )
                response = conn.getresponse()
                if response.status != expected:
                    raise RuntimeError("Unexpected HTTP status")
                return json.load(response).get("result")
            finally:
                conn.close()

        call({"op": "list"}, "invalid", 401)
        call({"op": "create", "name": "blocked.md", "kind": "note"}, expected=403)
        roots = len(call({"op": "list"}))
        call({"op": "query", "text": "WorkspaceStore"})
        times = []
        for i in range(110):
            ident, path, body = sample[i % len(sample)]
            start = time.perf_counter()
            result = call({"op": "read", "id": ident})
            elapsed = (time.perf_counter() - start) * 1000
            if result["node"]["path"] != path or result["markdown"] != body:
                raise ValueError("Read mismatch")
            if i >= 10:
                times.append(elapsed)
        print(
            json.dumps(
                dict(
                    roots=roots,
                    reads=len(times),
                    p50_ms=statistics.median(times),
                    p95_ms=sorted(times)[94],
                )
            )
        )
    finally:
        server.terminate()
        server.wait()

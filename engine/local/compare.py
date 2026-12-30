"""Generate, replay and compare local WorkspaceStore RPCs. No customer content in reports."""

from pathlib import Path
import os, collections, json, random, subprocess, math, statistics

os.umask(0o077)


def generate(items, dir, reps):
    dir.mkdir()
    rng = random.Random(703)
    rows = [
        dict(id="row-" + x["id"], noteId=x["id"], path=x["path"], kind="file", at=1)
        for x in items
    ]
    with (dir / "workload.jsonl").open("w") as f:

        def call(op, label, **q):
            if op != "put":
                q.update(workspaceId="offline")
            print(
                json.dumps({"op": op, "query": q, "label": label}, ensure_ascii=False),
                file=f,
            )

        for i in range(0, len(rows), 500):
            call("ws.rows.put", "rows", rows=rows[i : i + 500])
        call(
            "ws.rules.put",
            "rules",
            audience="member",
            rules=dict(etag="offline", accessVersion=1, folders=[], notes=[]),
        )
        for x in items:
            call(
                "put",
                "ingest",
                key="notes/" + x["id"] + ".md",
                text=x["markdown"],
                options={},
            )

        def reads(label, rs, scope="private", op="ws.read"):
            call(
                op,
                label,
                ids=[x["noteId"] for x in rs],
                scope=scope,
                groups=[],
                audience="member",
            )

        for i in range(0, len(rows), 100):
            reads("verify", rows[i : i + 100])
        for i in range(reps + 4):
            for op, n in [
                ("read", 1),
                ("read", 50),
                ("visible", 50),
                ("get", 50),
                ("resolve", 50),
                ("lookup", 50),
                ("denied", 10),
            ]:
                selected = rng.sample(rows, min(n, len(rows)))
                label = op + str(len(selected)) if i >= 4 else "warmup"
                if op == "get":
                    call("ws.rows.get", label, ids=[r["id"] for r in selected])
                elif op in ["resolve", "lookup"]:
                    fields = (
                        {"noteIds": [r["noteId"] for r in selected]}
                        if op == "resolve"
                        else {"paths": [r["path"] for r in selected]}
                    )
                    call(
                        "ws.rows." + op,
                        label,
                        scope="private",
                        audience="member",
                        groups=[],
                        **fields
                    )
                elif op == "denied":
                    reads(label, selected, "team")
                else:
                    reads(label, selected, op="ws." + op)


def compare(dir, items):
    stats = collections.defaultdict(lambda: [[], []])
    counts = collections.Counter()
    diff = collections.Counter()
    fail = collections.Counter()
    expected = {r["id"]: r for r in items}
    verified = [0, 0]
    leaks = [0, 0]
    mismatch = [0, 0]

    def fields(a, b, p=""):
        if type(a) != type(b):
            return {p + " type"}
        if isinstance(a, dict):
            d = {p + "." + k + " missing" for k in a.keys() ^ b.keys()}
            for k in a.keys() & b.keys():
                d.update(fields(a[k], b[k], p + "." + k))
            return d
        if isinstance(a, list):
            d = set() if len(a) == len(b) else {p + " length"}
            for l, r in zip(a, b):
                d.update(fields(l, r, p + "[]"))
            return d
        return set() if a == b else {p}

    for w, a, b in zip(
        *[
            map(json.loads, open(dir / (x + ".jsonl")))
            for x in ("workload", "js", "rust")
        ],
        strict=True
    ):
        label = w["label"]
        counts[label] += 1
        for i, r in enumerate([a, b]):
            if not r["ok"]:
                fail[label + str(i) + " " + r["error"]] += 1
                continue
            if label == "verify":
                notes = r["result"]["notes"]
                for id, n in zip(w["query"]["ids"], notes, strict=True):
                    x = expected[id]
                    if (
                        n.get("text") == x["markdown"]
                        and n.get("path") == x["path"]
                        and n.get("id") == id
                        and n.get("found")
                    ):
                        verified[i] += 1
                    else:
                        mismatch[i] += 1
            if label.startswith("denied"):
                leaks[i] += sum(n.get("found", False) for n in r["result"]["notes"])
        if not (a["ok"] and b["ok"]):
            continue
        diffs = fields(a["result"], b["result"])
        for k in diffs:
            diff[label + k] += 1
        if label not in ["verify", "warmup", "rules", "rows"]:
            for i, r in enumerate([a, b]):
                stats[label][i].append(r["us"] / 1000)

    def summary(samples):
        samples.sort()
        return dict(
            n=len(samples),
            p50=round(statistics.median(samples), 4),
            p95=round(samples[math.ceil(0.95 * len(samples)) - 1], 4),
        )

    return dict(
        notes=len(items),
        calls=counts,
        errors=fail,
        different_fields_per_call=diff,
        verified=verified,
        mismatch=mismatch,
        denied_returned=leaks,
        ms={k: {"js": summary(x), "rust": summary(y)} for k, (x, y) in stats.items()},
    )


def benchmark(root, dest):
    from native import notes
    import tempfile

    items = [dict(id=i, path=p, markdown=m) for i, p, m in notes(dest)]
    if len(items) < 50:
        raise ValueError("Comparison requires 50 notes")
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        directory = Path(tmp) / "replay"
        generate(items, directory, 60)
        for cmd in [
            ["node", root / "local/reference.mjs"],
            [root / "target/release/context-replay"],
        ]:
            subprocess.run(
                [*cmd, directory],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=True,
            )
        report = compare(directory, items)
        print(json.dumps(report, indent=2))
        if (
            report["errors"]
            or report["different_fields_per_call"]
            or report["verified"] != [len(items)] * 2
            or any(report["denied_returned"])
        ):
            raise ValueError("WorkspaceStore comparison failed")

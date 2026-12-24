/**
 * Writes to one JSON file that overlap still all land, in order.
 *
 * The outbox is written by the page's meeting writes, the drain and the
 * capture controller without any of them waiting for the others. With one
 * fixed temporary name, two overlapping writes shared it: the second rename
 * threw `ENOENT`, and that error was the answer the page got to its finalize
 * (2026-10-28, two meetings left "Not in your bucket yet").
 *
 * ## Sabotage record
 *
 * Run as a temporary local edit and reverted:
 *
 *   `writeJson` back to one fixed `${path}.tmp` and no queue      1 (24 of 25 writes threw ENOENT)
 */

import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DesktopStore } from "../src/main/store.ts";

export async function runStoreChecks(check) {
  const dir = await mkdtemp(join(tmpdir(), "context-desktop-store-"));
  try {
    const store = new DesktopStore(dir);
    const writes = Array.from({ length: 25 }, (_, n) => store.writeOutbox({ version: 1, entries: [], n }));
    const outcomes = await Promise.allSettled(writes);
    const failed = outcomes.filter((outcome) => outcome.status === "rejected");
    check(
      `twenty-five overlapping outbox writes all land (${failed.map((f) => f.reason?.code ?? f.reason).join(", ") || "none failed"})`,
      failed.length === 0,
    );
    const onDisk = JSON.parse(await readFile(store.outboxPath, "utf8"));
    check("the last write asked for is the one on disk", onDisk.n === 24);
    const left = (await readdir(dir)).filter((name) => name.endsWith(".tmp"));
    check("no temporary file is left behind", left.length === 0);

    // A queue that cannot be read whole is set aside before anything replaces it.
    const kept = async () => (await readdir(dir)).filter((name) => name.startsWith("outbox.json.damaged-"));
    check("a queue read whole is not set aside", (await store.readOutbox()).entries.length === 0 && (await kept()).length === 0);
    const damaged = '{"version":1,"entries":[{"id":"the only copy of a meeting';
    await writeFile(store.outboxPath, damaged);
    const emptied = await store.readOutbox();
    await store.writeOutbox(emptied);
    const [aside] = await kept();
    check("A DAMAGED QUEUE IS KEPT, not written over", aside !== undefined && (await readFile(join(dir, aside), "utf8")) === damaged);
    await rm(join(dir, aside ?? "none"), { force: true });
    const good = { id: "m:notes", sessionId: "m", kind: "notes", body: {} };
    await writeFile(store.outboxPath, JSON.stringify({ version: 1, entries: [good, { id: 7 }] }));
    check("one unreadable entry costs only itself", (await store.readOutbox()).entries.length === 1);
    check("...and the file it was in is kept", (await kept()).length === 1);

    // A write that follows a failed one still runs.
    const blocked = new DesktopStore(join(dir, "outbox.json", "not-a-dir"));
    const refused = await blocked.writeOutbox({ n: "refused" }).then(() => false, () => true);
    check("a write that cannot land is refused, not swallowed", refused);
    await store.writeOutbox({ version: 1, entries: [], n: "after" });
    const after = JSON.parse(await readFile(store.outboxPath, "utf8"));
    check("the next write after a refused one still lands", after.n === "after");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

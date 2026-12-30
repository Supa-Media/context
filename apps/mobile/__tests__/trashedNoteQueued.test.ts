/**
 * @jest-environment jsdom
 */

/**
 * Deleting the open note while the delete has to wait in this device's queue
 * (offline, or a note the bucket does not have at that name yet) closes it as
 * an online delete does (`useLeaving`), and the line says it is waiting. Undo
 * takes the delete back out of the queue; once it is on its way, Undo waits
 * for the trash key the server answers and restores it from there.
 *
 * Sabotage:
 *  - drop the `reachability` test in `queuedTrashLine` and the offline line
 *    claims the note has moved;
 *  - drop `takeBack` from its Undo and the first Undo case asks the server;
 *  - drop the `trash` field from `OpSent` (or the `onOpLanded` listener) and
 *    the case where it has gone never restores.
 */

import { describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("convex/react", () => ({
  useAction: () => async () => null,
  useConvex: () => ({ query: async () => null }),
}));

import { useCreateAndMove } from "../features/console/files/fileBrowser/useCreateAndMove";
import { emptyOutbox, queueRemoval } from "../features/offline/outbox";
import { drainOutbox, type OpSent } from "../features/offline/sync";

const NOTE = "1-projects/offsite-plan.md";
const TRASH = `.context/trash/stamp/${NOTE}`;

function render<T>(hook: () => T): { current: () => T; unmount: () => void } {
  let value: T;
  const container = document.createElement("div");
  const root = createRoot(container);
  function Probe() {
    value = hook();
    return null;
  }
  act(() => root.render(createElement(Probe)));
  return { current: () => value!, unmount: () => act(() => root.unmount()) };
}

const flush = () => act(async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
});

type Line = { icon?: string; message: string; undo?: () => void };

function removal(queued: { ok: boolean; undo?: () => boolean; dropped?: unknown }, reachability: "online" | "offline" = "offline") {
  const events: string[] = [];
  const lines: Line[] = [];
  const landed = new Set<(done: OpSent) => void>();
  const back: Promise<string | null>[] = [];
  const deps = {
    options: { canEdit: true },
    autosave: { flush: () => {} },
    bringBack: (_path: string, _open: string | null, where: () => Promise<string | null>) => void back.push(where()),
    deviceEtag: async () => "e1",
    isFolderPath: () => false,
    leave: (paths: string[]) => (events.push(`left:${paths.join()}`), NOTE),
    offlineRef: { current: { reachability, queueRemoval: () => queued, restoreCreate: () => void events.push("recreated"), drain: () => void events.push("drain") } },
    queueWords: () => {},
    onOpLanded: (handler: (done: OpSent) => void) => {
      landed.add(handler);
      return () => void landed.delete(handler);
    },
    quietLine: (line: Line) => void lines.push(line),
    returned: (path: string) => void events.push(`returned:${path}`),
    selectedPathRef: { current: NOTE },
    setSelectedPath: () => void events.push("deselected"),
    dispatch: (action: { type: string }) => void events.push(action.type),
    setNotice: (notice: string) => void events.push(`notice:${notice}`),
    queuedToast: (message: string) => void events.push(`toast:${message}`),
  };
  const hook = render(() => useCreateAndMove(deps as unknown as Parameters<typeof useCreateAndMove>[0]));
  const land = (done: OpSent) => landed.forEach((handler) => handler(done));
  const remove = async (kind: "trash" | "archive") => {
    act(() => hook.current().queueRemovalOf(NOTE, kind));
    await flush();
  };
  return { hook, events, lines, back, land, landed, remove };
}

describe("a queued delete of the open note", () => {
  test("closes it, and says it is waiting for a connection", async () => {
    const h = removal({ ok: true, undo: () => true });
    await h.remove("trash");
    expect(h.events).toEqual([`left:${NOTE}`]);
    expect(h.lines).toEqual([expect.objectContaining({ icon: "offline", message: "Will move offsite-plan to trash when online" })]);
    h.hook.unmount();
  });

  test("online, where the queue only keeps the order, it reads as any delete and is sent now", async () => {
    const h = removal({ ok: true, undo: () => true }, "online");
    await h.remove("trash");
    expect(h.lines).toEqual([expect.objectContaining({ icon: "trash", message: "Moved offsite-plan to trash" })]);
    expect(h.events).toEqual([`left:${NOTE}`, "drain"]);
    h.hook.unmount();
  });

  test("Undo takes it back out of the queue, and the note never left", async () => {
    const h = removal({ ok: true, undo: () => true });
    await h.remove("trash");
    h.lines[0]!.undo!();
    expect(h.events).toContain(`returned:${NOTE}`);
    expect(h.back).toEqual([]);
    expect(h.landed.size).toBe(0);
    h.hook.unmount();
  });

  test("Undo once it is on its way waits for it to land and restores it from there", async () => {
    const h = removal({ ok: true, undo: () => false });
    await h.remove("trash");
    h.lines[0]!.undo!();
    expect(h.events).not.toContain(`returned:${NOTE}`);
    h.land({ id: "op1", kind: "trash", path: NOTE, trash: TRASH, sentUpdatedAt: 1 });
    await expect(h.back[0]).resolves.toBe(TRASH);
    h.hook.unmount();
  });

  test("a note that never synced offers the only way back", async () => {
    const h = removal({ ok: true, dropped: { path: NOTE } });
    await h.remove("trash");
    expect(h.lines).toEqual([expect.objectContaining({ icon: "trash", message: "Deleted offsite-plan. It had not synced, so nothing was sent" })]);
    h.lines[0]!.undo!();
    expect(h.events).toEqual([`left:${NOTE}`, "recreated", `returned:${NOTE}`]);
    h.hook.unmount();
  });

  test("an archive keeps its own words", async () => {
    const h = removal({ ok: true, undo: () => true });
    await h.remove("archive");
    expect(h.events).toEqual(["deselected", "closed", "toast:Archived offsite-plan. Waiting to sync."]);
    h.hook.unmount();
  });
});

describe("a queued delete reaching the bucket", () => {
  test("reports the trash key the server answered", async () => {
    const removed = queueRemoval(emptyOutbox("ws1"), { id: "op1", kind: "trash", path: NOTE, etag: "e1", now: 1, coalesce: true });
    const sent: OpSent[] = [];
    await drainOutbox(removed!.outbox, {
      now: () => 2,
      write: async () => ({ kind: "written", etag: "w1", conflictCheck: "conditional" }),
      op: async () => ({ kind: "done", to: TRASH }),
      onOpDone: (done) => void sent.push(done),
    });
    expect(sent).toEqual([expect.objectContaining({ kind: "trash", path: NOTE, trash: TRASH })]);
  });
});

/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import type { Opening } from "../features/console/files/fileBrowser/openingNotice";
import type { FolderListing } from "../features/console/files/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The notice before a copy, a move, a duplicate or an archive that lets somebody new open something
 * (`fileBrowser/useOpeningNotice.ts`): when it is shown, what it says, and that nothing is written without a yes.
 * Who it is comes from the server, stood in for here. Harness as `bulkFileOps.test.ts`.
 */

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};
const calls: { name: string; args: unknown }[] = [];

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    bound[name] ??= (args: never) => {
      calls.push({ name, args });
      return actions[name]!(args);
    };
    return bound[name];
  };
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => ({ query: async () => null }) };
});

import "./gatewayActions";
import { useFileBrowser } from "../features/console/files/useFileBrowser";

const ASK = "functions/nodesAccessObjects:shareListNow";
const file = (fn: string) => `functions/files:${fn}`;
const WRITES = ["moveEntry", "copyEntry", "duplicateEntry", "archiveEntry"].map(file);

function entry(path: string, kind: "file" | "folder", visibility: string) {
  return { kind, path, name: path.split("/").pop()!, visibility: visibility as never, inherited: visibility as never, exception: false, readOnly: false };
}
function listing(path: string, folderDefault: string, entries: ReturnType<typeof entry>[]): FolderListing {
  return { path, folderDefault: folderDefault as never, entries, truncated: false, manifestUsable: true };
}
const LISTINGS: Record<string, FolderListing> = {
  "": listing("", "private", [entry("Held", "folder", "private"), entry("Kept", "folder", "private"), entry("Shared", "folder", "@#shared"), entry("4-archive", "folder", "@#archive")]),
  Held: listing("Held", "private", [entry("Held/a.md", "file", "private"), entry("Held/b.md", "file", "private"), entry("Held/box", "folder", "private")]),
  Kept: listing("Kept", "private", []),
  Shared: listing("Shared", "@#shared", [entry("Shared/s.md", "file", "@#shared"), entry("Shared/t.md", "file", "@#shared")]),
  "4-archive": listing("4-archive", "@#archive", []),
};

const readers = (over: Partial<NonNullable<Opening["readers"]>> = {}) => ({ chat: false, names: ["Ann", "Ben"], others: 0, all: true, leaves: { folder: "Held" }, ...over });
const ANN_AND_BEN: Opening = { readers: readers(), seen: "one", before: "held" };
const NOBODY: Opening = { readers: null, before: "held" };

let answers: (Opening | Error)[] = [];
let browser: FileBrowser;
let unmount: (() => void) | null = null;

const asked = () => calls.filter((call) => call.name === ASK).map((call) => (call.args as { opening: unknown }).opening);
const written = () => calls.filter((call) => WRITES.includes(call.name)).map(({ name, args }) => ({ do: name.split(":")[1], ...(args as object) }));
const shown = () => (browser.openingNotice == null ? null : { title: browser.openingNotice.title, body: browser.openingNotice.body, button: browser.openingNotice.confirmLabel });

async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}
async function press(work: () => unknown) {
  await act(async () => {
    void work();
  });
  await settle();
}

beforeEach(async () => {
  actions[file("listFiles")] = async (args: never) => LISTINGS[(args as { path: string }).path] ?? listing((args as { path: string }).path, "private", []);
  for (const fn of ["moveEntry", "copyEntry"]) actions[file(fn)] = async () => ({});
  actions[file("duplicateEntry")] = async () => ({ to: "Shared/s copy.md" });
  actions[file("archiveEntry")] = async (args: never) => ({ to: `4-archive/2026-08-26T09-14-02-113Z/${(args as { path: string }).path}` });
  actions[ASK] = async () => {
    const next = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (next instanceof Error) throw next;
    return { served: true, list: null, opening: next };
  };
  answers = [ANN_AND_BEN];
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true, isOwner: true });
    return null;
  }
  act(() => root.render(createElement(Probe)));
  unmount = () => {
    act(() => root.unmount());
    container.remove();
  };
  await settle();
  await press(async () => {
    for (const folder of ["Held", "Kept", "Shared", "4-archive"]) await browser.ensureListing(folder);
  });
  calls.length = 0;
});
afterEach(() => {
  unmount?.();
  unmount = null;
});

describe("before a move", () => {
  test("it says who will newly be able to open it and what it leaves, and nothing is written until the yes", async () => {
    await press(() => browser.move("Held/a.md", "Shared"));
    expect(shown()).toEqual({ title: "Move to Shared?", body: "Ann and Ben will be able to open it. It will no longer be in Held.", button: "Move" });
    expect(asked()).toEqual([{ action: "move", items: [{ from: "Held/a.md", to: "Shared/a.md" }] }]);
    expect(written()).toEqual([]);
    await press(() => browser.openingNotice!.onConfirm());
    expect(written()).toEqual([{ do: "moveEntry", workspaceId: "w1", from: "Held/a.md", to: "Shared/a.md" }]);
    expect(shown()).toBeNull();
  });

  test("Cancel writes nothing", async () => {
    let moved: boolean | undefined;
    await press(() => (browser.move("Held/a.md", "Shared") as unknown as Promise<boolean>).then((done) => (moved = done)));
    await press(() => browser.openingNotice!.onCancel());
    expect([shown(), written(), moved, browser.toasts.length]).toEqual([null, [], false, 0]);
  });

  test("nobody new: it goes at once, and where only owners could open it the server isn't waited for", async () => {
    answers = [NOBODY];
    await press(() => browser.move("Held/a.md", "Shared"));
    expect([shown(), written().length]).toEqual([null, 1]);
    calls.length = 0;
    actions[ASK] = () => new Promise(() => {});
    await press(() => browser.move("Held/b.md", "Kept"));
    expect([shown(), written().length, asked().length]).toEqual([null, 1, 0]);
  });

  test("somebody added while it was open: it is asked again, and only that yes counts", async () => {
    answers = [ANN_AND_BEN, { readers: readers({ names: ["Ann", "Ben", "Cal"] }), seen: "two", before: "held" }];
    await press(() => browser.move("Held/a.md", "Shared"));
    await press(() => browser.openingNotice!.onConfirm());
    expect(shown()?.body).toBe("Ann, Ben and Cal will be able to open it. It will no longer be in Held.");
    expect(written()).toEqual([]);
    await press(() => browser.openingNotice!.onConfirm());
    expect(written()).toHaveLength(1);
  });

  test("it would be refused: why is said, nobody is asked, and nothing of several is written", async () => {
    answers = [{ readers: null, refused: "You can't move this, because you can only view the folder it's in." }];
    await press(() => browser.moveMany(["Held/a.md", "Held/b.md"], "Shared"));
    expect([shown(), written(), browser.notice]).toEqual([null, [], "You can't move this, because you can only view the folder it's in."]);
  });

  test("it can't be checked: it is still asked, without names, before and after a yes", async () => {
    answers = [new Error("down")];
    await press(() => browser.move("Held/a.md", "Shared"));
    expect(shown()?.body).toBe("People that folder is shared with will be able to open it.");
    await press(() => browser.openingNotice!.onConfirm());
    expect(written()).toHaveLength(1);
    calls.length = 0;
    answers = [ANN_AND_BEN, new Error("down")];
    await press(() => browser.move("Held/b.md", "Shared"));
    await press(() => browser.openingNotice!.onConfirm());
    expect(shown()?.body).toBe("People that folder is shared with will be able to open it.");
    expect(written()).toEqual([]);
  });

  test("somebody who isn't told who: one yes is enough", async () => {
    answers = [{ readers: readers({ names: null }) }];
    await press(() => browser.move("Held/a.md", "Shared"));
    expect(shown()?.body).toBe("People that folder is shared with will be able to open it. It will no longer be in Held.");
    await press(() => browser.openingNotice!.onConfirm());
    expect([written().length, asked().length]).toEqual([1, 1]);
  });

  test("without names, a duplicate says this folder and an archive says the Archive", async () => {
    answers = [{ readers: readers({ names: null, leaves: null }) }];
    await press(() => browser.duplicate("Shared/s.md"));
    expect(shown()?.body).toBe("People who can open this folder will be able to open the copy.");
    await press(() => browser.openingNotice!.onCancel());
    await press(() => browser.archive("Held/a.md"));
    expect(shown()?.body).toBe("People who can open the Archive will be able to open it.");
    await press(() => browser.openingNotice!.onCancel());
    await press(() => browser.archiveMany(["Held/a.md", "Held/b.md"]));
    expect(shown()?.body).toBe("People who can open the Archive will be able to open them.");
  });

  test("several, and a folder, in their own words", async () => {
    await press(() => browser.moveMany(["Held/a.md", "Held/b.md"], "Shared"));
    expect(shown()?.body).toBe("Ann and Ben will be able to open all of these. They will no longer be in Held.");
    await press(() => browser.openingNotice!.onConfirm());
    expect(written()).toHaveLength(2);
    answers = [{ ...ANN_AND_BEN, readers: readers({ all: false }) }];
    await press(() => browser.move("Held/box", "Shared"));
    expect(shown()?.body).toBe("Ann and Ben will be able to open some of what's in the folder you're moving. It will no longer be in Held.");
  });
});

/** An answer the test gives when it likes, one for each question asked. */
function heldAnswers() {
  const waiting: ((opening: Opening) => void)[] = [];
  actions[ASK] = () => new Promise((resolve) => waiting.push((opening) => resolve({ served: true, list: null, opening })));
  return waiting;
}

describe("a second command while one is being asked about", () => {
  test("two moves that open to nobody new are both made", async () => {
    const waiting = heldAnswers();
    await press(() => browser.move("Held/a.md", "Shared"));
    await press(() => browser.move("Held/b.md", "Shared"));
    await press(() => waiting.forEach((answer) => answer(NOBODY)));
    expect(written().map((one) => (one as { from?: string }).from)).toEqual(["Held/a.md", "Held/b.md"]);
  });

  test("two quick archives are both made", async () => {
    const waiting = heldAnswers();
    await press(() => browser.archive("Held/a.md"));
    await press(() => browser.archive("Held/b.md"));
    await press(() => waiting.forEach((answer) => answer(NOBODY)));
    expect(written().map((one) => (one as { path?: string }).path)).toEqual(["Held/a.md", "Held/b.md"]);
  });

  test("a move already agreed to is made, and the second is asked about after it", async () => {
    const waiting = heldAnswers();
    await press(() => browser.move("Held/a.md", "Shared"));
    await press(() => waiting.shift()!(ANN_AND_BEN));
    await press(() => browser.openingNotice!.onConfirm());
    await press(() => browser.move("Held/b.md", "Shared"));
    await press(() => waiting.splice(0).forEach((answer) => answer(ANN_AND_BEN)));
    expect(written().map((one) => (one as { from?: string }).from)).toEqual(["Held/a.md"]);
    expect(shown()?.title).toBe("Move to Shared?");
    await press(() => browser.openingNotice!.onConfirm());
    await press(() => waiting.splice(0).forEach((answer) => answer(ANN_AND_BEN)));
    expect(written().map((one) => (one as { from?: string }).from)).toEqual(["Held/a.md", "Held/b.md"]);
    expect(shown()).toBeNull();
  });

  test("two that need asking are asked in turn, and a no to one leaves the other", async () => {
    await press(() => browser.move("Held/a.md", "Shared"));
    await press(() => browser.archive("Held/b.md"));
    expect(shown()?.title).toBe("Move to Shared?");
    await press(() => browser.openingNotice!.onCancel());
    expect(shown()?.title).toBe("Archive this?");
    await press(() => browser.openingNotice!.onConfirm());
    expect(written()).toMatchObject([{ do: "archiveEntry", path: "Held/b.md" }]);
  });

  test("the same press twice is one question and one move", async () => {
    await press(() => browser.move("Held/a.md", "Shared"));
    await press(() => browser.move("Held/a.md", "Shared"));
    await press(() => browser.openingNotice!.onConfirm());
    expect([shown(), written().length]).toEqual([null, 1]);
  });
});

describe("while it is being checked", () => {
  const CHECKING = "Checking who can open it…";
  const said = () => browser.toasts.map(({ message }) => message);
  const after = async (ms: number) => {
    await act(async () => void jest.advanceTimersByTime(ms));
    await settle();
  };
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  test("it is quiet for a second, then says so, and stops saying so when the dialog opens", async () => {
    const waiting = heldAnswers();
    await press(() => browser.move("Held/a.md", "Shared"));
    await after(900);
    expect(said()).toEqual([]);
    await after(200);
    expect(said()).toEqual([CHECKING]);
    await press(() => waiting.shift()!(ANN_AND_BEN));
    expect([shown()?.title, said()]).toEqual(["Move to Shared?", []]);
  });

  test("a quick answer never says it, and several are \"these\"", async () => {
    await press(() => browser.move("Held/a.md", "Shared"));
    await after(5_000);
    expect(said()).toEqual([]);
    await press(() => browser.openingNotice!.onCancel());
    heldAnswers();
    await press(() => browser.moveMany(["Held/a.md", "Held/b.md"], "Shared"));
    await after(1_100);
    expect(said()).toEqual(["Checking who can open these…"]);
  });

  test("after a yes the dialog stays, busy, until the second check is done, and Cancel still stops it", async () => {
    const waiting = heldAnswers();
    await press(() => browser.move("Held/a.md", "Shared"));
    await press(() => waiting.shift()!(ANN_AND_BEN));
    expect(browser.openingNotice!.busy).toBeNull();
    await press(() => browser.openingNotice!.onConfirm());
    expect([browser.openingNotice!.busy, written()]).toEqual([CHECKING, []]);
    await press(() => browser.openingNotice!.onConfirm());
    expect(waiting).toHaveLength(1);
    await press(() => browser.openingNotice!.onCancel());
    await press(() => waiting.shift()!(ANN_AND_BEN));
    expect([shown(), written()]).toEqual([null, []]);
  });
});

describe("before a copy", () => {
  test("to a folder, and as a duplicate", async () => {
    answers = [{ readers: readers({ leaves: null }), seen: "one" }];
    await press(() => browser.copyTo("Held/a.md", "Shared"));
    expect(shown()).toEqual({ title: "Copy to Shared?", body: "Ann and Ben will be able to open the copy.", button: "Copy" });
    await press(() => browser.openingNotice!.onCancel());
    await press(() => browser.duplicate("Shared/s.md"));
    expect(shown()).toEqual({ title: "Duplicate this?", body: "Ann and Ben will be able to open the copy.", button: "Duplicate" });
    expect(written()).toEqual([]);
    await press(() => browser.openingNotice!.onConfirm());
    expect(written()).toEqual([{ do: "duplicateEntry", workspaceId: "w1", path: "Shared/s.md" }]);
  });
});

describe("after an owner's copy", () => {
  test("it says when only owners can open the copy, and nothing otherwise", async () => {
    answers = [{ readers: null, before: "held", kept: true }];
    await press(() => browser.copyTo("Held/a.md", "Shared"));
    expect(shown()).toBeNull();
    expect(browser.toasts.map(({ message }) => message)).toEqual(["Copied. Only owners can open the copy, because some people there can't open the original."]);
    await press(() => browser.duplicate("Shared/s.md"));
    expect(browser.toasts.map(({ message }) => message)).toEqual(["Copied. Only owners can open the copy, because some people there can't open the original."]);
    answers = [NOBODY];
    await press(() => browser.copyTo("Held/b.md", "Shared"));
    expect(browser.toasts).toEqual([]);
  });
});

describe("before an archive", () => {
  test("it asks for itself where its dialog hasn't said", async () => {
    await press(() => browser.archive("Held/a.md"));
    expect(shown()).toEqual({ title: "Archive this?", body: "Ann and Ben will be able to open it. It will no longer be in Held.", button: "Archive" });
    await press(() => browser.openingNotice!.onCancel());
    expect(written()).toEqual([]);
  });

  test("what its dialog said isn't asked twice, unless the people have changed", async () => {
    let said: Awaited<ReturnType<NonNullable<FileBrowser["archiveOpens"]>>> = null;
    await press(async () => (said = await browser.archiveOpens!(["Held/a.md"])));
    expect(said).toEqual({ line: "Ann and Ben will be able to open it. It will no longer be in Held.", told: { seen: "one" } });
    await press(() => browser.archive("Held/a.md", { told: { seen: "one" } }));
    expect([shown(), written().length]).toEqual([null, 1]);
    answers = [{ ...ANN_AND_BEN, seen: "two" }];
    await press(() => browser.archiveMany(["Held/b.md", "Held/box"], { told: { seen: "one" } }));
    expect([shown()?.title, written().length]).toEqual(["Archive these?", 1]);
  });

  test("its dialog is told when to close, and its Cancel stops the archive while it is being checked", async () => {
    const waiting = heldAnswers();
    const settled = jest.fn();
    const stop = new AbortController();
    await press(() => browser.archive("Held/a.md", { told: { seen: "one" }, asker: { signal: stop.signal, settled } }));
    expect(settled).not.toHaveBeenCalled();
    await press(() => stop.abort());
    await press(() => waiting.shift()!(ANN_AND_BEN));
    expect([shown(), written()]).toEqual([null, []]);
    settled.mockClear();
    await press(() => browser.archive("Held/b.md", { told: { seen: "one" }, asker: { signal: new AbortController().signal, settled } }));
    await press(() => waiting.shift()!({ ...ANN_AND_BEN, seen: "two" }));
    expect([settled.mock.calls.length, shown()?.title, written()]).toEqual([1, "Archive this?", []]);
  });

  test("one that would be refused is said so, and its dialog closes", async () => {
    answers = [{ readers: null, refused: "You can't archive this, because you can only view the folder it's in." }];
    let said: unknown;
    await press(async () => (said = await browser.archiveOpens!(["Held/a.md"])));
    expect([said, browser.notice]).toEqual(["refused", "You can't archive this, because you can only view the folder it's in."]);
  });
});

describe("Undo", () => {
  test("of a move goes straight back to the same people, and names them to the server as they were", async () => {
    await press(() => browser.move("Held/a.md", "Shared"));
    await press(() => browser.openingNotice!.onConfirm());
    calls.length = 0;
    answers = [NOBODY];
    await press(() => browser.toasts[0]!.undo!());
    expect(shown()).toBeNull();
    expect(written()).toEqual([{ do: "moveEntry", workspaceId: "w1", from: "Shared/a.md", to: "Held/a.md" }]);
  });

  test("of a move out of a shared folder asks only where somebody would gain it who couldn't open it before", async () => {
    answers = [{ readers: null, before: "shared" }];
    await press(() => browser.move("Shared/s.md", "Kept"));
    expect(written()).toHaveLength(1);
    calls.length = 0;
    await press(() => browser.toasts[0]!.undo!());
    expect(asked()).toEqual([{ action: "move", items: [{ from: "Kept/s.md", to: "Shared/s.md" }], before: "shared" }]);
    expect([shown(), written().length]).toEqual([null, 1]);

    await press(() => browser.moveMany(["Shared/s.md", "Shared/t.md"], "Kept"));
    calls.length = 0;
    answers = [{ readers: readers({ names: ["Cal"], leaves: null }), seen: "cal" }];
    await press(() => browser.toasts.at(-1)!.undo!());
    expect([shown()?.body, written()]).toEqual(["Cal will be able to open all of these.", []]);
    await press(() => browser.openingNotice!.onCancel());
    expect(written()).toEqual([]);
  });

  test("of an archive is asked about the same way", async () => {
    answers = [{ readers: null, before: "shared" }];
    await press(() => browser.archive("Shared/s.md"));
    calls.length = 0;
    answers = [{ readers: readers({ names: ["Cal"], leaves: null }), seen: "cal" }];
    await press(() => browser.toasts[0]!.undo!());
    expect([shown()?.title, written()]).toEqual(["Move to Shared?", []]);
    await press(() => browser.openingNotice!.onConfirm());
    expect(written()).toMatchObject([{ do: "moveEntry", to: "Shared/s.md" }]);
  });
});

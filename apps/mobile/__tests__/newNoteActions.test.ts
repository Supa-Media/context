/**
 * @jest-environment jsdom
 */

/**
 * What a screen outside the file list does to a note made since Convex's copy of the file tree stopped: the workspace's
 * object is asked first, through the gateway, and Convex only for what the gateway leaves to it.
 *
 * 2026-12-30: a project's tasks, the org chart's Publish and the admin AI notes moved and deleted through the bare
 * Convex actions, and pictures were read through one, and each was told "That file does not exist." of a new note.
 *
 * Sabotage: hand back the bare action in `useEntryMoves.ts` or `useReadNoteImage.ts` and its cases fail; use one of the
 * actions bare in any other file and the last case fails.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockConvex: { name: string; args: unknown }[] = [];
/** Stable, as Convex's own handles are. */
const mockActions: Record<string, (args: unknown) => Promise<unknown>> = {};
let mockAnswers: (name: string) => unknown = () => null;
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  return {
    useAction: (ref: never) => (mockActions[getFunctionName(ref)] ??= async (args: unknown) => {
      mockConvex.push({ name: getFunctionName(ref), args });
      return mockAnswers(getFunctionName(ref));
    }),
  };
});
const mockGrant = jest.fn(async (_args: unknown, _refresh?: unknown) => ({ accessToken: "tok" }));
jest.mock("../features/agent/useConsoleGrant", () => {
  const mint = (...args: [unknown, unknown]) => mockGrant(...args);
  return { useConsoleGrant: () => mint };
});

import { useAction } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { useEntryMoves } from "../features/console/files/useEntryMoves";
import { useReadNoteImage } from "../features/console/files/useReadNoteImage";

const WS = "w1" as never;
const FROM = "projects/app/new-task.md";
const TO = "projects/app/tasks/new-task.md";
const realFetch = globalThis.fetch;
const realResponse = globalThis.Response;
let sent: { path: string; body: unknown }[] = [];
let reply: () => unknown = () => null;
let moves: ReturnType<typeof useEntryMoves>;
let readImage: ReturnType<typeof useReadNoteImage>;
let seen: unknown[] = [];
let seenMoves: unknown[] = [];
let root: ReturnType<typeof createRoot>;
const Probe = () => {
  moves = useEntryMoves(useAction(api.functions.files.moveEntry), useAction(api.functions.files.trashEntry));
  readImage = useReadNoteImage(useAction(api.functions.files.readNoteImage));
  seen.push(readImage);
  seenMoves.push(moves.moveEntry);
  return null;
};

beforeEach(() => {
  mockConvex.length = 0;
  mockGrant.mockClear();
  mockAnswers = () => {
    const { ConvexError } = require("convex/values") as typeof import("convex/values");
    throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
  };
  sent = [];
  seen = [];
  seenMoves = [];
  globalThis.fetch = jest.fn(async (url: string, init: { body: string }) => {
    sent.push({ path: new URL(url).pathname, body: JSON.parse(init.body) });
    return reply();
  }) as unknown as typeof fetch;
  globalThis.Response = class { constructor(private held: { bytes: ArrayBuffer }) {} arrayBuffer = async () => this.held.bytes; } as never;
  root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));
});
afterEach(() => {
  act(() => root.unmount());
  globalThis.fetch = realFetch;
  globalThis.Response = realResponse;
});

const json = (status: number, body: unknown) => () => ({ status, json: async () => body });

describe("moves and deletes from a project, the org chart and the AI notes", () => {
  test("go to the workspace's object, and Convex is not asked", async () => {
    reply = json(200, { kind: "moved", from: FROM, to: TO, paths: [TO] });
    expect(await moves.moveEntry({ workspaceId: WS, from: FROM, to: TO })).toMatchObject({ to: TO });
    reply = json(200, { kind: "moved", from: FROM, to: ".context/trash/s/x.md", paths: [] });
    await moves.trashEntry({ workspaceId: WS, path: FROM });
    expect(sent).toEqual([
      { path: "/files/move", body: { from: FROM, to: TO } },
      { path: "/files/trash", body: { path: FROM } },
    ]);
    expect(mockGrant.mock.calls.map(([args]) => args)).toEqual([{ workspaceId: WS }, { workspaceId: WS }]);
    expect(mockConvex).toEqual([]);
  });

  test("are Convex's where the object hands them over, with the same words", async () => {
    reply = json(409, { error: "not_object" });
    mockAnswers = () => ({ kind: "moved", from: FROM, to: TO, paths: [TO] });
    await moves.moveEntry({ workspaceId: WS, from: FROM, to: TO });
    await moves.trashEntry({ workspaceId: WS, path: FROM });
    expect(mockConvex).toEqual([
      { name: "functions/files:moveEntry", args: { workspaceId: WS, from: FROM, to: TO } },
      { name: "functions/files:trashEntry", args: { workspaceId: WS, path: FROM } },
    ]);
  });

  test("never say a note is not there when nobody could ask the object", async () => {
    reply = json(503, { error: "unavailable" });
    await expect(moves.moveEntry({ workspaceId: WS, from: FROM, to: TO })).rejects.toMatchObject({ data: { code: "UNKNOWN" } });
  });
});

describe("a picture in a note", () => {
  const asked = { workspaceId: WS, notePath: FROM, leaf: "upload-0123456789abcdef.png" };
  const read = () => readImage(WS, asked.notePath, asked.leaf);
  const bytes = new Uint8Array([1, 2, 3]).buffer;

  test("a scene sound uses its note-gated reader directly", async () => {
    const leaf = "sound-0123456789abcdef.mp3";
    mockAnswers = () => ({ bytes, contentType: "audio/mpeg" });
    expect(await readImage(WS, asked.notePath, leaf)).toBe("data:audio/mpeg;base64,AQID");
    expect(sent).toEqual([]);
    expect(mockConvex).toEqual([{ name: "functions/files:readNoteImage", args: { ...asked, leaf } }]);
  });

  test("is read through the gateway, by the note that names it", async () => {
    reply = () => ({ status: 200, blob: async () => ({ type: "image/png", bytes }) });
    expect(await read()).toBe("data:image/png;base64,AQID");
    expect(sent).toEqual([{ path: "/files/attachment", body: { note: asked.notePath, leaf: asked.leaf } }]);
    expect(mockConvex).toEqual([]);
  });

  test.each([
    ["it is not a picture", () => ({ status: 200, blob: async () => ({ type: "application/octet-stream", bytes }) })],
  ])("is Convex's when %s", async (_why, answer) => {
    reply = answer;
    mockAnswers = () => ({ bytes, contentType: "audio/mpeg" });
    expect(await read()).toBe("data:audio/mpeg;base64,AQID");
    expect(mockConvex).toEqual([{ name: "functions/files:readNoteImage", args: asked }]);
  });

  test.each([401, 403, 404])("does not retry a gateway refusal (%i) through the old reader", async (status) => {
    reply = () => ({ status });
    mockAnswers = () => ({ bytes, contentType: "image/png" });
    expect(await read()).toBeNull();
    expect(mockConvex).toEqual([]);
  });

  test("is Convex's when the gateway is still sending after 20 seconds", async () => {
    jest.useFakeTimers();
    try {
      globalThis.fetch = jest.fn(async (_url: string, init: { signal: AbortSignal }) => ({
        status: 200,
        blob: () => new Promise((_done, stop) => init.signal.addEventListener("abort", () => stop(new Error("aborted")))),
      })) as unknown as typeof fetch;
      mockAnswers = () => ({ bytes, contentType: "image/png" });
      const answer = read();
      await jest.advanceTimersByTimeAsync(20_000);
      expect(await answer).toBe("data:image/png;base64,AQID");
      expect(mockConvex).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test("and a move keep one identity across renders, so an effect listing it does not run again", () => {
    act(() => root.render(createElement(Probe)));
    expect(seen.length).toBeGreaterThan(1);
    expect(new Set(seen).size).toBe(1);
    expect(new Set(seenMoves).size).toBe(1);
  });
});

test("no other screen uses bare the Convex actions a new note is missing from", () => {
  const asked = /(?:useAction|\.action)\(\s*api\.functions\.files\.(?:moveEntry|trashEntry|archiveEntry|restoreTrashEntry|copyEntry|duplicateEntry|readNoteImage)\b/;
  const wrapped = /\b(?:useEntryMoves|useReadNoteImage)\([\s\S]*?\);/g;
  // Each of these asks the object first itself.
  const allowed = ["features/console/files/fileBrowser/useFileActions.ts", "features/console/trash/TrashPage.tsx"];
  const found = readdirSync(join(__dirname, "../features"), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !file.startsWith("e2e/"))
    .map((file) => `features/${file.replaceAll("\\", "/")}`)
    .filter((file) => asked.test(readFileSync(join(__dirname, "..", file), "utf8").replace(wrapped, "")));
  expect(found.sort()).toEqual(allowed);
});

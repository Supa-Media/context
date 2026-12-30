import { expect, jest, test } from "@jest/globals";
import { deviceSource } from "../features/console/shared/deviceSource";

const endpoint = "https://gateway.example.test/mcp";
const request = (fetchImpl: typeof fetch, url = endpoint) => deviceSource(url, "workspace", async (refresh) => (refresh ? "second" : "first"), fetchImpl);
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const share = { shareId: "share", deviceId: "device" };
const note = { id: "file", name: "Welcome.md", path: "Folder/Welcome.md", kind: "note", private: false };
const signal = new AbortController().signal;

test("the reader binds every request to the selected workspace and approved share, without logging or caching", async () => {
  const sends: unknown[] = [];
  const source = request(async (url, init) => {
    expect(init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store", credentials: "omit", headers: { Authorization: "Bearer first" } });
    sends.push([url, JSON.parse(String(init?.body))]);
    return sends.length === 1 ? response({ ok: true, shares: [share] }) : response({ result: [note] });
  });
  expect(await source.list(signal)).toEqual({ kind: "shares", shares: ["share"] });
  expect(await source.read("share", { op: "list", parent: "folder" }, signal)).toEqual({
    kind: "entries",
    entries: [{ id: "file", name: "Welcome.md", path: "Folder/Welcome.md", kind: "note" }],
  });
  expect(sends).toEqual([
    ["https://gateway.example.test/device-workspace/list", { workspaceId: "workspace" }],
    ["https://gateway.example.test/device-workspace/read", { workspaceId: "workspace", shareId: "share", command: { op: "list", parent: "folder" } }],
  ]);
});

test("only a 401 refreshes once, and revocation hides content", async () => {
  const auth: string[] = [];
  const source = request(async (_, init) => {
    auth.push(new Headers(init?.headers).get("authorization")!);
    return response({ result: { node: note, markdown: "private" } }, auth.length === 1 ? 401 : 403);
  });
  expect(await source.read("share", { op: "read", id: "file" }, signal)).toEqual({ kind: "denied" });
  expect(auth).toEqual(["Bearer first", "Bearer second"]);
});

test("a mismatched note, private row, incomplete answer or malformed discovery is never shown", async () => {
  for (const result of [
    { node: { ...note, id: "different" }, markdown: "wrong" },
    { node: { ...note, private: true }, markdown: "hidden" },
    { node: note },
  ]) {
    expect(await request(async () => response({ result })).read("share", { op: "read", id: "file" }, signal)).toEqual({ kind: "failed" });
  }
  expect(await request(async () => response({ ok: true, shares: [{}] })).list(signal)).toEqual({ kind: "failed" });
  expect(await request(async () => response({ result: [{ ...note, private: true }] })).read("share", { op: "query", text: "find" }, signal)).toEqual({
    kind: "failed",
  });
});

test("offline, ended and missing answers are distinct and never fall back to cloud files", async () => {
  for (const [status, kind] of [
    [503, "offline"],
    [403, "denied"],
    [404, "missing"],
    [400, "failed"],
  ] as const) {
    expect(await request(async () => response({}, status)).read("share", { op: "read", id: "file" }, signal)).toEqual({ kind });
  }
  expect(
    await request(async () => {
      throw new Error("network");
    }).list(signal),
  ).toEqual({ kind: "offline" });
  expect(await request(async () => response({ ok: true, shares: [] })).list(signal)).toEqual({ kind: "shares", shares: [] });
});

test("abort and non-HTTPS prevent a request", async () => {
  const send = jest.fn(async () => response({}));
  const stop = new AbortController();
  stop.abort();
  await request(send).list(stop.signal);
  await request(send, "http://gateway.example.test/mcp").list(signal);
  expect(send).not.toHaveBeenCalled();
});

test("an explicitly shared top-level note can retain its private marker", async () => {
  const result = { node: { ...note, parent: null, private: true, path: "Welcome.md" }, markdown: "shared by selection" };
  expect(await request(async () => response({ result })).read("share", { op: "read", id: "file" }, signal)).toMatchObject({
    kind: "note",
    markdown: "shared by selection",
  });
});

import { expect, jest, test } from "@jest/globals";
import { hostingMoveRun } from "../features/console/storage/hostingMoveRun";
import { heldBy, readServers, serverDoor, serversOf, type HostingServer } from "../features/console/storage/serverDoor";

const SERVER: HostingServer = { id: "mch_1", name: "studio-server", workspaceId: "ws_home", online: true };
const APPROVAL = "ad".repeat(32);

/** The gateway and the server behind it, answering `/machines/app/host`. */
function server({ connected = false, says = {} as Record<string, unknown> } = {}) {
  const it = { connected, asked: [] as Record<string, unknown>[], yes: jest.fn(async (request: string, _hosted: string) => `http://127.0.0.1:1/callback?code=${request}`) };
  const send = async (path: string, body: Record<string, unknown>): Promise<unknown> => {
    expect(path).toBe("/machines/app/host");
    // The computer's workspace says who is asked, and the one that moves is named apart.
    expect(body).toMatchObject({ workspaceId: "ws_home", machineId: "mch_1", hosted: "ws_studio" });
    it.asked.push(body);
    const key = body.op === "move" ? String(body.move) : String(body.op);
    if (key in says) return says[key];
    if (body.op === "begin") return { ok: true, status: 200, body: it.connected ? { connected: true } : { request: "request_0123456789" } };
    if (body.op === "finish") return (it.connected = true), { ok: true, status: 200, body: { connected: true } };
    return { ok: true, status: 200, body: { ok: true, value: { step: body.move } } };
  };
  const seen = () => it.asked.map((body) => (body.op === "move" ? body.move : body.op));
  return { it, says, seen, door: serverDoor(SERVER, { send, yes: it.yes }), send };
}

const driven = (at: ReturnType<typeof server>, approve = jest.fn(async () => APPROVAL)) =>
  hostingMoveRun("ws_studio", { mac: at.door.move, connect: at.door.connect, on: SERVER.name, approve, name: "@studio" });
const settle = async () => { for (let i = 0; i < 60; i += 1) await Promise.resolve(); };
const PLAN = { ok: true, status: 200, body: { ok: true, value: { from: "cloud", to: "mac", notes: 1, files: 0, bytes: 1, people: 0 } } };

test("a review connects the server with the owner's yes, and the move after it does not ask again", async () => {
  const at = server({ says: { plan: PLAN } });
  const run = driven(at);
  run.plan("mac");
  await settle();
  expect(run.get()).toMatchObject({ kind: "review" });
  expect(at.it.yes.mock.calls).toEqual([["request_0123456789", "ws_studio"]]);
  expect(at.it.asked[1]).toMatchObject({ op: "finish", answer: "http://127.0.0.1:1/callback?code=request_0123456789" });
  at.says.step = { ok: true, status: 200, body: { ok: true, value: { step: "done" } } };
  run.start();
  await settle();
  expect(run.get()).toEqual({ kind: "done", to: "mac" });
  expect(at.seen()).toEqual(["begin", "finish", "plan", "step"]);
});

test("what a server says of itself never gives it access: a switch it claims is asked about and no more", async () => {
  const at = server({ says: { status: { ok: true, status: 200, body: { ok: true, value: { pending: "mac", here: false } } }, step: { ok: true, status: 401, body: { message: "Connect first." } } } });
  const run = driven(at);
  run.resume();
  await settle();
  expect(at.seen()).toEqual(["status", "step", "status"]);
  expect(at.it.yes).not.toHaveBeenCalled();
  expect(run.get()).toMatchObject({ kind: "failed" });
  await at.door.move("ws_studio", { action: "cancel" });
  expect(at.it.yes).not.toHaveBeenCalled();
  // The owner pressing Try again is their own word, and is given once.
  run.retry();
  await settle();
  expect(at.it.yes).toHaveBeenCalledTimes(1);
  expect(at.seen().filter((one) => one === "begin")).toHaveLength(1);
});

test("without the yes nothing is finished and nothing moves", async () => {
  const at = server();
  at.it.yes.mockRejectedValueOnce(new Error("refused"));
  const run = driven(at);
  run.plan("mac");
  await settle();
  expect(run.get()).toMatchObject({ kind: "failed", message: expect.stringContaining("studio-server") });
  expect(at.seen()).toEqual(["begin", "status"]);
});

test("a refusal says which computer and what to do, and the server's own words come through", async () => {
  const say = async (begin: unknown) => await server({ says: { begin } }).door.connect("ws_studio");
  expect(await say({ ok: false, code: "offline" })).toEqual({ ok: false, status: 503, message: "studio-server is offline. Start it, then try again." });
  expect(await say({ ok: false, code: "not_supported" })).toMatchObject({ ok: false, status: 409, message: expect.stringContaining("older version") });
  expect(await say({ ok: true, status: 409, body: { message: "Try again." } })).toEqual({ ok: false, status: 409, message: "Try again." });
  for (const junk of [null, "x", { ok: true, status: 200, body: { request: 4 } }]) expect(await say(junk)).toEqual({ ok: false, status: 503 });
  const refused = { ok: false, status: 409, items: ["a.md"] };
  expect(await server({ says: { plan: { ok: true, status: 200, body: refused } } }).door.move("ws_studio", { action: "plan", to: "mac" })).toEqual(refused);
});

test("only the person's own computers that can keep a workspace are servers", async () => {
  const row = { id: "mch_1", name: "studio-server", mine: true, online: true, facts: { hosts: true } };
  const machines = [row, { ...row, id: "a", mine: false }, { ...row, id: "b", facts: {} }, { ...row, id: "c", facts: undefined }, { id: "d", name: "glimpse", online: true }, null];
  expect(serversOf("ws_home", { ok: true, machines })).toEqual([SERVER]);
  expect(serversOf("ws_home", { ok: false })).toEqual([]);
  const send = async (_path: string, { workspaceId }: Record<string, unknown>) => {
    if (workspaceId === "ws_down") throw new Error("down");
    return { ok: true, machines: [{ ...row, id: String(workspaceId), name: workspaceId === "ws_b" ? "a" : "b" }] };
  };
  expect((await readServers(["ws_a", "ws_down", "ws_b"], send)).map((one) => one.id)).toEqual(["ws_b", "ws_a"]);
});

test("where a workspace is comes from the server, and one that can't be asked says nothing", async () => {
  const say = async (value: unknown) => await heldBy(SERVER, "ws_studio", server({ says: { status: { ok: true, status: 200, body: { ok: true, value } } } }).send);
  expect(await say({ here: true, pending: null })).toEqual({ here: true, pending: null });
  expect(await say({ here: false, pending: "cloud" })).toEqual({ here: false, pending: "cloud" });
  expect(await heldBy(SERVER, "ws_studio", server({ says: { status: { ok: false, code: "offline" } } }).send)).toBeNull();
});

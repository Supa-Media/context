/**
 * `POST /machines/app/host`: a workspace moving to a server of its owner's, or back, from the app on any device
 * (docs/decisions/app-and-console/server-hosting.md). `{ workspaceId, machineId, hosted, op, ... }`, where
 * `workspaceId` is the one the computer is in and `hosted` the one that moves.
 *
 * - `begin` → `{ connected: true }`, or `{ request }`: the request the owner's own session then approves
 *   (`approveOwnMachineGrant` with `hosting`), and `finish` hands the runner where that sends it (`answer`).
 * - `move` with `move: plan | step | cancel | status`, and `to` and `approval` where a step takes them: what the
 *   desktop app does through its bridge, a bounded step a call.
 *
 * It answers `{ ok, status, body }` as the runner said it, or `{ ok: false, code }`. Two people have to be the same one:
 * the computer's owner and the owner of the workspace. Nothing here can switch a workspace: the approval of a switch is
 * the control plane's to give and to take (`http/hostingMove.js`).
 */

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const text = (value) => (typeof value === "string" ? value : undefined);

/** What goes to the computer for a call, or null for one no app makes. */
export function askOf(row, body) {
  const ask = { workspaceId: row.workspaceId, op: body.op };
  if (body.op === "begin") return { ...ask, slug: row.slug };
  if (body.op === "finish") return text(body.answer) === undefined ? null : { ...ask, answer: body.answer };
  if (body.op !== "move" || text(body.move) === undefined) return null;
  return { ...ask, action: body.move, to: text(body.to), approval: text(body.approval) };
}

export async function hostOnMachine(session, body, { memberOf, ownComputer, call, json, refused, invalid }) {
  if (typeof body.hosted !== "string" || !ID.test(body.hosted)) return invalid("hosted");
  const row = memberOf(session, body.hosted);
  if (row === null) return refused("unknown_workspace");
  if (row.role !== "owner" || row.kind !== "shared") return refused("not_allowed");
  const ask = askOf(row, body);
  if (ask === null) return invalid("op");
  const found = await ownComputer();
  if (found === null) return refused("unknown_machine");
  const answer = await call(found.row.workspaceId, "ws.machine.host", { id: found.machine.id, ask });
  return answer?.ok === true ? json({ ok: true, status: answer.status, body: answer.body }) : refused(answer?.code ?? "server_error");
}

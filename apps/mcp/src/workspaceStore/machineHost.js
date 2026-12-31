/**
 * A workspace moving to a server of its owner's, or away from it, asked from the app (`ws.machine.host`,
 * docs/decisions/app-and-console/server-hosting.md). Who may was checked by the gateway (`machines/hostRoute.js`): the
 * computer's own owner, for a workspace they own.
 *
 * One frame out and one answer back. The answer to a sign-in and the approval of a switch are in the frame and nowhere
 * else: not on a row, not in a refusal, not in a log.
 */

import protocol from "../../../../packages/shared/src/machineProtocol.cjs";

/** A step copies about a megabyte; the runner gives one request to the gateway two minutes. */
export const HOST_WAIT_MS = 100_000;
export const hostKey = (machineId, askId) => `host ${machineId} ${askId}`;

const refused = (code) => Response.json({ ok: false, code });

export async function hostOn(store, fields, wait = HOST_WAIT_MS) {
  const machine = store.machines.get(fields.id);
  if (!machine) return refused("unknown_machine");
  if (machine.facts?.hosts !== true) return refused("not_supported");
  const { workspaceId, op, slug, answer, action, to, approval } = fields.ask ?? {};
  const askId = crypto.randomUUID();
  const given = Object.fromEntries(Object.entries({ slug, answer, action, to, approval }).filter(([, value]) => value !== undefined));
  const frame = { type: "host", askId, workspaceId, op, ...given };
  // The reason would name a field; the caller is the app, which sends none that fail.
  if (protocol.invalid("ServerMessage", frame) !== null) return refused("bad_message");
  const waiting = store.machineSockets.answers.wait(hostKey(machine.id, askId), wait);
  if (!store.machineSockets.send(machine.id, frame)) {
    waiting.drop();
    return refused("offline");
  }
  const said = await waiting.answer;
  if (said === null) return refused("no_answer");
  let body = null;
  try {
    body = said.body === undefined ? null : JSON.parse(said.body);
  } catch {
    return refused("bad_answer");
  }
  return Response.json({ ok: true, status: said.status, body });
}

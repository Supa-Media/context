/**
 * TEX REACHES A PERSON'S COMPUTERS OVER MCP (docs/decisions/texting-assistant/tex-service.md).
 *
 * Tex is becoming a client of Context like any other, so what it did with its computers by importing this folder
 * is three tools of the gateway's, never listed (`texContract/computerTool.cjs`):
 *
 *  - `tex_computers`: the model's tool (`texActions.js` `computerTools`), with the person's own words and the
 *    judge's answer laid by Tex under `_tex`. The judge is Tex's model: when a change needs it, the first call
 *    changes nothing and answers `{ judge }`, the question to put to it, and Tex asks again with its answer;
 *  - `tex_machines`: `list`, the computers this session may name (`forJobs.js` `machinesFor`), with what `delegate`
 *    answers while one takes code; `pick`, the one a job asked for (`pickMachine`); `words`, the turn's line about
 *    them (`forTurn.js` `computersLine`);
 *  - `tex_machine_thumb`: a computer owner's tapback on a group chat's ask (`groupAsk.js` `machineThumb`).
 *
 * WHO. Only Tex's own texting clients, by the session's client (`TEXTS_CLIENT_ID`, `TEXTS_GROUP_CLIENT_ID`), and a
 * Lab test chat's turn, whose gate lives only in-process (`labSandbox/policy.js`). Anyone else is told the tool
 * does not exist, by the same routing that answers an invented name. Past that, each tool's own checks decide, unchanged: whose computers
 * from the control plane and each computer's own owner, never from the arguments.
 */

import { COMPUTER_TOOL, MACHINE_THUMB_TOOL, MACHINE_TOOL, NO_GROUP_LENDING_FLAG, TEX_FACTS, TEX_MACHINE_TOOLS } from "../../../../packages/shared/src/texContract/computerTool.cjs";
import { toolError } from "../../../../packages/shared/src/texContract/toolContract.cjs";
import { flagOn } from "../flags.js";
import { machinesFor, pickMachine } from "./forJobs.js";
import { computersLine, delegatedToComputer } from "./forTurn.js";
import { machineThumb, machineThumbLine } from "./groupAsk.js";
import { computerTools } from "./texActions.js";
import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "./reach.js";

export { TEX_MACHINE_TOOLS };

/** Where a request's store carries these tools' reads (`http/routing.js` `attachLinkCalls`). */
export const MACHINE_DOOR = "texMachineDoor";

/**
 * The reads and changes these tools make, bound to one request's env and control plane, so the tool layer is
 * handed functions and never the env itself. Each takes the session the call runs as.
 */
export function machineDoorFor(env, controlPlane) {
  return Object.freeze({
    machinesFor: (session) => machinesFor(env, session, controlPlane),
    machineThumb: (session, quoted, options) => (controlPlane ? machineThumb(env, session, quoted, controlPlane, options) : Promise.resolve(null)),
    computerTools: (options) => computerTools({ ...options, env, controlPlane }),
  });
}

const answer = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value });

/** Whether this session may call Tex's machine tools: Tex's own texting clients, or a Lab test chat's turn. */
export function mayCallTexMachines(session, sandbox) {
  return session?.actorClientId === TEXTS_CLIENT_ID || session?.actorClientId === TEXTS_GROUP_CLIENT_ID || (sandbox !== null && sandbox !== undefined);
}

const machinesOf = (value) => (Array.isArray(value) ? value.filter((machine) => machine && typeof machine === "object") : []);

/**
 * One call to one of Tex's machine tools, or null when `name` is none of them. `sandbox` is the Lab test chat's gate,
 * or null.
 */
export async function texMachineCall(name, args, store, session, sandbox = null) {
  if (!TEX_MACHINE_TOOLS.has(name)) return null;
  // Anyone else is answered by the routing below, as for an invented name: `unknown tool`, byte for byte.
  if (!mayCallTexMachines(session, sandbox)) return null;
  const door = store?.[MACHINE_DOOR] ?? null;
  const a = args && typeof args === "object" && !Array.isArray(args) ? args : {};

  if (name === MACHINE_TOOL) {
    if (a.do === "words") return answer({ line: computersLine(machinesOf(a.machines), { planning: a.planning === true, own: a.own === true }) });
    if (a.do === "pick") return answer(pickMachine(machinesOf(a.machines), a.ask && typeof a.ask === "object" ? a.ask : {}, { lending: !flagOn(session, NO_GROUP_LENDING_FLAG) }));
    if (a.do === "list") {
      const machines = door === null ? [] : await door.machinesFor(session).catch(() => []);
      return answer({ machines, delegated: delegatedToComputer(machines) });
    }
    return toolError("Pass do as list, pick or words, then try again.");
  }

  if (name === MACHINE_THUMB_TOOL) {
    const answered = door === null ? null : await door.machineThumb(session, a.quoted ?? null, { guest: a.guest === true }).catch(() => null);
    return answer(answered === null ? { answered: null } : { answered, line: machineThumbLine(answered) });
  }

  // `tex_computers`: Tex's facts come only from `_tex`, which Tex lays over whatever the model passed.
  const { [TEX_FACTS]: facts, ...toolArgs } = a;
  const said = facts && typeof facts === "object" ? facts : {};
  let asked = null;
  const judge =
    said.judged === true
      ? async ({ action }) => {
          if (typeof said.consent === "boolean") return { allow: said.consent };
          asked = action; // no answer yet: refused here, and asked of Tex's judge below
          return { allow: false };
        }
      : null;
  const [tool] = door === null ? [] : door.computerTools({
    session,
    group: said.inGroup === true ? { guestTagger: said.guest === true } : null,
    words: typeof said.words === "string" ? said.words : "",
    offered: typeof said.offered === "string" ? said.offered : "",
    judge,
  });
  if (tool === undefined) return null; // no computers on this deployment, or not a turn it belongs to: unknown, as above
  const result = await tool.call(toolArgs);
  // A change the judge must hear first changed nothing: the computer word was there, and only the judge refused.
  return asked === null ? result : { ...result, structuredContent: { judge: asked } };
}

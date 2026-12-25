/**
 * What a job part running on a person's own computer may not do through its
 * run grant ("Credentials on a
 * device"): the grant is the job's own, minus every call that reaches
 * somebody outside. A coding tool on the machine works in the person's notes
 * as the job would; it never sends an email or a message, posts, changes a
 * calendar or an app, mints a link, invites anyone or opens a vault page. Those
 * stay with Tex's own turn, behind the person's yes. It may call an API with a
 * saved key through `vault_list`'s `fetch`, never seeing the key, under the
 * same first-use yes as any AI (the owner, 2026-11-05: "while it doesn't have
 * logins it can use api keys to send requests using context as a proxy"); a
 * run started from a group uses only the group's keys (`vault/access.js`).
 *
 * Every tool under `send` but its `api` action (`vault_list` with `fetch`) is
 * refused by name, so a send action added there later is refused here without
 * a change; the rest are named. The `send` tool itself is offered for that one
 * action, and every other action of it is refused by the tool it translates
 * to (`tools/session.js` checks both names).
 */

import { ACTIONS } from "./v2/actions.js";

export const MACHINE_RUN_CLIENT_ID = "context_tex_machine_run";

/** The one tool under `send` a run may reach: an API called with a saved key it never sees. */
const KEYED_API = "vault_list";

export const MACHINE_RUN_REFUSED_TOOLS = new Set([
  ...Object.values(ACTIONS.send).map((action) => action.tool).filter((tool) => tool !== KEYED_API),
  "create_link",
  "revoke_link",
  "invite_member",
  "manage_members",
  "manage_username",
  "create_workspace",
  "vault_add_link",
  "vault_share_link",
  "vault_view_link",
]);

export const MACHINE_RUN_REFUSAL =
  "A job running on your computer can't send, post, share or open a vault page. Mail Tex on your job's note what should be sent or opened, and why, and keep working: Tex asks the person and their answer comes back to you.";

/** True when this session is a machine run's and the call is one it may not make. `name` is the canonical name (`canonicalToolName`). */
export function machineRunRefuses(session, name) {
  return session?.actorClientId === MACHINE_RUN_CLIENT_ID && MACHINE_RUN_REFUSED_TOOLS.has(name);
}

/** What `manage area` does that starts a bot's routine or sends its mail to an address outside. */
const HELD_AREA_FIELDS = ["run_routine", "webhook", "test_webhook"];

export const MACHINE_RUN_HELD =
  "Not done: a job running on your computer can't start an area routine, publish, or let more people see something. Mail Tex on your job's note what should be done, and why, and keep working: Tex asks the person and their answer comes back to you.";

/**
 * True when a machine run's call would start an area routine, set or test a bot's webhook, or let more people see
 * something (`privacy/widening.js`), with the sharing judge on or off. No words settle it: a run holds only what its
 * brief says, so its `person_said` can't be the person's yes. Let through, as decided for them: an ordinary write into
 * another workspace (`elsewhereOnly`) and a request with a saved key (`savedKey`), which the judge still reads.
 *
 * @param {object} session the connection's own session, never the routed one
 * @param {string} name the canonical tool name
 * @param {object} args its arguments, `context` already stripped
 * @param {() => Promise<object|null>} widening what the call widens, worked out only for a machine run
 */
export async function machineRunHolds(session, name, args, widening) {
  if (session?.actorClientId !== MACHINE_RUN_CLIENT_ID) return false;
  if (name === "set_area" && HELD_AREA_FIELDS.some((field) => args?.[field] !== undefined)) return true;
  const widens = await widening();
  return widens !== null && widens.elsewhereOnly !== true && widens.savedKey !== true;
}

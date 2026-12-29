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

const NOTHING_CHANGED = "Nothing changed.";
/**
 * A run may be a job, a helper or a chat's turn, and only a job is sure to have a note to mail Tex on. Never "ask Tex
 * for it": their own chat's turn may run on this computer too, and is refused the same.
 */
const TELL_THEM =
  "If this job has a note, mail Tex there with what wasn't done and why; otherwise say it in your answer. The person can do it in the app: tell them so, and go on with the rest.";

const BOT_BIND = `Not done: work running on a person's computer can't become one of their bots. ${NOTHING_CHANGED} The person can add a bot on the Bots page in the app: tell them so, and go on with the rest.`;

/** What `manage area` does that starts a bot's routine, sends its mail to an address outside or signs a run in as a bot, and what is said. */
const HELD_AREA_FIELDS = Object.freeze({
  run_routine: `Not done: work running on a person's computer can't start an area routine. ${NOTHING_CHANGED} The person can start it with Run now on the area's page in the app: tell them so, and go on with the rest.`,
  webhook: `Not done: work running on a person's computer can't change a bot's webhook. ${NOTHING_CHANGED} ${TELL_THEM}`,
  test_webhook: `Not done: work running on a person's computer can't test a bot's webhook. ${NOTHING_CHANGED} ${TELL_THEM}`,
  bind_bot: BOT_BIND,
  setup_bot: BOT_BIND,
});

/** Calls that start something which outlasts the run, and what is said; null for a use of the tool that starts nothing. */
const HELD_STARTS = Object.freeze({
  data_sync: (args) =>
    args?.op === "status"
      ? null
      : `Not done: work running on a person's computer can't start a data source's sync. ${NOTHING_CHANGED} The person can start it with Sync now on the source's page in the app: tell them so, and go on with the rest.`,
  usage_pools: (args) =>
    ["list", "plan", "what_if"].includes(args?.op)
      ? null
      : `Not done: work running on a person's computer can't change usage pools. ${NOTHING_CHANGED} ${TELL_THEM}`,
  dream_now: () => `Not done: work running on a person's computer can't start Tex's dream. ${NOTHING_CHANGED} It can wait for Tex's next one: go on with the rest.`,
});

/**
 * Why a machine run's call may not run, or null: it would start an area routine, a data source's sync or Tex's dream, set
 * or test a bot's webhook, sign the run in as a bot (kept on the person's own connection, past the run), or let more
 * people see something (`privacy/widening.js`), with the sharing judge on or off. No words settle it: its
 * `person_said` is the run's own report, which nothing here can check. Let through, as decided for them: an ordinary
 * write into another workspace (`elsewhereOnly`) and a request with a saved key (`savedKey`), which the judge still reads.
 *
 * @param {object} session the connection's own session, never the routed one
 * @param {string} name the canonical tool name
 * @param {object} args its arguments, `context` already stripped
 * @param {() => Promise<object|null>} widening what the call widens, worked out only for a machine run
 * @returns {Promise<string|null>}
 */
export async function machineRunHolds(session, name, args, widening) {
  if (session?.actorClientId !== MACHINE_RUN_CLIENT_ID) return null;
  const field = name === "set_area" ? Object.keys(HELD_AREA_FIELDS).find((key) => args?.[key] !== undefined) : undefined;
  if (field !== undefined) return heldLine(name, `field:${field}`, HELD_AREA_FIELDS[field]);
  const start = Object.hasOwn(HELD_STARTS, name) ? HELD_STARTS[name](args) : null;
  if (start !== null) return heldLine(name, "start", start);
  const widens = await widening();
  if (widens === null || widens.elsewhereOnly === true || widens.savedKey === true) return null;
  return heldLine(name, "widen", `Not done: this would ${widens.summary}, and work running on a person's computer can't share, publish, let more people see something or fetch a picture from an outside address. ${NOTHING_CHANGED} ${TELL_THEM}`);
}

/**
 * The refusal's words, after one log line: a refusal writes nothing else, so production can show the path ran. The line
 * names the tool and which rule held it, never the arguments or the person's words.
 */
function heldLine(name, why, words) {
  console.log(JSON.stringify({ event: "machine_run_held", tool: name, why }));
  return words;
}

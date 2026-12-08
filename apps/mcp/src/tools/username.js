/**
 * `manage_username` (`manage` action `username`): the person changes their own username from their own chat with Tex
 * (Sayo, 2026-12-08, through Billy: "Username change by text: yes of course"). The change is the app's own
 * (`apps/convex/functions/lib/usernameChange.ts`): twice in a lifetime, the old name stays theirs and keeps working, and
 * the reserved list holds. It is always the caller's own username, from the grant's own person; no argument names
 * anyone else.
 *
 * A change waits for the person's yes, checked by the gateway and never by the model, as a handle claim does
 * (`irreversible.js`): the summary says the old name, the new one and how many changes are left. A dry run changes
 * nothing and is never held. The control plane answers only a person's own texting grant, never a group chat's.
 *
 * Refused here, before anything is asked:
 * - **Group chats** (`context_texts_group`): someone else's words could rename them.
 * - **Machine runs** and home-only chats, by their own lists (`machineRun.js`, `http/texMcpHomeOnly.js`).
 * - **An untrusted turn**: when this turn's egress ledger is marked untrusted (it read a page or an email's words), so
 *   injected words cannot spend one of their two changes. A dry run still answers.
 * - **A change without the yes**: the change runs only on the replay of an approved hold (`session.egress.approved`),
 *   so a call that reached here past the gate changes nothing.
 */

import { TEXTS_GROUP_CLIENT_ID } from "../machines/reach.js";
import { toolError, toolText } from "./results.js";

export const USERNAME_APP_PATH = "Context app → Settings → Profile → Username → Change";
const MAX_NAME = 80;
const UNAVAILABLE = "changing a username is not available on this deployment.";
const NOT_FROM_GROUP = `A username is changed by its person in their own chat with Tex, never from a group chat. Ask them to text Tex directly, or use the ${USERNAME_APP_PATH}.`;
const UNTRUSTED_TURN = `This turn read something untrusted, so it can't change a username. Ask again in a new turn that hasn't, or use the ${USERNAME_APP_PATH}.`;
const NOT_THEIR_CHAT = `A username is changed by text only from the person's own chat with Tex. From here, they use the ${USERNAME_APP_PATH}.`;
const NEEDS_YES = "Not changed: a username change waits for the person's yes first. Call it again with the same arguments, and it is asked.";

/** `new` as a bare lowercased name, or null. */
function wantedOf(args) {
  const raw = typeof args?.new === "string" ? args.new.trim().replace(/^@/, "").toLowerCase() : "";
  return raw !== "" && raw.length <= MAX_NAME ? raw : null;
}

/** Whether this session may change a username at all, or the sentence that says why not. */
function refusalFor(session, { dryRun }) {
  if (session?.actorClientId === TEXTS_GROUP_CLIENT_ID) return NOT_FROM_GROUP;
  if (!dryRun && session?.egress?.ledger?.untrusted === true) return UNTRUSTED_TURN;
  return null;
}

const plural = (count) => `${count} change${count === 1 ? "" : "s"}`;

/**
 * What the held summary says, for the gate (`tools/session.js` `egressGate`): `{ current, wanted, left }` for a change
 * that would go through, `{ wanted }` when the control plane could not say, or null when nothing is held (a dry run,
 * a call this tool refuses anyway, or a change the control plane would refuse, which is then refused in words).
 */
export async function usernameHoldFacts(store, args, session) {
  if (args?.dry_run === true) return null;
  const wanted = wantedOf(args);
  if (wanted === null || refusalFor(session, { dryRun: false }) !== null) return null;
  const preview = await store?.workspaceSetup?.username?.({ check: wanted }).catch(() => null);
  if (preview?.status === "refused") return null;
  const facts = preview?.status === "done" ? preview.username : null;
  if (!facts || typeof facts !== "object") return { wanted };
  if (facts.refusal) return null;
  const state = facts.state;
  if (!state || typeof state.username !== "string") return { wanted };
  return { current: state.username, wanted: facts.wanted ?? wanted, left: Math.max(0, Number(state.changesLeft ?? 0) - 1) };
}

/** The held summary's words, for `irreversible.js`. */
export function usernameHeldSummary(facts) {
  if (typeof facts.current !== "string") return `change their username to @${facts.wanted} (twice in a lifetime)`;
  return `change their username from @${facts.current} to @${facts.wanted}; @${facts.current} stays theirs and keeps working, and ${plural(facts.left)} left after this`;
}

/** `toolManageUsername(store, args, session)`. `session` is the routed caller's (`tools/session.js`). */
export async function toolManageUsername(store, args = {}, session = null) {
  const username = store?.workspaceSetup?.username;
  if (typeof username !== "function") return toolError(UNAVAILABLE);
  const dryRun = args?.dry_run === true;
  const refused = refusalFor(session, { dryRun });
  if (refused) return toolError(refused);
  const wanted = wantedOf(args);
  if (wanted === null) return toolError("new is required: the username they want, without the @.");

  const preview = await username({ check: wanted });
  if (preview === null) return toolError("Their username could not be read just now. Nothing was changed; try again shortly.");
  if (preview.status === "refused") return toolError(NOT_THEIR_CHAT);
  if (preview.status !== "done") return toolError(`@${wanted} can't be a username: 3 to 32 lowercase letters, digits and hyphens.`);
  const { state, refusal } = preview.username ?? {};
  if (refusal) return toolError(`Not changed: ${refusal.message} ${state ? `Their username is still @${state.username}.` : ""}`.trim());
  if (dryRun) {
    return toolText(
      `Dry run, nothing changed: @${state?.username ?? "their username"} would become @${wanted}. The old name stays theirs and keeps working. ` +
        `${plural(state?.changesLeft ?? 0)} left now; a change waits for their yes.`,
    );
  }
  if (session?.egress?.approved !== true) return toolError(NEEDS_YES);

  const done = await username({ username: wanted });
  if (done?.status === "done" && done.username) {
    const { username: now, formerNames = [], changesLeft = 0 } = done.username;
    const kept = formerNames.length > 0 ? ` ${formerNames.map((name) => `@${name}`).join(", ")} stays theirs and keeps working.` : "";
    return toolText(`Their username is now @${now}.${kept} ${changesLeft === 0 ? "That was their last change." : `${plural(changesLeft)} left.`}`);
  }
  if (done?.status === "not_changed") return toolError(`Not changed: ${done.refusal?.message ?? "the change was refused."}`);
  if (done?.status === "refused") return toolError(NOT_THEIR_CHAT);
  return toolError("Their username could not be changed just now. Nothing was changed; try again shortly.");
}

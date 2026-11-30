/**
 * WHAT A TEXTED TURN MAY SEND OUT, SET BY CONTEXT ON A TURN OVER TEX'S MCP DOOR (`tools/texTurn.js`;
 * `docs/decisions/texting-assistant/tex-service.md`).
 *
 * In-process, Tex's turn sets three marks on the one `session.egress` the gateway's dispatcher reads for the whole
 * turn (`Supa-Media/tex:tex/gateway/agent/texEntryPoint/watchWhatLeaves.js`), and the held gates read them (`emailGate.js`,
 * `calendarGate.js`, `forwardRuleGate.js`, `googleChatGate.js`, `reportGate.js`, a handle claim in `session.js`):
 *
 *   - `texting`: the turn is a text, so a held step is asked about in the chat and released by a texted YES or a 👍,
 *     not in the app.
 *   - `group`: the chat's tagger (`from`), whose yes a hold waits for, and its people, whom an email or calendar change
 *     may be offered to (`offerFor.js`).
 *   - `liked`: the words of Tex's text that this text tapped 👍 or ❤️ on, which release a held email or message whose
 *     every recipient and whole body they hold, once a turn (`likedPreview.js`). In a group, only on words that asked
 *     the tagger by name.
 *
 * Over the door each call resolves a fresh session, so this file sets them again on every call, from Context's own
 * records and never from the call (its arguments, `_meta` or `person_said`):
 *
 *   - `texting` from the grant: a person's texting grant or a group chat's, in a turn that is not an own run.
 *   - `group` from the control plane (`controlPlane.chatPeople`, `lib/texIdentity/chatPeople.ts`), asked with the
 *     call's own token: the tagger's handle on an account holder's own tag ("" on a guest's or invited person's, who
 *     acts for nobody's own account, as in-process) and the people the tag was minted for. Kept in the turn's record
 *     after the first answer. A group grant the control plane names nothing for is a group that names nobody: no
 *     tagger's yes, no offer, no 👍 counts.
 *   - `liked` from the turn's kept words: the tapback the inbound handoff kept beside the person's text (`tex_turn` op
 *     `open`, `words.tapped`), written once by Tex's code before any call of the turn, the same trust as the words.
 *     Spent once a turn: the record keeps that it was, and that the shown copy was handed back (`reshown`), so a later
 *     call of the same turn does not get either again.
 */

import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
import { HANDLE, addressedTo } from "../../../../packages/shared/src/texContract/toolContract.cjs";
import { toolError } from "./results.js";
import { listPending } from "./approvals.js";

const TEXTING_CLIENTS = new Set([TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID]);
/** The tapbacks Messages has, as the texting Worker names them (`Supa-Media/tex:tex/gateway/agent/quoted.js`). */
const TAPBACKS = new Set(["Loved", "Liked", "Disliked", "Laughed at", "Emphasized", "Questioned", "Reacted"]);
/** The tapbacks that agree to what a text showed (`watchWhatLeaves.js`). */
const AGREES = new Set(["Liked", "Loved"]);
/** The most of a tapped text kept: a whole email draft, as the turn shows one (`quoted.js` `MAX_QUOTED`). */
export const MAX_TAPPED = 3_000;
/** Most people a chat names (`apps/convex/functions/textGroups.ts` `MAX_GROUP_PARTICIPANTS`). */
const MAX_PEOPLE = 32;

/** `{ words, how }` as the handoff sends a tapback beside the words: `{ tapped }`, null when none, or `{ refused }`. */
export function tappedOf(value) {
  if (value === undefined || value === null) return { tapped: null };
  if (typeof value !== "object" || Array.isArray(value) || typeof value.words !== "string" || value.words === "" || value.words.length > MAX_TAPPED || !TAPBACKS.has(value.how)) {
    return { refused: toolError(`Pass words.tapped as { words, how }: the text they tapped, at most ${MAX_TAPPED} characters, and the tapback. Then open the turn again.`) };
  }
  return { tapped: { words: value.words, how: value.how } };
}

/** A group as kept: `{ from, people }`, handles only, the tagger among the people; null for anything else. */
export function groupOf(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const from = typeof value.from === "string" && HANDLE.test(value.from) ? value.from : "";
  const named = Array.isArray(value.people) ? value.people.filter((handle) => typeof handle === "string" && HANDLE.test(handle)) : [];
  return { from, people: [...new Set([...(from ? [from] : []), ...named])].slice(0, MAX_PEOPLE) };
}

/** The group a group chat's grant is in, as the control plane names it for the call's own token; null when it names none. */
export async function chatPeopleOf(session, door = {}) {
  if (session?.actorClientId !== TEXTS_GROUP_CLIENT_ID) return null;
  const { controlPlane, token } = door ?? {};
  if (typeof controlPlane?.chatPeople !== "function" || typeof token !== "string" || token === "") return null;
  return groupOf(await controlPlane.chatPeople(token).catch(() => null));
}

/** A group grant's group nobody is named in: holds wait for no named tagger, nothing is offered, no 👍 counts. */
const NOBODY = Object.freeze({ from: "", people: [] });

/**
 * The marks for one call of a turn: `texting`, `group`, `liked` and `reshown`, to lay on its `session.egress`.
 * `turn` is what the record keeps: `complete`, `group` (Context's answer), `tapped` (the kept words' tapback) and
 * `spent` (`{ liked, reshown }`). Empty for any grant but a texting one, and for an own run.
 */
export function marksFor(session, { complete = false, group = null, tapped = null, spent = {} } = {}) {
  if (!TEXTING_CLIENTS.has(session?.actorClientId) || complete === true) return {};
  const inGroup = session.actorClientId === TEXTS_GROUP_CLIENT_ID ? { from: group?.from ?? "", people: [...(group?.people ?? NOBODY.people)] } : null;
  const agreed = tapped !== null && AGREES.has(tapped.how) && spent.liked !== true && (inGroup === null || addressedTo(tapped.words, inGroup.from));
  return {
    texting: true,
    ...(inGroup !== null ? { group: inGroup } : {}),
    ...(agreed ? { liked: tapped.words } : {}),
    ...(spent.reshown === true ? { reshown: true } : {}),
  };
}

/**
 * The asks and the offer this call raised, for Tex's own ledger (`Supa-Media/tex:tex/gateway/contextMcpBinding.js`): in-process
 * the held gates push them onto the turn's one ledger, which Tex then arms in one text (`textedAsk`) or offers by name.
 * Context's own records, by id, with what the person is shown; arming one is Context's check again (`tex_asks`).
 * `before` is the ids the ledger held, and whether it held an offer, before the call.
 */
export function raisedSince(ledger, before) {
  const asked = (Array.isArray(ledger?.asked) ? ledger.asked : [])
    .filter((record) => record !== null && typeof record === "object" && typeof record.id === "string" && !before.ids.has(record.id))
    .map((record) => ({ id: record.id, tool: record.tool, ...(typeof record.key === "string" ? { key: record.key } : {}), ...(typeof record.summary === "string" ? { summary: record.summary } : {}), ...(typeof record.detail === "string" ? { detail: record.detail } : {}), ...(typeof record.kind === "string" ? { kind: record.kind } : {}) }));
  const offered = !before.offered && ledger?.offered && typeof ledger.offered.who === "string" ? { who: ledger.offered.who, tool: ledger.offered.tool, ...(typeof ledger.offered.detail === "string" ? { detail: ledger.offered.detail } : {}) } : null;
  return { ...(asked.length > 0 ? { asked } : {}), ...(offered !== null ? { offered } : {}) };
}

/**
 * The ids of a turn's kept asks that no longer wait (withdrawn by Tex, `sameAsk.js` `withdrawAsks`, or answered): in-process
 * the turn takes them off its one ledger, so a later call is not told this answer already asks for something. Empty
 * when the turn kept none, or the store cannot say (nothing is dropped on a doubt).
 */
export async function goneAsks(store, session, asked) {
  if (!Array.isArray(asked) || asked.length === 0 || typeof session?.actorUserId !== "string") return new Set();
  try {
    const live = new Set((await listPending(store, { userId: session.actorUserId, ids: asked.map((ask) => ask.id) })).map(({ record }) => record.id));
    return new Set(asked.filter((ask) => !live.has(ask.id)).map((ask) => ask.id));
  } catch {
    return new Set();
  }
}

/** The ids and offer a ledger holds now, for `raisedSince`. */
export const heldNow = (ledger) => ({ ids: new Set((Array.isArray(ledger?.asked) ? ledger.asked : []).map((record) => record?.id)), offered: Boolean(ledger?.offered) });

/** What a call spent of its marks: the 👍'd words (`likedPreview.js` sets them null) and the shown copy's one hand-back. */
export function spentOf(egress, before = {}) {
  return { liked: before.liked === true || egress?.liked === null, reshown: before.reshown === true || egress?.reshown === true };
}

/**
 * `tex_connectors`: THE LIVE READS OF A PERSON'S MAIL, CALENDAR AND CONNECTED APPS THAT TEX'S OWN CODE MAKES.
 *
 * Tex is becoming its own service that reaches Context only over MCP
 * (docs/decisions/texting-assistant/tex-service.md). A check-in read the mail
 * that came in since it last looked, today's calendar, the Slack and Google
 * Chat messages written to the person (`Supa-Media/tex:tex/gateway/agent/newMail.js`,
 * `checkInSources.js`), and a page's upload box read an email or its
 * attachment (`uploads.js`), by calling the store's control-plane reads
 * (`http/routing.js` `attachLinkCalls`) itself. Each is now one call of this
 * action, which makes the very same store call, here:
 *
 *   - It is an action of the Tex service's door (`session.js` `callTexAction`),
 *     never a tool: it is not in the registry, so a model's call
 *     (`callToolForSession`) is told there is no such tool.
 *   - It acts on the store the session opened, the person's own, and nothing
 *     else: no argument names a workspace, a context, a person or a token. The
 *     control plane decides from the session's own token, exactly as it did for
 *     the direct call (whose mailbox, which calendar, whether Chat is granted,
 *     which app's token).
 *   - Only the reads below, each with exactly the arguments its call site
 *     passes, checked before the store is touched; anything else is refused.
 *     Slack is the one connector it calls, and only `auth.test` and
 *     `search.messages`: no other provider or method, and nothing that writes.
 *     A check-in also reads whether the person's own mailboxes are working
 *     (`mail_health`), and marks the ones it is texting them about as told
 *     (`mail_health_raise`: only an address and a state worth a word each,
 *     the control plane's own mark, which it keeps for the owner alone).
 *     Its Nudge reads the person's own onboarding state (`onboarding_state`:
 *     their life rung, which catalog entries they have and whether an AI app
 *     of theirs is connected, codes only, the same owner rule as their mailboxes).
 *     A turn's browser finds its saved Browserbase profile (`browser_profile`)
 *     and releases it (`browser_profile_forget`), by the owner tag Tex made:
 *     the control plane files it under the session's own workspace, and hands
 *     back the profile's id only, never a sign-in or a key.
 *   - The answer is the store's, passed through as it is, under `answer`, so a
 *     call site reads what it read before; `available` is false where the store
 *     has no such read (the call site's own `typeof … !== "function"` case). A
 *     read that throws answers an error result without the error's words, which
 *     Tex's wrapper (`Supa-Media/tex:tex/gateway/agent/connectorReads.js`) throws again
 *     into the call site's own `catch`. No credential is in any answer: the
 *     control plane holds every app's token and never hands it to the store.
 */

import { ACCOUNT } from "../../../../packages/shared/src/texContract/emailRead.cjs";
import { WORTH_SAYING } from "../../../../packages/shared/src/texContract/mailHealth.cjs";
import { toolError } from "./results.js";
import { grantBrowserOf } from "./grantChat.js";

export const TEX_CONNECTORS_TOOL = "tex_connectors";

const MESSAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** A check-in's new-mail query (`newMail.js` `newMailQuery`): after a time, in their inbox. */
const NEW_MAIL_QUERY = /^after:\d{1,12} in:inbox$/;
/** The most new emails one look asks for (`newMail.js` `MAX_NEW_MAIL`). */
const MAX_NEW_MAIL = 10;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Slack's searches a check-in makes (`checkInSources.js` `slackQueries`): to them, or mentioning their id, after a day. */
const SLACK_QUERY = /^(?:to:me|<@[A-Z0-9]{1,32}>) after:\d{4}-\d{2}-\d{2}$/;
const SLACK_SEARCH_ARGS = new Set(["query", "sort", "sort_dir", "count"]);
const MAX_SLACK_COUNT = 20;
/** The most mailboxes one check-in raises, and the longest address (`controlPlane/mailHealth.js`). */
const MAX_RAISED = 30;
/** A browser's owner tag and a chat's, as Tex makes them (`agent/browserProfile.js`, `browserOwner`). */
const HEX64 = /^[0-9a-f]{64}$/;
const BROWSER_PROVIDERS = new Set(["browserbase", "browser-use"]);
const MAX_ADDRESS = 254;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
/** The answer is in `structuredContent`; the text says only whether there was one, so an attachment is not carried twice. */
const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify({ available: data.available }) }], structuredContent: data });

/** The arguments `given` has beyond `allowed`, by name, or undefined. */
const extraOf = (given, allowed) => Object.keys(given).find((name) => !allowed.includes(name));

/**
 * Each read: the arguments it takes, a check of them (the refusal, or null), the store method it needs and
 * the call it makes. The calls are the call sites' own, argument for argument.
 */
const READS = Object.freeze({
  email_read: {
    args: ["address", "message_id", "attachment"],
    check: ({ address, message_id: id, attachment }) =>
      typeof address !== "string" || address !== address.toLowerCase() || !ACCOUNT.test(address) || typeof id !== "string" || !MESSAGE_ID.test(id)
        ? toolError(`${TEX_CONNECTORS_TOOL} reads an email by its address and id: pass them as an email:<address>/<id> id gives them.`)
        : attachment !== undefined && (!Number.isInteger(attachment) || attachment < 1 || attachment > 100)
          ? toolError(`${TEX_CONNECTORS_TOOL} reads an attachment by its number: pass 1 to 100, then try again.`)
          : null,
    method: (store) => store?.email?.read,
    call: (store, { address, message_id: id, attachment }) => store.email.read(address, id, attachment === undefined ? undefined : { attachment }),
  },
  email_new: {
    args: ["query", "limit"],
    check: ({ query, limit }) =>
      typeof query !== "string" || !NEW_MAIL_QUERY.test(query) || !Number.isInteger(limit) || limit < 1 || limit > MAX_NEW_MAIL
        ? toolError(`${TEX_CONNECTORS_TOOL} asks only for the inbox's mail after a time: pass after:<seconds> in:inbox and a limit of at most ${MAX_NEW_MAIL}, then try again.`)
        : null,
    method: (store) => store?.email?.search,
    // all: every inbox message since the time, not the 10 newest, so a check-in sees all mail since it last looked
    // (bug 52a2ae). An older control plane ignores it and answers the 10 newest, as before.
    call: (store, { query, limit }) => store.email.search({ query, limit, outsideSync: false, all: true }),
  },
  calendar_day: {
    args: ["date"],
    check: ({ date }) => (typeof date !== "string" || !DATE.test(date) ? toolError(`${TEX_CONNECTORS_TOOL} reads one day: pass its date as YYYY-MM-DD.`) : null),
    method: (store) => store?.calendar?.days,
    call: (store, { date }) => store.calendar.days({ date, days: 1 }),
  },
  google_chat_recent: {
    args: ["since"],
    check: ({ since }) => (!Number.isFinite(since) ? toolError(`${TEX_CONNECTORS_TOOL} reads Google Chat since a time: pass since in milliseconds.`) : null),
    method: (store) => store?.googleChat?.recent,
    call: (store, { since }) => store.googleChat.recent({ since }),
  },
  mail_health: {
    args: [],
    check: () => null,
    method: (store) => store?.mailHealth?.read,
    call: (store) => store.mailHealth.read(),
  },
  mail_health_raise: {
    args: ["mailboxes"],
    check: ({ mailboxes }) => raiseRefusal(mailboxes),
    method: (store) => store?.mailHealth?.raise,
    call: (store, { mailboxes }) => store.mailHealth.raise(mailboxes.map(({ address, state }) => ({ address, state }))),
  },
  onboarding_state: {
    args: [],
    check: () => null,
    method: (store) => store?.mailHealth?.onboarding,
    call: (store) => store.mailHealth.onboarding(),
  },
  browser_profile: {
    args: ["owner", "chat", "provider"],
    check: ({ owner, chat, provider }) =>
      !HEX64.test(String(owner)) || (chat !== null && !HEX64.test(String(chat)))
        ? toolError(`${TEX_CONNECTORS_TOOL} finds a browser profile by its owner tag: pass owner and chat (or null) as 64 hex characters, then try again.`)
        : provider !== undefined && provider !== null && !BROWSER_PROVIDERS.has(provider)
          ? toolError(`${TEX_CONNECTORS_TOOL} finds a browser profile at browserbase or browser-use: pass provider as one of those, or leave it out, then try again.`)
          : null,
    method: (store) => store?.browserProfiles?.get,
    // The grant's own browser only (`grantChat.js` `grantBrowserOf`): a group chat's grant naming another chat's hash
    // would have the control plane release that chat's profile (`browserProfiles.ts` `keepProfile`).
    mine: (own, { owner, chat }) => own !== null && owner === own.owner && chat === own.chat,
    call: (store, { owner, chat, provider }) => store.browserProfiles.get(owner, chat, provider ?? null),
  },
  browser_profile_forget: {
    args: ["owner"],
    check: ({ owner }) => (!HEX64.test(String(owner)) ? toolError(`${TEX_CONNECTORS_TOOL} releases a browser profile by its owner tag: pass owner as 64 hex characters, then try again.`) : null),
    method: (store) => store?.browserProfiles?.forget,
    mine: (own, { owner }) => own !== null && owner === own.owner,
    call: (store, { owner }) => store.browserProfiles.forget(owner),
  },
  slack: {
    args: ["method", "args"],
    check: ({ method, args }) => slackRefusal(method, args),
    method: (store) => store?.connectors?.call,
    call: (store, { method, args }) => store.connectors.call({ provider: "slack", method, args }),
  },
});

/** The refusal of a check-in's raise of the mailboxes it is texting about, or null: each one an address and a state worth a word. */
function raiseRefusal(mailboxes) {
  const plain = (mailbox) => isObject(mailbox) && typeof mailbox.address === "string" && mailbox.address !== "" && mailbox.address.length <= MAX_ADDRESS && WORTH_SAYING.has(mailbox.state);
  if (!Array.isArray(mailboxes) || mailboxes.length === 0 || mailboxes.length > MAX_RAISED || !mailboxes.every(plain)) {
    return toolError(`${TEX_CONNECTORS_TOOL} raises at most ${MAX_RAISED} mailboxes, each an address and a state worth a word: pass them so, then try again.`);
  }
  return null;
}

/** The refusal of a Slack call, or null: `auth.test` with nothing, or a check-in's own `search.messages`. */
function slackRefusal(method, args) {
  if (!isObject(args)) return toolError(`${TEX_CONNECTORS_TOOL} calls Slack with args: pass them as an object, then try again.`);
  if (method === "auth.test") return Object.keys(args).length === 0 ? null : toolError(`${TEX_CONNECTORS_TOOL} calls auth.test with no args: leave them out, then try again.`);
  if (method !== "search.messages") return toolError(`${TEX_CONNECTORS_TOOL} calls only Slack's auth.test and search.messages: use one of them, then try again.`);
  if (extraOf(args, [...SLACK_SEARCH_ARGS]) !== undefined) return toolError(`${TEX_CONNECTORS_TOOL} searches Slack with query, sort, sort_dir and count only: leave the rest out, then try again.`);
  const { query, sort, sort_dir: dir, count } = args;
  if (typeof query !== "string" || !SLACK_QUERY.test(query)) return toolError(`${TEX_CONNECTORS_TOOL} searches Slack only for what was written to them since a day: pass to:me or <@ID> with after:<date>, then try again.`);
  if (sort !== "timestamp" || dir !== "desc" || !Number.isInteger(count) || count < 1 || count > MAX_SLACK_COUNT) {
    return toolError(`${TEX_CONNECTORS_TOOL} searches Slack newest first: pass sort timestamp, sort_dir desc and a count of at most ${MAX_SLACK_COUNT}, then try again.`);
  }
  return null;
}

/**
 * One `tex_connectors` call on the session's own store: `{ read, ...that read's arguments }`.
 * → `{ available: false }` where the store has no such read, else `{ available: true, answer }`.
 */
export async function texConnectors(store, args, session = null) {
  const given = isObject(args) ? args : {};
  const read = Object.hasOwn(READS, given.read) ? READS[given.read] : null;
  if (read === null) return toolError(`${TEX_CONNECTORS_TOOL} has no such read: pass one of ${Object.keys(READS).join(", ")}.`);
  const { read: _name, ...rest } = given;
  const extra = extraOf(rest, read.args);
  if (extra !== undefined) return toolError(`${TEX_CONNECTORS_TOOL} takes no ${extra} for ${given.read}: leave it out, then try again.`);
  const refusal = read.check(rest);
  if (refusal !== null) return refusal;
  if (read.mine !== undefined && !read.mine(await grantBrowserOf(store?.env ?? {}, session), rest)) {
    return toolError(`${TEX_CONNECTORS_TOOL} ${given.read} answers this grant's own browser only: pass the tag tex_web browser_tag gave this turn.`);
  }
  if (typeof read.method(store) !== "function") return ok({ available: false });
  let answer;
  try {
    answer = await read.call(store, rest);
  } catch {
    return toolError(`${TEX_CONNECTORS_TOOL} could not ask for ${given.read} just now: try again in a moment.`);
  }
  return ok({ available: true, answer: answer ?? null });
}

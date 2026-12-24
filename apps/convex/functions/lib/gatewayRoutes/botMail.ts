/**
 * `POST /gateway/bots/mail` — `{ workspaceId, bot, area, note, from, type? }` → `{ ok, status }`, behind the gateway's
 * secret only (`gatewayRoute`), like `/gateway/rows/mirror`: the caller is the workspace object that just saved a new
 * line in an area's mail (`apps/mcp/src/workspaceStore/botMail.js`), with nobody signed in.
 *
 * What a caller holding only that secret can do here: make a bot that already has a webhook in that workspace hear
 * "mail arrived" for a path under its area's `mail/`, "a routine is due" (`type: "routine"`) for a path under its
 * area's `routines/`, or "you were tagged in a comment" (`type: "comment"`) on a note path and a thread id, within the
 * bot's hourly allowance, or "asks wait for you unread" (`type: "wake"`), cleared on the bot alone and then naming its
 * most urgent waiting ask (GB-276), or "new answers
 * on a form whose playbook names you" (`type: "form"`), naming the form's own files and row ids. It reads nothing back: no
 * address, no key, no note. See `functions/botHooks.ts`.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { json, randomOpaqueToken, stringField } from "../gatewayAuth";
import { hashToken } from "../crypto";
import { mailJoinName } from "@context/shared/src/areaBots.cjs";

/** A bot's run on Cloudflare (`botRunGrants.ts`), registered beside the bot routes here. */
export { BOT_RUN_GATEWAY_ROUTES } from "./botRunGrants";

/** A mail line's thread id and topic (`projects/mail-threading`), when they are well formed; nothing otherwise. */
function threadOf(body: Record<string, unknown>, type: "mail" | "routine"): { thread?: string; topic?: string } {
  const thread = stringField(body, "thread");
  if (type !== "mail" || thread === null || !/^t_[a-z0-9]{4}$/.test(thread)) return {};
  const topic = stringField(body, "topic");
  return topic !== null && topic.length <= 80 && !/[\u0000-\u001f]/.test(topic) ? { thread, topic } : { thread };
}

/**
 * A comment's key (`<thread>|<author>|<at>`, `apps/mcp/src/workspaceStore/commentTags.js`), the webhook call's
 * idempotency key, when it is well formed; nothing otherwise.
 */
function commentIdOf(body: Record<string, unknown>): { comment_id?: string } {
  const comment = stringField(body, "comment");
  return comment !== null && comment.length <= 200 && !/[\u0000-\u001f]/.test(comment) ? { comment_id: comment } : {};
}

/**
 * How a person's line is marked, as the workspace object staged it from the session behind the send: urgent, and typed
 * in the Context app by the person `from` names. Only mail, and `typed` only with a person's `@handle`.
 */
function markedOf(body: Record<string, unknown>, type: string, from: string): { urgent?: true; sender_type?: "human" } {
  if (type !== "mail") return {};
  return { ...(body.urgent === true ? { urgent: true as const } : {}), ...(body.typed === true && from.startsWith("@") ? { sender_type: "human" as const } : {}) };
}

/** The most of a message the route passes on; `hookPayload` cuts it to `HOOK_TEXT_MAX` and says so (GB-276). */
const TEXT_IN_MAX = 8000;

/**
 * A line or comment's own words, which the workspace object sends only where the bot reads that note at its own
 * clearance (`apps/mcp/src/workspaceStore/hookClearance.js`); nothing otherwise. Never stored here: passed to the one
 * call and dropped.
 */
function textOf(body: Record<string, unknown>): { text?: string } {
  const text = stringField(body, "text");
  return text === null || text.trim() === "" ? {} : { text: text.slice(0, TEXT_IN_MAX) };
}

const WAKE_NOTE = (value: unknown): value is string =>
  typeof value === "string" && value !== "" && value.length <= 512 && !value.startsWith("/") && !value.split("/").includes("..") && !/[\u0000-\u001f]/.test(value);
const WAKE_WHO = /^@[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$|^[a-z0-9][a-z0-9_.-]{0,39}$/;
const WAKE_PERSON = /^@[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/;
const WAKE_THREAD = /^t_[a-z0-9]{4}$|^[a-z0-9]{4,12}$/;
const WAKE_LIST_MAX = 20;

/**
 * What a wake says of its most urgent waiting ask (GB-276): its sender, note, thread, topic and words, and every
 * waiting note and sender. Each is held to its shape; anything else is left out. Read only after the wake is cleared
 * as a wake (`authorizeObjectMail` with `from: "context"` and no note), so naming a sender never changes who may be called.
 */
function wakeAskOf(body: Record<string, unknown>): {
  for_person?: string;
  from?: string;
  note?: string;
  thread?: string;
  topic?: string;
  text?: string;
  urgent?: boolean;
  notes?: string[];
  senders?: string[];
} {
  const out: { for_person?: string; from?: string; note?: string; thread?: string; topic?: string; text?: string; urgent?: boolean; notes?: string[]; senders?: string[] } = {};
  // Whose ask it is, when it is a new ask on the person the bot assists (SUPA-254): a handle, never an account.
  const person = stringField(body, "for_person");
  if (person !== null && WAKE_PERSON.test(person)) out.for_person = person;
  const from = stringField(body, "from");
  if (from !== null && from !== "context" && WAKE_WHO.test(from)) out.from = from;
  const note = stringField(body, "note");
  if (WAKE_NOTE(note)) {
    out.note = note;
    const thread = stringField(body, "thread");
    if (thread !== null && WAKE_THREAD.test(thread)) {
      out.thread = thread;
      const topic = stringField(body, "topic");
      if (topic !== null && topic !== "" && topic.length <= 80 && !/[\u0000-\u001f]/.test(topic)) out.topic = topic;
    }
    Object.assign(out, textOf(body));
  }
  if (body.urgent === true) out.urgent = true;
  const notes = Array.isArray(body.notes) ? body.notes.filter(WAKE_NOTE).slice(0, WAKE_LIST_MAX) : [];
  if (notes.length > 0) out.notes = notes;
  const senders = Array.isArray(body.senders)
    ? body.senders.filter((each): each is string => typeof each === "string" && each !== "context" && WAKE_WHO.test(each)).slice(0, WAKE_LIST_MAX)
    : [];
  if (senders.length > 0) out.senders = senders;
  return out;
}

export async function gatewayBotMailHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  // An area's routine that came due (`apps/mcp/src/workspaceStore/areaRoutines.js`): its note is the routine note. A
  // comment that tagged the bot (`apps/mcp/src/workspaceStore/commentTags.js`) names any note and its thread, no area.
  const said = stringField(body, "type");
  // A wake (agent mail v2, change 9: `apps/mcp/src/workspaceStore/botWake.js`): asks waited unread past their first
  // call. It names the bot only: no area, note or thread, so it can point the bot at nothing its own check won't.
  if (said === "wake") return await wakeHandler(ctx, body);
  // A form's new answers for a bot its playbook names (`apps/mcp/src/workspaceStore/formRows.js`): ids only.
  if (said === "form") return await formHandler(ctx, body);
  const type = said === "routine" ? "routine" : said === "comment" ? "comment" : "mail";
  const fields = {
    workspaceId: stringField(body, "workspaceId"),
    bot: stringField(body, "bot"),
    area: type === "comment" ? "" : stringField(body, "area"),
    note: stringField(body, "note"),
    from: stringField(body, "from"),
    thread: type === "comment" ? stringField(body, "thread") : "",
  };
  if (Object.values(fields).some((value) => value === null)) return json({ ok: false, status: 0, hook: false });
  const { workspaceId, bot, area, note, from, thread } = fields as Record<keyof typeof fields, string>;
  const cleared = await ctx.runMutation(internal.functions.botHooks.authorizeObjectMail, { workspaceId, bot, area, note, from, type, ...(type === "comment" ? { thread } : {}) });
  // Not this bot's to be woken here (no webhook, a path outside its folders, or its hourly allowance spent): nothing a
  // retry would change, so the gateway's ask states (`askStates.js`) leave it to the bot's checks.
  if (cleared === null) return json({ ok: false, status: 0, hook: false });
  const result = await ctx.runAction(internal.functions.botHooks.callBotHook, {
    workspaceId: cleared.workspaceId,
    bot,
    payload: {
      type,
      workspace: cleared.workspace,
      bot,
      from,
      area,
      note,
      ...(type === "comment" ? { thread, ...commentIdOf(body), ...textOf(body) } : { ...threadOf(body, type), ...markedOf(body, type, from), ...(type === "mail" ? textOf(body) : {}) }),
    },
  });
  return json(result);
}

/**
 * `{ workspaceId, bot, type: "wake", from?, note?, thread?, topic?, text?, urgent?, notes?, senders? }` → `{ ok, status }`:
 * one wake for a bot with a webhook, within its hourly allowance. It is cleared as a wake from Context naming no note,
 * exactly as before the ask's fields were added; those only say more in the body (GB-276).
 */
async function wakeHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const workspaceId = stringField(body, "workspaceId");
  const bot = stringField(body, "bot");
  if (workspaceId === null || bot === null) return json({ ok: false, status: 0 });
  const cleared = await ctx.runMutation(internal.functions.botHooks.authorizeObjectMail, { workspaceId, bot, area: "", note: "", from: "context", type: "wake" });
  if (cleared === null) return json({ ok: false, status: 0 });
  const result = await ctx.runAction(internal.functions.botHooks.callBotHook, {
    workspaceId: cleared.workspaceId,
    bot,
    payload: { type: "wake", workspace: cleared.workspace, bot, from: "context", ...wakeAskOf(body) },
  });
  return json(result);
}

/** A form answer's row id as the object sends it (`formRows.js`): a response id or a row number. */
const FORM_ROW_ID = /^[A-Za-z0-9_-]{1,64}$/;
const FORM_MAX_ROWS = 500;

/**
 * `{ workspaceId, bot, type: "form", note, form, csv, rows, kinds, batched }` → `{ ok, status }`: the bot a form's
 * playbook names hears which rows arrived. The paths are held to the one shape a form wake has
 * (`forms/<name>/<name>.md`, `.csv`, `.playbook.md`), so a caller holding the gateway's secret can point a bot only
 * at a form's own three files; the rows are ids, never values.
 */
async function formHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const workspaceId = stringField(body, "workspaceId");
  const bot = stringField(body, "bot");
  const note = stringField(body, "note");
  const form = stringField(body, "form");
  const csv = stringField(body, "csv");
  const rows = Array.isArray(body.rows) ? body.rows : null;
  const kinds = Array.isArray(body.kinds) ? body.kinds : [];
  if (workspaceId === null || bot === null || note === null || form === null || csv === null || rows === null) return json({ ok: false, status: 0, hook: false });
  const name = /^forms\/([A-Za-z0-9][A-Za-z0-9 ._-]{0,119})\/\1\.playbook\.md$/.exec(note)?.[1] ?? null;
  if (name === null || name.includes("..") || form.slice(form.lastIndexOf("/") + 1) !== `${name}.md` || csv !== `forms/${name}/${name}.csv` || form.length > 512) {
    return json({ ok: false, status: 0, hook: false });
  }
  if (rows.length < 1 || rows.length > FORM_MAX_ROWS || !rows.every((id) => typeof id === "string" && FORM_ROW_ID.test(id))) return json({ ok: false, status: 0, hook: false });
  const cleared = await ctx.runMutation(internal.functions.botHooks.authorizeObjectMail, { workspaceId, bot, area: "", note, from: "form", type: "form" });
  if (cleared === null) return json({ ok: false, status: 0, hook: false });
  const result = await ctx.runAction(internal.functions.botHooks.callBotHook, {
    workspaceId: cleared.workspaceId,
    bot,
    payload: {
      type: "form",
      workspace: cleared.workspace,
      bot,
      from: "form",
      area: "",
      note,
      form,
      csv,
      rows: rows as string[],
      kinds: rows.map((_, index) => (kinds[index] === "changed" ? "changed" : "added")),
      batched: body.batched === true,
    },
  });
  return json(result);
}

/**
 * `POST /gateway/bots/hook` — an agent setting, testing or listing a bot's webhook (`manage area`), behind both proofs:
 * the gateway's secret and the person's own access token, cleared as an editor of the workspace their grant names.
 * `{ action: "list" }` → `{ hooks }`; `{ action: "set", bot, address, header?, signingKey? }` → `{ host, headerEnds,
 * keyMade }`; `{ action: "test", bot, routine? }` → `{ ok, status }` (`routine: true` sends a routine wake whose job is the bot's setup check). A refusal is `{ error }` in words a person can act on. No
 * answer ever carries an address, a header's value or a key.
 */
export async function gatewayBotHookHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const expected = stringField(body, "expectedWorkspaceId");
  if (accessToken === null || expected === null) return json({ error: "refused" });
  // A bot login bound here before bindings moved to the workspace's object, carried there once (`botLoginsCarry.ts`).
  if (stringField(body, "action") === "carried") {
    return json(await ctx.runQuery(internal.functions.botLoginsCarry.carriedBotFor, { hashedAccessToken: await hashToken(accessToken), expectedWorkspaceId: expected }));
  }
  const cleared = await ctx.runQuery(internal.functions.controlPlane.editorClearanceForGateway, {
    hashedAccessToken: await hashToken(accessToken),
    expectedWorkspaceId: expected,
  });
  if (cleared === null) return json({ error: "Only an owner or editor of this workspace can change its bots." });
  const action = stringField(body, "action");
  const bot = stringField(body, "bot") ?? "";
  if (action === "list") {
    return json({ hooks: await ctx.runQuery(internal.functions.botHooks.botHookListFor, { workspaceId: cleared.workspaceId, userId: cleared.actorUserId }) });
  }
  if (action === "test") {
    const name = mailJoinName(bot);
    const allowed = await ctx
      .runMutation(internal.functions.botHooks.authorizeBotCall, { workspaceId: cleared.workspaceId, userId: cleared.actorUserId, bot: name, kind: "test" })
      .catch(() => null);
    if (allowed === null) return json({ error: `${bot} has no webhook here, or you've sent too many calls this hour.` });
    return json(
      await ctx.runAction(internal.functions.botHooks.callBotHook, {
        workspaceId: cleared.workspaceId,
        bot: name,
        actorUserId: cleared.actorUserId,
        // `routine: true` is setup's test routine (`apps/mcp/src/tools/notes/botBind.js` `toolSetupBot`): a real routine
        // wake whose job is to answer the bot's own setup check, so setup passes only when a routine gets done. It
        // names only that bot's check note, never a path the caller chose.
        payload:
          body.routine === true
            ? { type: "routine", workspace: allowed.workspace, bot: name, from: "context", area: `bots/${name}`, note: `bots/${name}/mail/context.md`, answer_in: `bots/${name}/mail/context.md` }
            : { type: "test", workspace: allowed.workspace, bot: name, from: allowed.from },
      }),
    );
  }
  if (action === "remove") {
    if (bot === "") return json({ error: "Pass the bot's name." });
    try {
      return json(
        await ctx.runMutation(internal.functions.botHooks.removeBotHookFor, { workspaceId: cleared.workspaceId, userId: cleared.actorUserId, bot, bound: body.bound === true }),
      );
    } catch (error) {
      const said = (error as { data?: { message?: unknown } })?.data?.message;
      return json({ error: typeof said === "string" ? said : "That webhook could not be removed." });
    }
  }
  if (action === "carry") {
    // setup_bot changed a bot's mail name: its webhook moves with it (`botHooks.ts` `carryBotHook`).
    const from = stringField(body, "from");
    if (from === null || bot === "") return json({ error: "Pass the bot's old and new mail names." });
    return json(await ctx.runMutation(internal.functions.botHooks.carryBotHook, { workspaceId: cleared.workspaceId, userId: cleared.actorUserId, from, to: bot }));
  }
  if (action === "ticket") {
    // A one-time ticket the bot spends from its shell with its header's value (`functions/botHookTickets.ts`).
    const address = stringField(body, "address");
    const headerName = stringField(body, "headerName");
    if (address === null || headerName === null || bot === "") return json({ error: "Pass the bot's name, its webhook address and the header's name." });
    const ticket = randomOpaqueToken(32);
    const refused = await ctx.runMutation(internal.functions.botHookTickets.mintBotHookTicket, {
      hashedTicket: await hashToken(ticket),
      hashedAccessToken: await hashToken(accessToken),
      workspaceId: cleared.workspaceId,
      userId: cleared.actorUserId,
      bot,
      address,
      headerName,
    });
    return json(refused ?? { ticket, minutes: 10 });
  }
  if (action === "set") {
    const address = stringField(body, "address");
    if (address === null || bot === "") return json({ error: "Pass the bot's name and its webhook address." });
    const header = stringField(body, "header");
    const signingKey = stringField(body, "signingKey");
    const owner = stringField(body, "owner");
    try {
      return json(
        await ctx.runAction(internal.functions.botHooks.setBotHookFor, {
          workspaceId: cleared.workspaceId,
          userId: cleared.actorUserId,
          bot,
          address,
          ...(header === null ? {} : { headerLine: header }),
          ...(signingKey === null ? {} : { signingKey }),
          ...(owner === null ? {} : { owner }),
        }),
      );
    } catch (error) {
      const said = (error as { data?: { message?: unknown } })?.data?.message;
      return json({ error: typeof said === "string" ? said : "That webhook could not be saved." });
    }
  }
  return json({ error: "action is list, set, remove, carry, ticket or test." });
}

/** The longest header value a ticket takes. */
const HEADER_VALUE_MAX = 4096;

/**
 * `POST /gateway/bots/hook-ticket` — `{ ticket, value }` → `{ host, headerEnds }`, behind the gateway's secret only:
 * the caller is the gateway's `PUT /api/bot-hook`, where a bot ran the command `manage area` gave it. The ticket is the
 * person's authority, spent once; the person it names is cleared again with the token that minted it, so a revoked
 * grant or a lost role spends nothing. The answer never carries the value.
 */
export async function gatewayBotHookTicketHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const ticket = stringField(body, "ticket");
  const value = stringField(body, "value")?.trim() ?? "";
  if (ticket === null || !/^[A-Za-z0-9_-]{16,256}$/.test(ticket)) return json({ error: "refused" });
  if (value === "" || value.length > HEADER_VALUE_MAX || /[\r\n]/.test(value)) return json({ error: "Send the header's value, on one line, as the body." });
  const spent = await ctx.runMutation(internal.functions.botHookTickets.spendBotHookTicket, { hashedTicket: await hashToken(ticket) });
  const refused = { error: "This command was already used or has expired. Ask manage area for a new one." };
  if (spent === null) return json(refused);
  const cleared = await ctx.runQuery(internal.functions.controlPlane.editorClearanceForGateway, {
    hashedAccessToken: spent.hashedAccessToken,
    expectedWorkspaceId: spent.workspaceId,
  });
  if (cleared === null || cleared.workspaceId !== spent.workspaceId || cleared.actorUserId !== spent.userId) return json(refused);
  try {
    const saved = await ctx.runAction(internal.functions.botHooks.setBotHookFor, {
      workspaceId: spent.workspaceId,
      userId: spent.userId,
      bot: spent.bot,
      address: spent.address,
      headerLine: `${spent.headerName}: ${value}`,
    });
    return json({ host: saved.host, headerEnds: saved.headerEnds });
  } catch (error) {
    const said = (error as { data?: { message?: unknown } })?.data?.message;
    return json({ error: typeof said === "string" ? said : "That webhook could not be saved." });
  }
}

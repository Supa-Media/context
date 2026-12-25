/**
 * `vault_type`: TEX'S BROWSER SIGNS IN AND PAYS WITH WHAT THE PERSON SAVED, AND TEX NEVER HOLDS IT.
 *
 * Tex is an MCP client of Context. Its `fill_login`, `fill_card` and
 * `make_login` (`packages/shared/src/texContract/vaultTools.cjs`) are this
 * one tool: Tex says where its browser is, and Context opens the login or
 * card (`vault/fill.js`) and types it into that browser itself
 * (`vault/agent/browserTyper.js`). Its browser's kept sign-ins (`browserJar`)
 * are sealed and opened here too, with the workspace's data key, which never
 * leaves Context. Nothing that opens a vault secret runs in Tex
 * (docs/decisions/texting-assistant/vault.md).
 *
 * It is an action of the Tex service's door (`session.js` `callTexAction`),
 * never a tool: no model calls it, Tex's included, since a model told it could
 * would read the browser's sign-ins. Through that door, only Tex's own clients
 * reach it; any other connection is told there is no such tool.
 */

import { CONTROL_PLANE_CLIENTS } from "../workspaceStore/personRows.js";
import { browserOwner, groupBrowserOwner } from "../../../../packages/shared/src/texContract/browserOwner.cjs";
import { grantChatOf } from "./grantChat.js";
import { TEXTS_GROUP_CLIENT_ID } from "../machines/reach.js";
import { FILL_CARD_TOOL, FILL_LOGIN_TOOL, MAKE_LOGIN_TOOL } from "../../../../packages/shared/src/texContract/vaultTools.cjs";
import { browserTyper, checkHandle } from "../vault/agent/browserTyper.js";
import { fillLoginTool, savedLoginOn } from "../vault/agent/fillLogin.js";
import { fillCardTool } from "../vault/agent/fillCard.js";
import { makeLoginTool } from "../vault/agent/makeLogin.js";
import { browserJar } from "../vault/agent/browserJar.js";
import { toolError } from "./results.js";
import { sandboxGateOf } from "../labSandbox/policy.js";

export const VAULT_TYPE_TOOL = "vault_type";
const UNKNOWN = `unknown tool: ${VAULT_TYPE_TOOL}`;

/** The app's own client: a person's Tex chat in the app. */
const CONSOLE_CLIENT_ID = "context_console";

const FILLS = new Set([FILL_LOGIN_TOOL, FILL_CARD_TOOL, MAKE_LOGIN_TOOL]);
/** Turns of a group chat that nobody there texted, as Tex's code names them (`turn`), and what each says instead of paying. */
const OWN_TURNS = Object.freeze({
  job: "I can't pay from a background job. Ask me in the chat when you're ready to pay.",
  job_report: "I can't pay from a background job. Ask me in the chat when you're ready to pay.",
  routine: "I can't pay from a routine. Ask me in the chat when you're ready to pay.",
});
const JAR = new Set(["jar_load", "jar_save", "jar_forget"]);

/** Whether the grant is one of Tex's own: the texting clients, its scheduled runs, or the app. */
export function isTexClient(store, session = null) {
  const clientId = session?.actorClientId ?? store?.actor?.clientId;
  return typeof clientId === "string" && (CONTROL_PLANE_CLIENTS.has(clientId) || clientId === CONSOLE_CLIENT_ID);
}

const counted = (value) => (Number.isInteger(value) && value >= 0 && value <= 100 ? value : 0);

const json = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });

/**
 * The browser Tex named is this grant's own: a group chat's grant, its own
 * chat's (`grantChat.js`: the chat Context holds for the grant, never the two
 * hashes a call names, which anyone who knows who is in a chat can work out;
 * until 2026-11-29 the call's were read, so a grant could name another chat's
 * browser and its jar); any other grant, its person's. A tag is made from the
 * deployment's secret, so it cannot be guessed; Cloudflare's browser is named
 * by its session, which only the question that opened it holds.
 */
async function ownsBrowser(env, store, handle, chat, session) {
  if (handle.provider === "cloudflare") return true;
  if (session?.actorClientId === TEXTS_GROUP_CLIENT_ID) {
    const tag = chat === null ? null : await groupBrowserOwner(env, chat).catch(() => null);
    return tag !== null && tag === handle.owner;
  }
  const mine = await browserOwner(env, store?.actor?.userId).catch(() => null);
  return mine !== null && mine === handle.owner;
}

/**
 * `options.session` is the caller's grant; `options.binding` the screenshot
 * Worker's, for tests (a real call uses `env.SITE_SHOTS`).
 */
export async function toolVaultType(store, args, options = {}) {
  // Word for word the dispatcher's answer for a name it does not know (`dispatch.js`), so no client learns it exists.
  if (!isTexClient(store, options.session ?? null)) return toolError(UNKNOWN);
  // A Lab test chat has no browser, and its sign-ins are nobody's (`labSandbox/policy.js`).
  if (sandboxGateOf(store?.env) !== null || options.session?.labSandbox) return toolError("Answer without the browser.");
  const what = args?.do;
  // The grant's own chat, never the call's `group` (`ownsBrowser`).
  const group = await grantChatOf(store?.env ?? {}, options.session ?? null).catch(() => null);
  // A group chat's grant with no chat kept has no jar of its own, and never another's (nor its sponsor's own).
  const chatless = options.session?.actorClientId === TEXTS_GROUP_CLIENT_ID && group === null;

  if (JAR.has(what)) {
    const jar = chatless ? null : browserJar(store, { group });
    if (what === "jar_load") return json({ jar: jar === null ? null : await jar.load() });
    if (jar === null) return json({ ok: false });
    if (what === "jar_forget") return json({ ok: await jar.forget() });
    await jar.save(args?.jar);
    return json({ ok: true });
  }

  if (what === "saved_login_on") {
    return json({ saved: typeof args?.origin === "string" ? await savedLoginOn(store)(args.origin) : false });
  }

  if (!FILLS.has(what)) return toolError("Pass a known do.");
  const checked = checkHandle(args?.browser);
  if (checked.error) return toolError(checked.error);
  const env = store?.env ?? {};
  if (!(await ownsBrowser(env, store, checked.handle, group, options.session ?? null))) return toolError("Use their own browser.");
  const browser = browserTyper(options.binding ?? env.SITE_SHOTS ?? null, checked.handle);
  const state = args?.state && typeof args.state === "object" ? args.state : {};
  const toolArgs = args?.arguments && typeof args.arguments === "object" && !Array.isArray(args.arguments) ? args.arguments : {};

  if (what === FILL_LOGIN_TOOL) {
    const tool = fillLoginTool(browser, store, { used: counted(state.used) });
    const result = await tool.call(toolArgs);
    return { ...result, _meta: { vault: { used: tool.used() } } };
  }
  if (what === FILL_CARD_TOOL) {
    // In a group chat a card is filled only in a turn somebody there started: Tex's code says when a turn is none. Read
    // from the call itself, never from `arguments`, which are the model's.
    const own = options.session?.actorClientId === TEXTS_GROUP_CLIENT_ID && Object.hasOwn(OWN_TURNS, args?.turn) ? OWN_TURNS[args.turn] : null;
    if (own !== null) return { ...toolError(`This call filled nothing, and trying again here won't change it. Leave the checkout as it is and tell them: "${own}"`), _meta: { vault: { used: counted(state.used) } } };
    // A texted turn's payment ask goes out with its answer: handed back for Tex's ledger to text (`vault/pay.js`).
    // `inApp`: it waits for a yes in the app instead, so Tex knows no text of theirs is one.
    const asks = args?.texted === true ? { asked: [] } : null;
    const tool = fillCardTool(browser, store, { asks, used: counted(state.used), payment: checked.handle.payment });
    const result = await tool.call(toolArgs);
    return { ...result, _meta: { vault: { used: tool.used(), ...(asks !== null ? { asked: asks.asked } : {}), ...(tool.inApp() ? { inApp: true } : {}) } } };
  }
  const tool = makeLoginTool(browser, store, { used: counted(state.used), made: Array.isArray(state.made) ? state.made.slice(0, 10) : [] });
  const result = await tool.call(toolArgs);
  return { ...result, _meta: { vault: { used: tool.used(), made: tool.made() } } };
}

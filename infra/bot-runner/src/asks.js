/**
 * What the runner accepts from the gateway, checked strictly: unknown paths, unknown keys and anything malformed are
 * refused, so a wrong id can never name another workspace's object by accident.
 */

import { TEX_KEYS, MAX_ASSIGN_BYTES, texAskOf } from "./texAsks.js";
import { planOf } from "./wakePrompt.js";

const WORKSPACE = /^[A-Za-z0-9_-]{1,64}$/;
const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HANDLE = /^@?[a-z0-9][a-z0-9-]{0,39}$/i;
const LOGIN_ID = /^[a-z0-9]{8,64}$/;
const CODE = /^[\x21-\x7e]{4,512}$/;
const ITEM_KEYS = new Set(["type", "note", "area", "from", "thread", "topic", "form", "version", "urgency", "unified", "human"]);
const MAX_BYTES = 4096;
/** Room for a timed wake's open rows, every one at its longest (`wakePrompt.js`). */
const MAX_DELIVER_BYTES = 32 * 1024;

const KEYS = {
  "/antigravity": ["workspaceId","owner","bot","op","loginId","code","key","data","model"],
  "/codex/start": ["workspaceId", "bot", "owner"],
  "/codex/check": ["workspaceId", "bot", "owner", "loginId"],
  "/probe": ["workspaceId", "bot", "model", "secret", "env", "harness"],
  "/deliver": ["workspaceId", "bot", "owner", "botName", "item", "urgent", "soon", "batchMinutes"],
  "/next-run": ["workspaceId","bot"],
  "/signed-in": ["workspaceId", "bot"],
  "/status": ["workspaceId", "bot"],
  "/live": ["workspaceId", "bot"],
  "/reset": ["workspaceId", "bot"],
  "/stop": ["workspaceId", "bot"],
  "/raise": ["workspaceId", "bot", "usd"],
  "/login/start": ["workspaceId", "bot"],
  "/login/finish": ["workspaceId", "bot", "loginId", "code"],
  ...TEX_KEYS,
};

function itemOf(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const item = {};
  for (const [key, field] of Object.entries(value)) {
    // A timed wake's open rows (`wakePrompt.js`), on no other item.
    if (key === "plan" && value.type === "work") {
      if ((item.plan = planOf(field)) === null) return null;
      continue;
    }
    if (!ITEM_KEYS.has(key) || typeof field !== "string" || field.length > 300) return null;
    item[key] = field;
  }
  return typeof item.type === "string" && item.type !== "" ? item : null;
}

/** The ask for `path`, or null. */
export function askOf(path, text) {
  const keys = KEYS[path];
  if (!keys || typeof text !== "string" || text.length === 0 || text.length > (path === "/antigravity" ? 100000 : path === "/probe" ? 24576 : path === "/deliver" ? MAX_DELIVER_BYTES : path === "/tex/assign" ? MAX_ASSIGN_BYTES : path === "/tex/deliver" ? MAX_DELIVER_BYTES : MAX_BYTES)) return null;
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  if (Object.keys(body).some((key) => !keys.includes(key))) return null;
  if (typeof body.workspaceId !== "string" || !WORKSPACE.test(body.workspaceId)) return null;
  if (typeof body.bot !== "string" || !BOT.test(body.bot)) return null;
  const ask = { workspaceId: body.workspaceId, bot: body.bot };
  if (path.startsWith("/tex/")) return texAskOf(path, body, ask);
  if (path === "/antigravity") {
    if (typeof body.owner!=="string" || !WORKSPACE.test(body.owner)) return null;
    const {op,key,data,loginId,model,code}=body;
    const login=["login-start","login-finish","login-cancel"].includes(op);
    if (!login && op!=="test" && op!=="models") return null;
    if (login ? typeof loginId!=="string" || !/^[a-f0-9]{32}$/.test(loginId) || data!==undefined :
        loginId!==undefined || typeof data!=="string" || !/^[A-Za-z0-9+/=]{36,96000}$/.test(data)) return null;
    if ((!login || op==="login-finish") ? typeof key!=="string" || !/^[A-Za-z0-9+/]{43}=$/.test(key) : key!==undefined) return null;
    if (code!==undefined && (op!=="login-finish" || typeof code!=="string" || !CODE.test(code))) return null;
    if (op==="test" ? typeof model!=="string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(model) : model!==undefined) return null;
    return body;
  }
  if (path === "/codex/start" || path === "/codex/check") {
    if (typeof body.owner !== "string" || !WORKSPACE.test(body.owner)) return null;
    if (path === "/codex/check" && (typeof body.loginId !== "string" || !LOGIN_ID.test(body.loginId))) return null;
    return body;
  }
  if (path === "/probe") {
    if (!["codex","claude-code"].includes(body.harness) || typeof body.model !== "string" || !/^[a-z0-9][a-z0-9._/-]{0,127}$/.test(body.model)) return null;
    if (!body.env || typeof body.env !== "object" || !["chatgpt.com","api.anthropic.com","api.deepseek.com","openrouter.ai"].includes(body.secret?.host)) return null;
    if ((body.harness === "codex") !== Boolean(body.secret.codexAccount)) return null;
    return body;
  }
  if (path === "/deliver") {
    if (typeof body.owner !== "string" || !HANDLE.test(body.owner)) return null;
    const item = itemOf(body.item);
    if (item?.unified !== undefined && item.unified !== "1") return null;
    if (item?.urgency !== undefined && (item.urgency !== "urgent" || body.urgent !== true)) return null;
    // A person's waking line (SUPA-267): only on an urgent, unified item.
    if (item?.human !== undefined && (item.human !== "1" || item.urgency !== "urgent" || item.unified !== "1")) return null;
    if (item === null) return null;
    const botName = typeof body.botName === "string" && body.botName.trim() !== "" ? body.botName.trim().slice(0, 64) : body.bot;
    // The card's batch window: a whole number of minutes from 1 to 30, or left out for the default.
    if (body.batchMinutes !== undefined && !(Number.isInteger(body.batchMinutes) && body.batchMinutes >= 1 && body.batchMinutes <= 30)) return null;
    if (body.soon !== undefined && body.soon !== true) return null;
    return { ...ask, owner: body.owner, botName, item, urgent: body.urgent === true, ...(body.soon ? { soon: true } : {}), ...(body.batchMinutes === undefined ? {} : { batchMinutes: body.batchMinutes }) };
  }
  if (path === "/raise") {
    if (typeof body.usd !== "number" || !Number.isFinite(body.usd) || body.usd <= 0 || body.usd > 100) return null;
    return { ...ask, usd: body.usd };
  }
  if (path === "/login/finish") {
    if (typeof body.loginId !== "string" || !LOGIN_ID.test(body.loginId) || typeof body.code !== "string" || !CODE.test(body.code)) return null;
    return { ...ask, loginId: body.loginId, code: body.code };
  }
  return ask;
}

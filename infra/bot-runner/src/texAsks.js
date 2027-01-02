/** What the runner accepts for a helper Tex asks for (`texHelpers.js`), checked as strictly as every other ask (`asks.js`). */

const HANDLE = /^@?[a-z0-9][a-z0-9-]{0,39}$/i;
const JOB = /^[A-Za-z0-9_-]{1,64}$/;
const RUN = /^bx_[0-9a-f]{32}$/;
const MESSAGE = /^[A-Za-z0-9_-]{1,64}$/;
const SESSION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const MAX_BRIEF = 200_000;
export const MAX_MESSAGE = 4_000;
export const MAX_PART = 200;
/** A brief whose every character is escaped still fits. */
export const MAX_ASSIGN_BYTES = 6 * MAX_BRIEF + 8 * 1024;

const WHO = ["workspaceId", "bot"];
export const TEX_KEYS = {
  "/tex/assign": [...WHO, "owner", "botName", "jobId", "part", "title", "brief", "size", "tool", "resumeSession", "deadline"],
  "/tex/status": [...WHO, "runId"],
  "/tex/deliver": [...WHO, "runId", "messageId", "text", "from"],
  "/tex/cancel": [...WHO, "runId", "jobId", "part", "all"],
};

const words = (value, max) => typeof value === "string" && value.trim() !== "" && value.length <= max;
const line = (value, max) => words(value, max) && !/[\u0000-\u001f\u007f]/.test(value);
const isJob = (body) => typeof body.jobId === "string" && JOB.test(body.jobId) && Number.isInteger(body.part) && body.part >= 1 && body.part <= MAX_PART;
const isRun = (body) => typeof body.runId === "string" && RUN.test(body.runId);
const pick = (body, keys) => Object.fromEntries(keys.filter((key) => body[key] !== undefined).map((key) => [key, body[key]]));

/** The ask for `path`, or null. `who` is the workspace and bot, already checked. */
export function texAskOf(path, body, who) {
  if (path === "/tex/assign") {
    const { owner, botName, title, brief, size, tool, resumeSession, deadline } = body;
    if (!isJob(body) || typeof owner !== "string" || !HANDLE.test(owner) || !words(brief, MAX_BRIEF)) return null;
    if (title !== undefined && !line(title, 80)) return null;
    if (size !== undefined && !["small", "medium", "large"].includes(size)) return null;
    if (tool !== undefined && !["claude-code", "codex", "antigravity"].includes(tool)) return null;
    if (resumeSession !== undefined && !(typeof resumeSession === "string" && SESSION.test(resumeSession))) return null;
    if (deadline !== undefined && !Number.isSafeInteger(deadline)) return null;
    return { ...who, owner, botName: line(botName, 64) ? botName.trim() : who.bot, title: title ?? "Task", brief, ...pick(body, ["jobId", "part", "size", "tool", "resumeSession", "deadline"]) };
  }
  if (path === "/tex/status") return isRun(body) ? { ...who, runId: body.runId } : null;
  if (path === "/tex/deliver") {
    if (!isRun(body) || typeof body.messageId !== "string" || !MESSAGE.test(body.messageId) || !words(body.text, MAX_MESSAGE)) return null;
    if (body.from !== undefined && !line(body.from, 80)) return null;
    return { ...who, ...pick(body, ["runId", "messageId", "text", "from"]) };
  }
  if (body.all !== undefined) return body.all === true && [body.runId, body.jobId, body.part].every((each) => each === undefined) ? { ...who, all: true } : null;
  if (body.runId !== undefined) return isRun(body) && body.jobId === undefined && body.part === undefined ? { ...who, runId: body.runId } : null;
  return isJob(body) ? { ...who, jobId: body.jobId, part: body.part } : null;
}

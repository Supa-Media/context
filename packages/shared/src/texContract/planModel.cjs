/**
 * A PERSON'S OWN PLAN, SPENT WITHOUT TEX HOLDING IT (SUPA-367, `docs/decisions/app-and-console/bot-door.md`): how Tex's
 * Worker sends one of Claude Code's own model requests through Context, which adds the sign-in.
 *
 * `POST PLAN_MODEL_PATH?path=<one of PLAN_MODEL_API_PATHS>` on the `TexMcp` binding (`apps/mcp/src/http/planModelDoor.js`),
 * the run's own grant in `Authorization: Bearer`, `PLAN_HARNESS_HEADER: claude-code`, and the request's body as the
 * coding tool wrote it. The gateway finds the environment that grant's person (or bot) names, opens the sign-in saved
 * for it, sends the request on and streams the answer back. No sign-in is ever in an answer.
 *
 * Every answer from the door carries `PLAN_HEADER`:
 *
 *   used       the provider answered on the plan; the body is the provider's
 *   none       nothing was sent. 409 `{ error: "no_plan", why }`, `why` one of `PLAN_WHYS`
 *   refused    the plan was tried and the provider would not serve it; the status is the provider's
 *
 * An answer without the header is from a gateway older than this file, which the caller reads as `none`.
 *
 * Pure, with no imports.
 */
"use strict";

const PLAN_MODEL_PATH = "/tex-mcp/plan-model";
/** The one host path a request may ask for, in `?path=`. */
const PLAN_MODEL_API_PATHS = Object.freeze(["/v1/messages", "/v1/messages/count_tokens"]);
const PLAN_HARNESS_HEADER = "x-context-plan-harness";
const PLAN_HARNESSES = Object.freeze(["claude-code"]);
const PLAN_HEADER = "x-context-plan";
const PLAN_STATES = Object.freeze(["used", "none", "refused"]);
/** The request headers passed on; every other one is dropped. */
const PLAN_FORWARDED_HEADERS = Object.freeze(["anthropic-beta", "anthropic-version", "x-app", "user-agent"]);
/** The coding tool sends this in `anthropic-beta` when it runs on a sign-in, and never with a key. */
const PLAN_SIGN_IN_BETA = "oauth-2025-04-20";
/**
 * off: not on for this person or deployment. no environment: nothing names one here, or it is not there for them.
 * bad environment: its note can't be read. no sign-in: it has none of theirs. resting: each of theirs is at its limit.
 * not a sign-in request: the coding tool was not in its sign-in mode. bot limit: the running bot reached the
 * `daily_limit` on its card, whoever's plan pays (`botDoor.cjs` `BOT_OVER_OWN_LIMIT`).
 */
const PLAN_WHYS = Object.freeze(["off", "no environment", "bad environment", "no sign-in", "resting", "not a sign-in request", "bot limit"]);

module.exports = {
  PLAN_MODEL_PATH,
  PLAN_MODEL_API_PATHS,
  PLAN_HARNESS_HEADER,
  PLAN_HARNESSES,
  PLAN_HEADER,
  PLAN_STATES,
  PLAN_FORWARDED_HEADERS,
  PLAN_SIGN_IN_BETA,
  PLAN_WHYS,
};

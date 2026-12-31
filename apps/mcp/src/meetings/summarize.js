/**
 * `POST /meetings/summary` — write a meeting note's `## Summary`.
 *
 * The app asks for this when somebody opens a meeting note that has none yet,
 * and again when they press Redo summary. What a summary says, when one is due
 * and how it goes into the note are the Meetings package's
 * (`packages/meetings/server/summarize.js`). This file is Context's side of it:
 *
 *  - **The note is read and saved as the caller** (`../apps/callerNotes.js`).
 *    Visibility, encryption, the collaboration merge, the activity line and the
 *    live update to an open editor are therefore the same as any agent's edit,
 *    and the write is conditional on the etag it read.
 *  - **The control plane decides whether a summary may run, before any model
 *    call**: first the caller's own yes to AI transcription and summaries
 *    (`not_allowed` without it), then the allowance, which it counts
 *    (`apps/convex/functions/meetingSummary.ts`). It is told token counts
 *    afterwards and never a word of the meeting.
 *
 * The model is Haiku through the deployment's AI gateway, asked twice: once to
 * write and once to check the draft against the transcript. A check that fails
 * keeps the draft; a write that fails leaves a line saying so, which the next
 * open retries. The model and both prompts come from
 * `@context-lc ai/production/meeting-summaries.md` when it validates
 * (`summaryPrompts`), and the built-in words otherwise. Both requests carry
 * the names this workspace uses (`names.js`), so a misheard "Text" is
 * written as the Tex they meant.
 */

import { MAX_INSTRUCTION_CHARS, SUMMARY_TOOL } from "../../../../packages/meetings/src/summary.js";
import { draftSummary as draftWith, summarizeMeeting } from "../../../../packages/meetings/server/summarize.js";
import { promptSections } from "../../../../packages/shared/src/models/promptSections.cjs";
import { notesAs } from "../apps/callerNotes.js";
import { DEFAULT_MODEL, askModel as askGateway, gatewayMetadata, isGatewayModel, modelConfig } from "../models/client.js";
import { loadPrivacyState } from "../privacy/state.js";
import { workspaceNames } from "./names.js";

/** The route, beside the workspace selector: `/@team/meetings/summary` is the team's. */
export const MEETING_SUMMARY_PATH = "/meetings/summary";

/** Room for one long answer: four paragraphs, two tables, a chart and the tasks. */
const SUMMARY_OUTPUT_TOKENS = 4096;

/** The request body is a path and a sentence; anything bigger is not this route's. */
const MAX_BODY_BYTES = 4096;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
  });
}

/** The caller's own yes, asked of the control plane; anything else, a failure included, is no. */
async function aiConsented(controlPlane, session) {
  if (typeof controlPlane?.transcriptionConsent !== "function") return false;
  return (await controlPlane.transcriptionConsent(session.accessToken, session.workspaceId).catch(() => false)) === true;
}

function addUsage(total, usage) {
  total.input += usage?.input ?? 0;
  total.output += usage?.output ?? 0;
  total.cacheRead += usage?.cacheRead ?? 0;
  total.cacheWrite += usage?.cacheWrite ?? 0;
}

/**
 * The model and the two prompts a summary runs with: the setup note's
 * `## Write` and `## Check` sections and its `models.main` when that is a
 * gateway model, each falling back on its own to the built-in one, so a note
 * missing a section changes only the other.
 *
 * @param {object|null} setup a parsed setup (`summarySetup.js` `parseSummarySetup`), or null
 * @returns {{model: string, write: string|undefined, check: string|undefined, version: string|null}}
 */
export function summaryPrompts(setup) {
  if (!setup) return { model: DEFAULT_MODEL, write: undefined, check: undefined, version: null };
  const sections = promptSections(setup.prompt);
  return {
    model: isGatewayModel(setup.model) ? setup.model : DEFAULT_MODEL,
    write: sections.write,
    check: sections.check,
    version: setup.version ?? null,
  };
}

/** One model call for a summary: `ask(request)` gives back the forced tool's arguments, or null, and adds to `usage`. */
function askerOf(config, { metadata, fetchImpl, now, model }, usage) {
  return async (request) => {
    const answer = await askGateway(
      {
        model,
        system: request.system,
        user: request.user,
        tools: [SUMMARY_TOOL],
        toolChoice: SUMMARY_TOOL.name,
        maxTokens: SUMMARY_OUTPUT_TOKENS,
      },
      config,
      { metadata, fetchImpl, now },
    );
    addUsage(usage, answer.usage);
    return answer.toolCalls.find((candidate) => candidate.name === SUMMARY_TOOL.name)?.args ?? null;
  };
}

/**
 * The package's write and check, on this gateway's model. The AI benchmark
 * (`bench/jobs/meetingSummaries.mjs`, kept in another repository) imports this
 * to run the exact path a summary takes, so the name and the arguments stay.
 */
export function draftSummary(markdown, about, config, options, usage, prompts = summaryPrompts(null)) {
  return draftWith(markdown, about, { ask: askerOf(config, { ...options, model: prompts.model }, usage), prompts });
}

/**
 * Summarize one meeting note (`packages/meetings/server/summarize.js`), as this caller.
 *
 * @param {object} store the request's store, actor attached
 * @param {object} session the resolved session
 * @param {{path: string, instruction?: string, force?: boolean}} request
 * @param {{controlPlane: object, env: object, fetchImpl?: Function, now?: () => number, readSetup?: () => Promise<object|null>}} deps
 */
export async function summarizeMeetingNote(store, session, request, deps) {
  const now = deps.now || Date.now;
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return "failed";
  const { scope } = session;
  return summarizeMeeting(request, {
    notes: notesAs({ store, scope, rules: privacy.rules, overrides: privacy.overrides }),
    begin: () => beginSummary(store, session, privacy, deps, now),
    now,
  });
}

/** Whether this summary may reach a model, and the way to one if so. */
async function beginSummary(store, session, privacy, deps, now) {
  // The person's one yes to AI covers transcripts and summaries; without it
  // nothing of the meeting reaches a model (docs/decisions/meetings/transcription-consent.md).
  if (!(await aiConsented(deps.controlPlane, session))) return { refused: "not_allowed" };
  const config = modelConfig(deps.env);
  if (!config) return { refused: "unavailable" };
  const verdict = await deps.controlPlane.startMeetingSummary(session.accessToken, session.workspaceId);
  if (!verdict) return { refused: "unavailable" };
  if (!verdict.allowed) {
    return verdict.reason === "daily_cap" ? { refused: "waiting", paying: verdict.paying === true } : { refused: "unavailable" };
  }

  // The setup note, read only once the model call is going to happen.
  const prompts = summaryPrompts(typeof deps.readSetup === "function" ? await deps.readSetup().catch(() => null) : null);
  const started = now();
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const metadata = gatewayMetadata({ feature: "meetingSummary", workspace: session.workspaceId });
  return {
    prompts,
    names: await workspaceNames(store, session.scope, privacy),
    ask: askerOf(config, { metadata, fetchImpl: deps.fetchImpl, now, model: prompts.model }, usage),
    done: ({ failed }) =>
      deps.controlPlane
        .recordMeetingSummaryUsage(session.accessToken, session.workspaceId, {
          ...usage,
          model: prompts.model,
          failed,
          ms: Math.max(0, now() - started),
        })
        .catch(() => {}),
  };
}

/**
 * The route. Answers `200 {status}` for every outcome a person could cause,
 * so the app reads one field; `400` only for a body no app would send.
 */
export async function handleMeetingSummary(request, store, session, deps) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let body;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return json({ error: "invalid_request" }, 400);
    body = JSON.parse(raw);
  } catch {
    return json({ error: "invalid_request" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "invalid_request" }, 400);
  const { path, instruction, force } = body;
  if (typeof path !== "string" || path === "" || path.length > 1024) return json({ error: "invalid_request" }, 400);
  if (instruction !== undefined && (typeof instruction !== "string" || instruction.length > MAX_INSTRUCTION_CHARS * 4)) {
    return json({ error: "invalid_request" }, 400);
  }
  if (force !== undefined && typeof force !== "boolean") return json({ error: "invalid_request" }, 400);

  const work = summarizeMeetingNote(store, session, { path, instruction, force: force === true }, deps);
  // The summary takes a minute; a person who closes the note mid-way still
  // gets it, written into the note for next time.
  if (typeof store.defer === "function") store.defer(work.catch(() => {}));
  const status = await work.catch(() => "failed");
  return json({ status });
}

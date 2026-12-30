/**
 * A path prior for search: how much a note's place in the workspace counts
 * against it, as a multiplier on its fused score (`meaning/serve.js`
 * `mergeHits`, `tools/search.js` `fuseEverywhere`).
 *
 * Logs and old material are real notes, and a question about them should
 * still find them, but a live note the query is about should rank above a
 * chat log that happens to use the same words. Production, 2026-11-03:
 * "2027 plan objectives owners" put an archived chat log first and the plan's
 * own overview eleventh; "gym weights" showed archived iMessage months and a
 * search-probe note. The multiplier only reorders: a log still shows when
 * nothing else matches, and meeting notes are not logs, so they keep 1.
 */

import { TEX_FOLDER, topLevelRole } from "../../../../packages/shared/src/folderRoles.cjs";
import { ACTIVITY_PATH } from "../../../../packages/shared/src/activity.cjs";
import { DEFAULT_RANKING } from "./ranking.js";

/** The multiplier for a log or archived note: half the score of an ordinary one with the same evidence. */
export const LOG_PRIOR = DEFAULT_RANKING.logPrior;

/** The Inbox's own folders that Context files communications into: the logs of a person's day. */
const INBOX_LOG_FOLDERS = Object.freeze(["sessions", "imessage", "email", "google-chat", "calendar"]);

/** The Inbox's folder of meeting notes: written to be kept where they land, so never weighed as unfiled. */
const INBOX_MEETINGS_FOLDER = "meetings";

/** Tex's folders that hold what Tex wrote down as it ran, not what Tex knows about the person. */
const TEX_LOG_FOLDERS = Object.freeze(["heartbeat", "dreams", "housekeeping", "handbacks", "attention", "transcripts"]);

/**
 * Folders at any depth that hold a running record rather than knowledge: Tex's review logs and retired AI setups.
 * Production, 2026-11-04: a search across workspaces put eleven `tex-reviews/` logs and `setups/retired/` copies
 * above the notes the words were about.
 */
const LOG_FOLDERS_ANYWHERE = Object.freeze(["tex-reviews", "retired"]);

/**
 * A bot's folders of what it wrote as it ran: one note per helper run, saved session or review. Its card (`about.md`),
 * its rules and its mail are not logs. The search audit, 2026-12-29: these outnumber every other note in a workspace
 * that runs bots, and quote the names of the notes they worked on, so a project's name found the runs, not the project.
 */
const BOT_LOG_FOLDERS = Object.freeze(["helpers", "sessions", "reviews"]);

/**
 * Is it a bot's run note: `bots/<owner>/<bot>/<folder>/…`, or the older `bots/<bot>/<folder>/…`, still read
 * (`botFolders.cjs`). A bot may itself be named "Reviews", and `bots/ada/reviews/` then reads like the older layout,
 * so a card, rules or mail directly in that folder is never a log.
 */
function isBotLog(segments) {
  const inLogs = (at) => segments.length > at + 1 && BOT_LOG_FOLDERS.includes(segments[at].toLowerCase());
  return inLogs(3) || (inLogs(2) && !["about.md", "rules.md", "mail"].includes(segments[3].toLowerCase()));
}

/** The search-probe folder: benchmark tool notes whose fingerprint equals a query. */
const SEARCH_PROBE_FOLDER = "search-probes";

/** A path without its `@name/` workspace prefix, which a search across workspaces adds. */
function withoutWorkspace(path) {
  return path.replace(/^@[^/]+\//, "");
}

/**
 * The multiplier for a note at `path`: `LOG_PRIOR` for an archived note or a
 * log, else 1. Takes a workspace-relative path or one with `@name/` in front.
 *
 * @param {string} path
 * @returns {number}
 */
export function notePrior(path, ranking = DEFAULT_RANKING) {
  if (typeof path !== "string") return 1;
  if (isLog(path)) return ranking.logPrior;
  // Anything else in the Inbox is captured and not yet filed: a filed note with the same evidence is the one the
  // person keeps (`inboxPrior`). Meeting notes stay where they land, so they keep 1.
  const segments = withoutWorkspace(path).split("/");
  if (topLevelRole(segments[0]) === "inbox" && segments.length > 1 && segments[1].toLowerCase() !== INBOX_MEETINGS_FOLDER) {
    return ranking.inboxPrior ?? 1;
  }
  return 1;
}

/** Whether the note at `path` is a log or archived: a record kept as things ran. A note captured in the Inbox is not one. */
export function isLog(path) {
  if (typeof path !== "string") return false;
  const segments = withoutWorkspace(path).split("/");
  const [top, second] = segments;
  // The workspace's own activity log names every note it touched, so it holds
  // the words of half the queries anyone types: production, 2026-11-04, "YC
  // application" put it above the application itself.
  if (segments.length === 1 && top === ACTIVITY_PATH) return true;
  if (topLevelRole(top) === "archive") return true;
  if (topLevelRole(top) === "inbox" && INBOX_LOG_FOLDERS.includes(second?.toLowerCase())) return true;
  if (top === TEX_FOLDER && TEX_LOG_FOLDERS.includes(second)) return true;
  if (top === "bots" && isBotLog(segments)) return true;
  return segments.slice(0, -1).some((segment) => LOG_FOLDERS_ANYWHERE.includes(segment.toLowerCase()));
}

/**
 * `hits` with what bots and Tex wrote as they ran, the activity log and archived notes after the rest, each part in its
 * order. A person's own email, messages and calendar (`INBOX_LOG_FOLDERS`) keep their places: the list is cut to a depth
 * after this, and an email with exactly the asked title must still be on it.
 */
export function logsLast(hits) {
  const low = (hit) => isLog(hit.key ?? hit.path) && topLevelRole(withoutWorkspace(hit.key ?? hit.path).split("/")[0]) !== "inbox";
  return hits.some(low) ? [...hits.filter((hit) => !low(hit)), ...hits.filter(low)] : hits;
}

/**
 * Is `path` a search probe: a note in a `search-probes/` folder at any depth,
 * which a benchmark writes with a fingerprint equal to a query. Such a note is
 * never shown as an answer.
 *
 * @param {string} path
 * @returns {boolean}
 */
export function isSearchProbe(path) {
  if (typeof path !== "string") return false;
  return withoutWorkspace(path).split("/").slice(0, -1).includes(SEARCH_PROBE_FOLDER);
}

/**
 * Is `path` archived: a note in the workspace's archive folder. Regular search leaves it out, and searching inside
 * the archive folder (a `prefix` there) is the archive's own search (Dev2, 2026-11-23: "archive is supposed to be out
 * of search results" and "search archive should be separate from regular search").
 *
 * @param {string} path
 * @returns {boolean}
 */
export function isArchived(path) {
  if (typeof path !== "string") return false;
  const segments = withoutWorkspace(path).split("/");
  return segments.length > 1 && topLevelRole(segments[0]) === "archive";
}

/** Whether a search's folder (`prefix`) is inside the archive: then it is the archive's search. */
export function searchesArchive(prefix) {
  if (typeof prefix !== "string" || prefix === "") return false;
  return topLevelRole(withoutWorkspace(prefix).replace(/^\/+/, "").split("/")[0]) === "archive";
}

/** Whether a search in `prefix` leaves the note at `path` out: a search probe always, an archived note unless the search is the archive's. */
export function leftOutOfSearch(path, prefix = "") {
  return isSearchProbe(path) || (isArchived(path) && !searchesArchive(prefix));
}

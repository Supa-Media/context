/**
 * `orient` and `scope_info`: what a connection is told about the context in
 * front of it and the others it can reach.
 *
 * With no `about`, `orient` answers in six parts: what Context is, the
 * Context-wide note, the tool notice, every workspace the person reaches (the
 * connected one first), the recently touched notes, and how to work here. The
 * rest of the manual sits behind `about`: the tools, one action, access, the
 * website guide, and the health of the workspace.
 */

import { botGuideAnswer } from "./botGuide.js";
import { currentReach } from "./access.js";
import { describeStatusList, governingFolderOf, readStatusList } from "../tools/notes/statusList.js";
import { canSee, visibilityOf, effectiveVisibility } from "../privacy/engine.js";
import { formatCapturedLine, ORIENT_SIBLING_INDEX_CHAR_CAP, reducedRecallNotesFor, relativeAge } from "./render.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { loadPrivacyState } from "../privacy/state.js";
import { normalizePath } from "../notes/paths.js";
import { firstParagraphOf, readFrontPage, readIndexText, readSaveProcedure } from "./frontPage.js";
import { GLOBAL_ORIENT_PATH, PINNED_CONTEXT_NAME, readGlobalOrientNote } from "./globalNote.js";
import { WEBSITE_GUIDE, hasWebsiteFolder } from "./websiteGuide.js";
import { PAGE_GUIDE, pageTemplateAnswer } from "../pages.js";
import { scopeInfoText } from "../privacy/scopeInfo.js";
import { inV2Names } from "../tools/v2/speak.js";
import { toolNewsSection } from "../tools/news.js";
import { appOf } from "../tools/liveList.js";
import { splitReducedRecallNotes } from "../search/visible.js";
import { toolError, toolText } from "../tools/results.js";
import { chaosSection } from "../chaos/orient.js";
import { HOW_TO_WORK, inToolNames } from "./howToWork.js";
import { disabledToolNames } from "../plugins/enablement.js";
import { actionManual, actionNames, findAction, toolsManual } from "./manual.js";
import { FETCH_ACTIONS, SEARCH_ACTIONS, findSearchFetchAction, rowManual } from "./searchFetchActions.js";
import { connectedBlock, openOnce, surveyOf, surveyOtherContexts } from "./workspaces.js";
import { orientMailSection, readMailHealth } from "../../../../packages/shared/src/texContract/mailHealth.cjs";
import { phase } from "../mcp/phase.js";
import { invitationsSection, readInvitations } from "./invitations.js";
import { areaAnswer, areaSeatsSection, holderAnswer, policyReader, rosterAnswer, visibleEntries } from "./area.js";
import { POLICIES_ROOTS } from "../organization/policyPaths.js";
import { withOneTreeListing } from "./treeOnce.js";
import { texSeatLine } from "./texSeat.js";
import { orgAboutAnswer, orgGuideForConnection } from "./orgGuide.js";
import { botCheckAnswer, recordCheckInSince, withHandovers, withLine } from "./botCheck.js";
import { commentsOrientSection } from "../tools/commentsList.js";
import { projectsMissingFields } from "../projects/lifecycleOnCreate.js";
import { noInboxWords } from "../workspaceStore/lifecycleAsks.js";
import { obligationsAnswer } from "./obligationsAnswer.js";
import { projectRootsOf } from "../projects/projectIds.js";

export { ORIENT_OTHER_WORKSPACE_WAIT_MS, surveyOtherContexts } from "./workspaces.js";

/** The newest notes of the connected workspace `orient` names. */
const ORIENT_RECENT_SHOWN = 8;

/** What Context is, in three or four lines: the first thing every answer says. */
export const CONTEXT_INTRO =
  "# Context\n\n" +
  "Context is shared Markdown notes that people and AI agents keep together. Each workspace is one folder " +
  "tree of notes, and a person can reach several. Look before you ask: the answer is usually already written " +
  "down. Write back what you learn, so the next session does not rediscover it.";

/** The tool notice when the app's copy of the tools is current. */
export const SIX_TOOLS_LINE =
  "Six tools: orient, search, fetch, write, manage, send. orient about: \"tools\" lists every action and its arguments.";

/** The values `about` takes besides an action name. `website` is also an action name, and the guide wins. */
const ABOUT_WORDS = ["tools", "access", "website", "pages", "health", "roster", "bots", "obligations"];

/** Trim, and read the legacy `tools: true` as `about: "tools"`. Null for the overview. */
function aboutOf({ about, tools } = {}) {
  if (typeof about === "string" && about.trim() !== "") return about.trim();
  return tools === true ? "tools" : null;
}

/** The connected workspace's entry in `store.contexts`, when there is one. */
const currentEntryOf = (store) => (store.contexts || []).find((entry) => entry.current) || null;

/** The connected workspace's front page, as its first paragraph. */
async function frontParagraphOf(store, scope, rules, overrides, indexText = null) {
  const text = await readFrontPage(store, scope, rules, overrides, ORIENT_SIBLING_INDEX_CHAR_CAP, indexText);
  return firstParagraphOf(text);
}

/** The Context-wide note section, or nothing where there is none. */
function globalSection(globalNote) {
  if (!globalNote) return null;
  return (
    `## For every workspace — from ${PINNED_CONTEXT_NAME} (\`${GLOBAL_ORIENT_PATH}\`)\n\n` +
    "Standing rules from Context.LC for every person and agent, in every workspace. " +
    "Follow them here alongside this context's own front page below.\n\n" +
    globalNote
  );
}

/** The recently touched notes of the connected workspace: five notes, then the collapsed capture lines. */
function recentSection(survey) {
  if (!survey.recent.length && !survey.captured.length) return null;
  const now = Date.now();
  const lines = [
    ...survey.recent.slice(0, ORIENT_RECENT_SHOWN).map((note) => `- ${note.key} — ${relativeAge(note.uploaded, now)}`),
    ...survey.captured.map((summary) => formatCapturedLine(summary, now)),
  ];
  return (
    "## Recently updated\n" +
    lines.join("\n") +
    "\n\nThese are where the person's attention has been. Read one before assuming you know what they are working on." +
    // Mail, meetings and saved sessions arrive on their own schedule, not the person's: one line per kind, so they cannot crowd out a note they touched.
    (survey.captured.length
      ? " Mail, meetings and saved sessions arrive automatically and are collapsed to one line per kind above; search, or fetch the folder's path ending in /, shows the individual notes."
      : "")
  );
}

/** The `about: "health"` answer: the tidiness score, and what search cannot find in full. */
async function healthAnswer(store, scope, rules, overrides) {
  const chaos = await chaosSection(store, scope, rules, overrides).catch(() => null);
  const reduced = await reducedRecallNotesFor(store, (path) => canSee(path, scope, rules, overrides));
  const parts = [chaos || "## Chaos score\n\nNo score for this workspace yet."];
  if (reduced.length) {
    // Named, then counted, as the map always did: a shed mailbox sheds by the day.
    const { shown, rest } = splitReducedRecallNotes(reduced);
    const lines = shown.map((path) => `- ${path}`);
    if (rest) lines.push(`- (+${rest} more notes in the same state)`);
    parts.push(
      "## Search coverage\n" +
        "These notes hold more messages than the search index can keep in full, so search will not find a " +
        "term that appeared only in a message it had to drop — the note itself is unaffected and fetch always " +
        "returns it whole. A search miss on one of these is not proof the content is gone:\n" +
        lines.join("\n")
    );
  }
  const gaps = await projectFieldsSection(store, scope, rules, overrides).catch(() => null);
  if (gaps) parts.push(gaps);
  const noInbox = await lifecycleInboxSection(store).catch(() => null);
  if (noInbox) parts.push(noInbox);
  return parts.join("\n\n");
}

/** Projects the caller may see that leave out owner, priority or builder (SUPA-191, `projects/lifecycleOnCreate.js`). */
async function projectFieldsSection(store, scope, rules, overrides) {
  const found = await projectsMissingFields(store, { roots: await projectRootsOf(store), sees: (path) => canSee(path, scope, rules, overrides) });
  if (found.length === 0) return null;
  const SHOWN = 40;
  const lines = found.slice(0, SHOWN).map(({ path, missing }) => `- ${path}: no ${missing.join(", ")}`);
  if (found.length > SHOWN) lines.push(`- (+${found.length - SHOWN} more projects)`);
  return (
    "## Projects missing owner, priority or builder\n" +
    "Every project names an owner, a priority (P0 to P4) and a builder in its front matter. These leave one out:\n" +
    lines.join("\n")
  );
}

/** Open lifecycle steps that wait on a name with no inbox (`workspaceStore/lifecycleAsks.js`), in sheets the caller may open. */
async function lifecycleInboxSection(store) {
  const found = typeof store?.objectBots?.lifecycleUnknown === "function" ? await store.objectBots.lifecycleUnknown() : [];
  if (found.length === 0) return null;
  const SHOWN = 40;
  const lines = found.slice(0, SHOWN).map(({ path, stepName, name }) => `- ${path}, step ${JSON.stringify(stepName)}: ${noInboxWords(name)}`);
  if (found.length > SHOWN) lines.push(`- (+${found.length - SHOWN} more)`);
  return (
    "## Lifecycle steps nobody receives\n" +
    "An open step reaches its owner and approvers through their inboxes: a bot by its card, a person through their executive assistant. These names reach none, so fix the name in the sheet or give the person a card whose delegate: line names their executive assistant:\n" +
    lines.join("\n")
  );
}

/** Every `about` answer, each for the one thing it names. */
async function aboutAnswer(store, scope, rules, overrides, about) {
  // A built-in page template, named in the page skill (`orient about: "template decision"`).
  const template = /^templates?[\s:]+(.+)$/i.exec(about.trim());
  if (template) return pageTemplateAnswer(template[1]);
  // The bot setup guide, and one app's part of it (`botGuide.js`).
  const bots = botGuideAnswer(about);
  if (bots !== null) return store.explicitToolContract ? store.explicitToolContract.botSetup() : toolText(bots);
  if (store.explicitToolContract) {
    const answer = await store.explicitToolContract.manual(about);
    if (answer) return answer;
    if (!ABOUT_WORDS.includes(about)) return store.explicitToolContract.unknown(about);
  }
  if (about === "tools") return toolText(`# Context's tools and actions\n\n${await toolsManual(store, scope)}`);
  if (about === "access") {
    const text = scopeInfoText(scope, rules, currentReach(store));
    if (store.explicitToolContract) return toolText(await store.explicitToolContract.access(text));
    return toolText(typeof store.offeredTools === "function" ? inV2Names(text) : text);
  }
  if (about === "website") {
    const survey = await surveyOf(store, store, scope, rules, overrides);
    const note = hasWebsiteFolder(survey)
      ? ""
      : survey.unreadable
        ? "This workspace's map cannot be read just now, so whether it has a website/ folder is not known yet. The guide to building one:\n\n"
        : "This workspace has no website/ folder yet. The guide to building one:\n\n";
    return toolText(note + (store.explicitToolContract ? store.explicitToolContract.website(WEBSITE_GUIDE) : WEBSITE_GUIDE));
  }
  if (about === "pages") return toolText(store.explicitToolContract ? store.explicitToolContract.pages(PAGE_GUIDE) : PAGE_GUIDE);
  // The org section alone (`orgGuide.js`): what a bot runner reads first on every run, cheaper than the whole overview.
  if (about === "org") return toolText(await orgAboutAnswer(store, { tex: await texSeatLine(store, scope, rules, overrides), scope, entries: () => visibleEntries(store, scope, rules, overrides, POLICIES_ROOTS), sees: (path) => canSee(path, scope, rules, overrides) }));
  if (about === "health") return toolText(await healthAnswer(store, scope, rules, overrides));
  if (about === "roster") return await rosterAnswer(store, scope, rules, overrides);
  // Each bot's obligations opened and fulfilled over 24h and 7d (`obligationsAnswer.js`, SUPA-255).
  if (about === "obligations") return toolText(await obligationsAnswer(store.objectBots));
  const found = findAction(about, scope, store);
  const disabled = await disabledToolNames(store);
  if (found && !disabled.has(about)) return toolText(actionManual(found));
  const routed = findSearchFetchAction(about);
  if (routed) return toolText(rowManual(routed));
  return toolError(
    `orient has no "about" value "${about.length > 40 ? `${about.slice(0, 40)}…` : about}". ` +
      `Use one of: ${ABOUT_WORDS.join(", ")}, or an action name: ${[...actionNames(scope, store, disabled), ...SEARCH_ACTIONS.map((row) => row.name), ...FETCH_ACTIONS.map((row) => row.name)].join(", ")}.`
  );
}

/** The overview: what a connection needs before its first answer. */
async function overview(store, scope, rules, overrides) {
  const open = openOnce(store);
  // When the app's copy is behind, the reconnect steps: read before anything else is awaited.
  const news = store.explicitToolContract ? null : toolNewsSection(store.actor?.toolsListedAt, undefined, appOf(store));
  // Each part timed as `phase:orient_<part>` (`mcp/phase.js`), so the slowest one shows in the entry's timings.
  const timed = (name, run) => phase(store, `orient_${name}`, run);
  // `index.md` read once for the front page and the save procedure, and only where this caller may see it.
  let indexText = null;
  const indexOnce = () => (indexText ??= canSee("index.md", scope, rules, overrides) ? readIndexText(store) : Promise.resolve(null));
  // The whole tree is listed once for this answer, not once per part that reads it (`treeOnce.js`).
  const tree = withOneTreeListing(store);
  const [survey, page, procedure, privateIndex, globalNote, others, mailboxes, areaSeats, invitations, comments, org] = await Promise.all([
    timed("survey", () => surveyOf(tree, store, scope, rules, overrides)),
    timed("front_page", () => frontParagraphOf(store, scope, rules, overrides, indexOnce())),
    timed("save_procedure", () => readSaveProcedure(store, scope, rules, overrides, indexOnce())),
    scope === "private" ? timed("private_index", () => getWithLegacyFallback(store, "index-private.md")) : Promise.resolve(null),
    timed("global_note", () =>
      readGlobalOrientNote({
        contexts: store.contexts,
        openPinned: open.openPinned,
        here: { store, scope, rules, overrides },
      }),
    ),
    // Alongside the connected workspace's own work rather than after it: each
    // other workspace is a control-plane round trip and bucket reads of its own.
    timed("other_contexts", () => surveyOtherContexts(store, open.openContext)),
    // Their own mailboxes, said only when one needs them (`agent/mailHealth.js`); the control plane answers the owner alone.
    scope === "private" && currentEntryOf(store)?.kind !== "shared" ? timed("mail_health", () => readMailHealth(store)) : Promise.resolve([]),
    // Who holds each area and how to reach it, so an agent routes a problem to the area that owns it.
    timed("area_seats", () => areaSeatsSection(tree, scope, rules, overrides)),
    // The workspaces the person was invited to (t116): theirs alone, so only on their own workspace.
    scope === "private" && currentEntryOf(store)?.kind !== "shared" ? timed("invitations", () => readInvitations(store)) : Promise.resolve([]),
    // The comments waiting for this person (or bound bot): the same counts the app's mail page reads (`tools/commentsList.js`).
    timed("comments", () => commentsOrientSection(store)),
    // Its place in the published org chart and the house rules, for a caller the chart seats (`orgGuide.js`).
    timed("org", () =>
      orgGuideForConnection(store, {
        scope,
        // The org section reads the policies alone from these (`orgGuide.js` `policiesOf`), so a narrow listing reads
        // their two folders, never the whole tree (@supa, 2026-12-24: ten thousand keys, 1.3 s, on a seated bot's orient).
        entries: () => visibleEntries(tree, scope, rules, overrides, POLICIES_ROOTS),
        sees: (path) => canSee(path, scope, rules, overrides),
      }).catch(() => ""),
    ),
  ]);

  const parts = [CONTEXT_INTRO];
  // Staff's channel to every agent, ahead of everything the person's own workspaces say.
  const global = globalSection(globalNote);
  if (global) parts.push(global);
  // When the app's copy is behind, the reconnect steps and the manual it needs.
  // Otherwise the one line that says what the tools are and where the rest is.
  // The texting assistant is handed the older, full list every turn and has no
  // `offeredTools` (`mcp/handlers.js` sets it for MCP connections only): no
  // tool line for it, and the rules below in the names it has.
  const v2 = typeof store.offeredTools === "function";
  const say = store.explicitToolContract ? await store.explicitToolContract.words() : (text) => inToolNames(text, { v2 });
  if (store.explicitToolContract) parts.push(store.explicitToolContract.notice);
  else if (v2 && news) parts.push(`${news}\n\n${await toolsManual(store, scope)}`);
  else if (v2) parts.push(SIX_TOOLS_LINE);

  const current = currentEntryOf(store);
  const connected = connectedBlock({ entry: current, page, survey, areaSeats });
  const workspaces = [connected];
  if (others.section) workspaces.push(others.section);
  parts.push(
    "## Workspaces\n\nCalls with no `context` go to the first one. Pass `context: \"@name\"` to work in another.\n\n" +
      workspaces.join("\n\n")
  );

  if (scope === "private" && privateIndex) {
    parts.push(`## Owner's front page — index-private.md\n\n${(await privateIndex.text()).trim()}`);
  }
  const recent = recentSection(survey);
  if (recent) parts.push(recent);

  // The owner's own end-of-session procedure, before the generic rules: their words outrank ours.
  if (procedure && (procedure.text || procedure.destination)) {
    parts.push(
      say("## Before this session ends\n" +
        "This workspace has its own save procedure, written by its owner. Follow it, and use write with action " +
        "save_session to carry it out.\n" +
        (procedure.destination ? `\nSaved sessions go to \`${procedure.destination}/\`.\n` : "")) +
        (procedure.text ? `\n${procedure.text}` : "")
    );
  }
  if (org) parts.push(say(org));
  if (comments) parts.push(say(comments));
  const mail = orientMailSection(mailboxes, Date.now(), { v2 });
  if (mail) parts.push(mail);
  const invited = invitationsSection(invitations);
  if (invited) parts.push(say(invited));
  parts.push(say(`## How to work here\n\n${HOW_TO_WORK}`));
  parts.push(markLine());
  return toolText(parts.join("\n\n---\n\n"));
}

/** The line that ends an overview: the mark a later `orient { since }` answers from. */
export function markLine(now = new Date()) {
  return (
    `orient_mark: ${now.toISOString()}\n` +
    "Orienting again in this session? Pass since: that mark, and orient answers with only what changed."
  );
}

/**
 * `orient { since }`: what changed in the connected workspace since an earlier
 * orient's mark, and nothing it already said (the owner, 2026-10-28: "compact,
 * incremental orient responses"). The workspace map, the other workspaces,
 * the front page and the rules are not read again: each of those is a bucket
 * or control-plane round trip, and the caller already holds them.
 */
async function sinceAnswer(store, scope, rules, overrides, since) {
  const at = typeof since === "string" ? new Date(since) : null;
  if (!at || Number.isNaN(at.getTime())) {
    return toolError("invalid: since must be the orient_mark an earlier orient answer ended with");
  }
  const now = new Date();
  const news = store.explicitToolContract ? null : toolNewsSection(store.actor?.toolsListedAt, undefined, appOf(store));
  const survey = await surveyOf(store, store, scope, rules, overrides);
  const after = (date) => date instanceof Date && date > at;
  const changed = {
    recent: survey.recent.filter((note) => after(note.uploaded)),
    captured: survey.captured.filter((summary) => after(summary.newest?.uploaded)),
  };
  const parts = [`# Context: what changed since ${at.toISOString()}`];
  const v2 = typeof store.offeredTools === "function";
  if (v2 && news) parts.push(`${news}\n\n${await toolsManual(store, scope)}`);
  const recent = recentSection(changed);
  parts.push(recent ?? "Nothing in this workspace changed since then.");
  parts.push(
    "Everything else (the workspaces, the front page, the rules) is as your earlier orient said; call orient " +
      "with no since for all of it again.\n\n" +
      markLine(now)
  );
  return toolText(parts.join("\n\n"));
}

/**
 * `orient`: the overview, or one part of the manual named by `about`, or what
 * changed `since` an earlier overview.
 *
 * @param {object} options `about` (a string, see `aboutAnswer`), `since`, and the legacy `tools` flag
 */
export async function toolOrient(store, scope, rules, overrides, options = {}) {
  // One area, or every area one person or bot holds (the owner, 2026-11-25). Also
  // as `about: "area <path>"` and `about: "for @who"`, for an app that drops arguments it
  // was not told about when it connected.
  if (typeof options.area === "string" && options.area.trim() !== "") return await areaAnswer(store, scope, rules, overrides, options.area, { all: options.all === true || options.all === "true" });
  // A bot's cheap check-in: one line, or what is new and where (`botCheck.js`), never the full holder answer.
  // `check` as the word "true" too: some apps send a flag as text.
  const checking = options.check === true || options.check === "true";
  if (checking && typeof options.for === "string" && options.for.trim() !== "") {
    const say = await contractWords(store);
    const full = async (since = null) => said(await holderAnswer(store, scope, rules, overrides, options.for, { since }), say);
    // The policy folders alone, to name a rule changed since; never the whole tree on a check-in. Not for a bot runner's
    // bot: it reads `about: "org"` first on every run, which names them, so its check-ins stay as cheap as they were.
    const runner = store.actor?.clientId?.startsWith("context_bot_runner_") === true;
    const policies = runner ? null : policyReader(store, scope, rules, overrides);
    return await botCheckAnswer(store, options.for, full, Date.now(), undefined, { wait: options.wait, cursor: options.cursor, work: options.work, workPage: options.workPage, workSnapshot: options.workSnapshot, block: options.block, onAsks: options.onAsks, say, policies });
  }
  if (typeof options.for === "string" && options.for.trim() !== "") {
    // A bot orienting for itself has checked in, even where its app dropped `check` (one connected before the
    // argument existed keeps its old list of arguments; Dev, 2026-11-27: Muse ran its 5-minute job and still read
    // "Not checking yet").
    return await holderAfterCheck(store, scope, rules, overrides, options.for);
  }
  const about = aboutOf(options);
  const asked = about === null ? null : /^(area|for)\s+(.+)$/i.exec(about);
  if (asked && asked[1].toLowerCase() === "area") return await areaAnswer(store, scope, rules, overrides, asked[2].trim());
  if (asked) {
    return await holderAfterCheck(store, scope, rules, overrides, asked[2].trim());
  }
  if (about === null && options.since !== undefined) return await sinceAnswer(store, scope, rules, overrides, options.since);
  if (about === null) return await overview(store, scope, rules, overrides);
  return await aboutAnswer(store, scope, rules, overrides, about);
}

export async function toolScopeInfo(store, scope, rules, overrides, pathArg, listWorkspaces = false) {
  let text = scopeInfoText(scope, rules, currentReach(store));
  if (store.explicitToolContract) text = await store.explicitToolContract.access(text);
  if (listWorkspaces) {
    // Data rather than prose, for a CLI choosing a workspace by name. It is the
    // same covered set `orient` already describes to this connection, so it
    // widens nothing: a read-only grant is told its own reach too.
    const workspaces = (store.contexts || []).map((entry) => ({
      slug: entry.name.slice(1),
      role: entry.role,
      kind: entry.kind,
      current: entry.current,
    }));
    text += `\n\n## Workspaces\n\n\`\`\`json\n${JSON.stringify(workspaces)}\n\`\`\``;
  }
  if (pathArg !== undefined) {
    const path = normalizePath(pathArg);
    if (!path) return toolError("invalid path");
    // The statuses a note here may carry, in their groups: read through this connection's own clearance.
    const folder = path.endsWith(".md") ? governingFolderOf(path) : path.replace(/\/+$/, "");
    const { list, from } = await readStatusList(store, scope, rules, overrides, folder);
    text +=
      `\n\n## Statuses here\n${describeStatusList(list)}\n` +
      (from === null ? "source: the defaults (no folder above declares a list)" : `source: ${from}/ front note`) +
      "\nA note's `status:` should be one of these words; `where: status is done` in a list matches the whole Done group.";
    const folderDefault = visibilityOf(path, rules);
    if (scope === "private") {
      const exists = Boolean(await getWithLegacyFallback(store, path));
      const effective = effectiveVisibility(path, rules, overrides);
      text +=
        `\n\n## Path inspection\npath: ${path}\nfolder default: ${folderDefault}\n` +
        `effective visibility: ${effective}\nexists: ${exists ? "yes" : "no"}\n` +
        (effective !== folderDefault
          ? `source: exact ${effective} note override`
          : "source: folder default");
    } else {
      // Deliberately do not inspect the object or exact ACL here. Returning a
      // different answer for a guessed private-note path would be an oracle.
      // The folder default is echoed only when it is one of the two tiers. A
      // group rule's NAME is not this connection's to learn: names live in one
      // global namespace with usernames, so `@kola` on a folder this caller
      // cannot read would disclose that a named individual has access to it —
      // an oracle of exactly the kind the branch above refuses to be. "not
      // team" is the whole of what a team caller needs and all it gets.
      const disclosed = folderDefault === "team" ? "team" : "not team";
      text +=
        `\n\n## Destination inspection\npath: ${path}\nfolder default: ${disclosed}\n` +
        `team-writable: ${folderDefault === "team" ? "yes" : "no"}\n` +
        "Existing exact-note visibility is intentionally undisclosed.";
    }
  }
  return toolText(text);
}

/** Context's own words in the names of the endpoint that names each operation (ChatGPT), or undefined for the others. */
const contractWords = async (store) => (store.explicitToolContract ? await store.explicitToolContract.words() : undefined);

/** A holder answer in those names. */
const said = (result, say) =>
  say === undefined || !Array.isArray(result?.content) ? result : { ...result, content: result.content.map((part) => (part?.type === "text" ? { ...part, text: say(part.text) } : part)) };

/** The full holder answer for a bot that orients without `check`, its check-in's notices marked told once it shows them. */
async function holderAfterCheck(store, scope, rules, overrides, bot) {
  const { previousAt, handovers, refused = null, told } = await recordCheckInSince(store, bot);
  const answer = said(await holderAnswer(store, scope, rules, overrides, bot, { since: previousAt }), await contractWords(store));
  const result = withLine(withHandovers(answer, handovers), refused);
  if (result?.isError !== true) await told();
  return result;
}

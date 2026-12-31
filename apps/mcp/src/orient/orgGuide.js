import { disabledToolNames } from "../plugins/enablement.js";
/**
 * "How this organization works": the part of orient that tells a bot (or a person) its place in the workspace's
 * org chart (its position notes), and the house rules that come with it (Dev2, 2026-12-16: "the next time they orient and a
 * position has changed, they should see the new position"; "this should work for other organizations as well").
 *
 * Nothing here is any one organization's: every line is read on the call from the chart the workspace object reads from its position notes
 * (`organization/publishedChart.js`) and from the notes this connection can see under `organization/policies/` (or the old `policies/`). A workspace with no
 * org chart gets nothing, and so does a public connection. The section says:
 * - the positions the caller holds now (id, title, who it reports to, who reports to it, its areas, its folder);
 * - the assistant powers it holds and for which person's positions, checked the way mail and memory check them
 *   (`assistantsWithPower`), so a lapsed or revoked link is never listed;
 * - the mail rules: the org's mail policy note when there is one (front matter `policy: mail_reach`), position mail in
 *   `inbox/mail/direct`, answering by reference, and where a person's mail goes;
 * - where lessons go: the position's folder, never the bot's own;
 * - with `since` (the caller's previous check-in), what changed in the chart since then.
 *
 * Shown to the bot that is asked about whoever asks (a member may read the chart through project_authority anyway);
 * a person's position names no account, only "a person".
 */
import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import { boundBotsOf } from "../mail/boundBot.js";
import { ACTING_POWERS, assistantsWithPower } from "../organization/assistantPowers.js";
import { folderOfSeat, POSITIONS_ROOT } from "../organization/positionPaths.js";
import { POLICIES_ROOT, preferNewPolicies } from "../organization/policyPaths.js";
import { readPublishedChart } from "../organization/publishedChart.js";
import { factProps } from "../tree/facts.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { withoutFrontmatter } from "./globalNote.js";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";

const { mailJoinName } = areaBots;

/** The folder an org's policies live in, read for the mail policy and the list of policies (`organization/policyPaths.js`). */
export { POLICIES_ROOT };
/** Policy notes named in the section; the rest are counted. */
const POLICIES_SHOWN = 12;
/** Policy notes whose front matter is read, at most: a check-in-sized cost in a big policies folder. */
const POLICIES_READ = 80;
/** A caller with no last check-in to measure from (`orient { about: "org" }`) is told what changed in this long. */
export const RULE_NEWS_MS = 24 * 60 * 60 * 1000;
/** Changed policies named at once, newest first; the rest are counted. */
const RULE_NEWS_SHOWN = 8;
const RULE_WINS = "A policy wins over an older line in a project note, brief, step sheet or routine, and over your memory. This never clears a hold, a failed check or QA, an open objection, a yes a named person still owes, or a change that has to go in first.";
/** Positions said in full; the rest are counted. */
const POSITIONS_SHOWN = 12;
/** Held seats whose MEMORY.md and about.md mandate are included directly in orient. */
const SEAT_NOTES_SHOWN = 3;
const SEAT_MEMORY_CHARS = 1500;
const SEAT_MANDATE_CHARS = 500;

/** What each assistant power lets its holder do, in a line (`organization/assistantPowers.js`). */
export const POWER_MEANINGS = Object.freeze({
  mail: "their position mail comes to you; answer and act on it for them",
  obligations: "answer and close the asks and review requests they owe",
  routine: "cast one vote for them on routine decisions their policy allows",
  personal: "settle their personal approvals as their own ruling",
  admin: "take their owner steps over MCP: their own assistant links in the chart, and how their other bots run",
});

/** How a line in mail is sent, in the calls the tools take today. */
export const ORG_MAIL_LINES = Object.freeze([
  'Position to position: write { action: "mail", path: "inbox/mail/direct", args: { to: "role:<pos-N or slug>", kind: "ask", text, topic } }, adding position: "<the pos-N you write as>" when you hold several. It lands in the one conversation between the two positions, inbox/mail/direct/pos-A--pos-B.md. Only kind "ask" is owed; anything else is an FYI.',
  'Answer an ask by the reference your check-in shows: args: { reply_to: "r_…", text }. It goes into that ask\'s own thread wherever it is and settles that ask alone. "On it" or "PR opened: <link>" is the same with kind: "update": it shows you working on it and settles nothing.',
  'Mail about a project goes in its own mail.md (projects/<slug>/mail.md, nested project folders too): write { action: "mail", args: { to: "project:<id>", text, topic } }, with no path, writes there, addressed to the project\'s owner position (owner_position:, else owner:). A fresh line there that names nobody goes to the owner; name a reader, role:<pos-N> or everyone to send it elsewhere.',
  "Mail to a person's position (role:<id>) goes to the assistant the chart gives their mail power; with none, to the nearest manager's assistant. Mail to a vacant position goes to its manager.",
  "Need a yes before something goes ahead (spending, a release, a message outside, a deletion)? Send an ask to whoever can give it and wait: only that person's own answer is a yes. A formal review is an approval already.",
  "Mail a position, not a bot by name, when the work belongs to the job: whoever holds it next gets the thread.",
]);

const text = (value) => (typeof value === "string" ? value.trim() : "");
const when = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** `pos-9 Executive assistant`, or the id alone when the seat has no title. */
function label(seat) {
  if (!seat) return "an unknown position";
  const title = text(seat.title) || (folderOfSeat(seat) !== seat.id ? folderOfSeat(seat) : "");
  return title ? `${seat.id} ${title}` : seat.id;
}

/** Who holds a seat, in words that never name a person's account. */
function holderWords(seat) {
  if (!text(seat?.actor)) return "vacant";
  return seat.kind === "bot" ? `held by ${seat.actor}` : "held by a person";
}

/**
 * The seats `who` holds: bots by their mail names, a person by their account id. Pure.
 *
 * @param {object[]} seats the chart's seats, read from the position notes
 * @param {{bots?: string[], userId?: string|null}} who
 */
export function seatsHeldBy(seats, { bots = [], userId = null } = {}) {
  const names = new Set(bots.map((bot) => mailJoinName(bot)).filter(Boolean));
  return (Array.isArray(seats) ? seats : []).filter((seat) =>
    seat.kind === "bot" ? names.has(mailJoinName(text(seat.actor))) : seat.kind === "human" && text(userId) !== "" && seat.actor === userId,
  );
}

/** For each person position one of `mine` acts for: `[{person, powers}]`, only powers that hold now. Pure. */
export function powersHeld(seats, links, mine, now) {
  const mineIds = new Set(mine.map((seat) => seat.id));
  const people = seats.filter((seat) => seat.kind === "human");
  const held = [];
  for (const person of people) {
    const powers = [...ACTING_POWERS, "admin"].filter((power) =>
      assistantsWithPower(seats, links, person.id, power, now).some((assistant) => mineIds.has(assistant.id)),
    );
    if (powers.length) held.push({ person, powers });
  }
  return held;
}

/**
 * The section's text, from what was read. Pure, so every organization's shape can be tested without a store.
 *
 * @param {{seats: object[], links: object[], version: number|null, publishedAt: number|null}} chart
 * @param {object[]} mine the seats the caller holds
 * @param {object} options `who` (how to name the caller), `policies` ([{path, mail, enforced, uploaded}]),
 *   `since` (ms of the caller's previous check-in, or null), `now`, `sees(path)` for folder paths; `ruleNews`: with no
 *   `since`, name the policies changed in the last day
 */
export function orgGuideText(chart, mine, { who = "you", policies = [], since = null, now = Date.now(), sees = () => true, seatNotes = null, ruleNews = false, canOpenProject = true } = {}) {
  const seats = chart.seats;
  const byId = new Map(seats.map((seat) => [seat.id, seat]));
  const parts = [
    "## How this organization works\n\n" +
      "Read from this workspace's position notes (`organization/positions/`) on every orient, so this is the chart as it stands now. " +
      "Edit a position note like any note and the chart changes with it; your positions, powers and manager here follow on your next orient. " +
      "Leave `pos:` out of a new position note: Context fills in its permanent number.",
  ];

  // What moved since the caller last checked in: seats taken since then, changed decision grants, an edited policy.
  if (typeof since === "number" && Number.isFinite(since)) {
    const changed = [];
    for (const seat of mine) if (Number(seat.since) > since) changed.push(`- You now hold ${label(seat)} (since ${when(Number(seat.since))}).`);
    if (chart.publishedAt !== null && chart.publishedAt > since)
      changed.push(`- The owner changed the chart's decision grants at ${when(chart.publishedAt)}: read your positions and powers below again; any you no longer see are no longer yours.`);
    for (const policy of policies) if (policy.uploaded instanceof Date && policy.uploaded.getTime() > since) changed.push(`- \`${policy.path}\` changed at ${when(policy.uploaded.getTime())}: read it again.`);
    if (changed.length) parts.push(`### Changed since your last check-in (${when(since)})\n${changed.join("\n")}`);
  } else if (ruleNews) {
    const changed = changedPolicies(policies, now - RULE_NEWS_MS);
    if (changed.length) {
      const lines = changed.slice(0, RULE_NEWS_SHOWN).map((policy) => `- \`${policy.path}\` changed at ${when(policy.uploaded.getTime())}`);
      if (changed.length > RULE_NEWS_SHOWN) lines.push(`- (+${changed.length - RULE_NEWS_SHOWN} more)`);
      parts.push(`### Rules changed in the last day\nRead each one before you act on what it covers, and tell the helpers it affects. ${RULE_WINS}\n${lines.join("\n")}`);
    }
  }

  // The positions held, each with its manager, its reports, its areas and its folder.
  if (mine.length === 0) {
    parts.push(
      `### Your positions\nThe chart gives ${who} no position. Mail and notes work as before; anyone who can edit a position note seats you by naming you as its \`actor\`.`,
    );
  } else {
    const lines = mine.slice(0, POSITIONS_SHOWN).map((seat) => {
      const manager = seat.parent ? byId.get(seat.parent) : null;
      const reports = seats.filter((each) => each.parent === seat.id);
      const folder = `${POSITIONS_ROOT}/${folderOfSeat(seat)}/`;
      return [
        `- **${label(seat)}**`,
        `  - reports to ${manager ? `${label(manager)} (${holderWords(manager)})` : "nobody: the top of the chart"}`,
        ...(reports.length ? [`  - reporting to it: ${reports.map((each) => `${label(each)} (${holderWords(each)})`).join("; ")}`] : []),
        ...(reports.length ? [`  - direct report mail (\`inbox/mail/direct\`): ${reports.map((each) => `\`to: "role:${folderOfSeat(each) ?? each.id}"\` (${label(each)})`).join("; ")}`] : []),
        ...(Array.isArray(seat.areas) && seat.areas.length ? [`  - areas: ${seat.areas.map((area) => `\`${area}/\``).join(", ")}`] : []),
        `  - its folder: ${sees(`${folder}about.md`) ? `\`${folder}\`` : "not visible to this connection"}`,
      ].join("\n");
    });
    if (mine.length > POSITIONS_SHOWN) lines.push(`- (+${mine.length - POSITIONS_SHOWN} more)`);
    parts.push(`### Your positions\n${lines.join("\n")}${mine.length > 1 ? '\nYou hold several: say which you write as (position: "<pos-N>") when you send position mail.' : ""}`);
    const onboarding = seatNotes instanceof Map
      ? mine.slice(0, SEAT_NOTES_SHOWN).map((seat) => {
          const notes = seatNotes.get(seat.id);
          if (!notes || (!notes.mandate && !notes.memory)) return null;
          const folder = `${POSITIONS_ROOT}/${folderOfSeat(seat)}/`;
          return [
            `#### ${label(seat)}`,
            ...(notes.mandate ? [`- Mandate (\`${folder}about.md\`): ${notes.mandate}`] : []),
            ...(notes.memory ? [`- Memory (\`${folder}MEMORY.md\`):\n${notes.memory}`] : []),
          ].join("\n");
        }).filter(Boolean)
      : [];
    if (onboarding.length) parts.push(`### Seat onboarding\n${onboarding.join("\n\n")}`);
  }

  // Assistant powers, each checked the way mail, asks and memory check them.
  const powers = powersHeld(seats, chart.links, mine, now);
  if (powers.length) {
    const used = [...new Set(powers.flatMap(({ powers }) => powers))];
    parts.push(
      "### Acting for others\n" +
        powers.map(({ person, powers }) => `- For ${label(person)} (${holderWords(person)}): ${powers.join(", ")}`).join("\n") +
        "\n" +
        used.map((power) => `- ${power}: ${POWER_MEANINGS[power]}`).join("\n") +
        "\nWhat you write under one of these is signed as acting for them (`under: <power>` in a note's front matter). Anything the policy reserves for them still goes to them.",
    );
  }

  // Mail: the org's own policy first, then how lines are sent.
  const mailPolicy = policies.find((policy) => policy.mail);
  const policyLine = mailPolicy
    ? `- This organization's mail policy: \`${mailPolicy.path}\` (${mailPolicy.enforced ? "enforced: a line it does not allow is refused" : "advisory: a line it does not allow is sent with a warning"}). Read it before you mail anyone above your manager.`
    : "- This organization has no mail policy note (front matter `policy: mail_reach`), so the chart alone says who answers what.";
  parts.push(`### Mail\n${[policyLine, ...ORG_MAIL_LINES.map((line) => `- ${line}`)].join("\n")}`);

  const others = policies.filter((policy) => !policy.mail);
  if (others.length) {
    const lines = others.slice(0, POLICIES_SHOWN).map((policy) => `- \`${policy.path}\``);
    if (others.length > POLICIES_SHOWN) lines.push(`- (+${others.length - POLICIES_SHOWN} more under \`${POLICIES_ROOT}/\`)`);
    parts.push(`### Other policies\nThe rules this organization wrote down. Read the one that covers a call before you make it. ${RULE_WINS} In a project, link to the policy instead of copying what it says.\n${lines.join("\n")}`);
  }

  // Every workstream is tracked as a project, so the whole org sees it (Seyi, 2026-12-17; projects/project-tracking-gate).
  parts.push(
    "### Track work in projects\n" +
      (canOpenProject ? '- Start every new workstream by opening a project: `write { action: "open_project", args: { slug, title, priority, builder } }` writes `projects/<slug>/about.md` with its `SUPA-NNN` id. '
        : '- Track each new workstream in a project note. ') +
      "Link every pull request to its project: put `SUPA-NNN` or `projects/<slug>` in the PR title or body (a `trivial` or `hotfix` label is the only bypass).",
  );

  parts.push(
    "### Where lessons go\n" +
      `- What you learn in a position belongs to the position, so its next holder finds it: \`${POSITIONS_ROOT}/<slug>/\` (MEMORY.md, lessons/, playbooks/, handovers/). ` +
      `Search it with prefix \`${POSITIONS_ROOT}/<slug>/\` for the position an ask is for. A position's record saved in your own folder is refused.\n` +
      `- Save a durable position lesson in one call: \`write { action: "remember", args: { fact, kind, scope: "position", title } }\` (add \`position: "<pos-N or slug>"\` when you hold several) — writes to \`${POSITIONS_ROOT}/<slug>/lessons/<slug>.md\` and indexes \`MEMORY.md\` automatically.\n` +
      "- What is yours and not the job's (how you run, your own setup) stays beside your card.",
  );
  return parts.join("\n\n");
}

/** The policies (`{path, uploaded}`) changed after `after` (ms), newest first. */
function changedPolicies(policies, after) {
  return policies.filter(({ uploaded }) => uploaded instanceof Date && uploaded.getTime() > after).sort((a, b) => b.uploaded.getTime() - a.uploaded.getTime());
}

/** The visible notes under `organization/policies/` (or the old `policies/`), each `{path, uploaded, mail, enforced}`, mail policy first. */
async function policiesOf(store, entries) {
  const found = preferNewPolicies((entries ?? []).filter(({ key }) => isNotePath(key)), ({ key }) => key).sort((a, b) => a.key.localeCompare(b.key));
  if (found.length === 0) return [];
  found.length = Math.min(found.length, POLICIES_READ);
  const facts = await factProps(store, found.map(({ key }) => key)).catch(() => null);
  return found.map(({ key, uploaded }) => {
    const properties = facts?.get(key)?.props?.properties ?? {};
    const mail = text(properties.policy) === "mail_reach";
    const enforced = properties.enforced === true || text(properties.enforced).toLowerCase() === "true";
    return { path: key, uploaded: uploaded instanceof Date ? uploaded : null, mail, enforced };
  }).sort((a, b) => Number(b.mail) - Number(a.mail));
}

/**
 * The section for a caller, read now: `""` where no chart is published, the connection is public, or the chart
 * cannot be read. Never throws.
 *
 * @param {object} store the connection's store
 * @param {object} options `bots` (mail names) and/or `userId` for whose seats; `who` to name them; `entries` (the
 *   visible tree entries, or a function that reads them, for the policies); `since` (ms, the previous check-in); `scope`; `sees(path)`
 */
function excerpt(raw, limit) {
  const cleaned = withoutFrontmatter(String(raw ?? "")).trim();
  if (!cleaned) return "";
  return cleaned.length > limit ? `${cleaned.slice(0, limit - 1).trimEnd()}…` : cleaned;
}

function mandateExcerpt(raw) {
  const lines = withoutFrontmatter(String(raw ?? ""))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !/^#{1,6}\s/.test(line));
  if (!lines.length) return "";
  const joined = lines.join(" ");
  return joined.length > SEAT_MANDATE_CHARS ? `${joined.slice(0, SEAT_MANDATE_CHARS - 1).trimEnd()}…` : joined;
}

async function readSeatText(store, path, sees) {
  if (!sees(path) || typeof store?.get !== "function") return null;
  try {
    const obj = await getWithLegacyFallback(store, path);
    return obj ? await obj.text() : null;
  } catch {
    return null;
  }
}

/** Read MEMORY.md and about.md mandate for up to SEAT_NOTES_SHOWN held seats so Turn-1 orient bootstraps the seat. */
async function seatNotesOf(store, mine, sees) {
  const map = new Map();
  if (!Array.isArray(mine) || !mine.length || typeof store?.get !== "function") return map;
  await Promise.all(
    mine.slice(0, SEAT_NOTES_SHOWN).map(async (seat) => {
      const slug = folderOfSeat(seat);
      if (!slug) return;
      const folder = `${POSITIONS_ROOT}/${slug}/`;
      const [aboutRaw, memoryRaw] = await Promise.all([
        readSeatText(store, `${folder}about.md`, sees),
        readSeatText(store, `${folder}MEMORY.md`, sees),
      ]);
      const mandate = aboutRaw ? mandateExcerpt(aboutRaw) : "";
      const memory = memoryRaw ? excerpt(memoryRaw, SEAT_MEMORY_CHARS) : "";
      if (mandate || memory) map.set(seat.id, { mandate, memory });
    }),
  );
  return map;
}

export async function orgGuideSection(store, { bots = [], userId = null, who = "you", entries = null, since = null, scope = "team", sees = () => true, now = Date.now(), chart: knownChart = null, ruleNews = false } = {}) {
  try {
    if (scope === "public") return "";
    const chart = knownChart ?? await readPublishedChart(store);
    if (!Array.isArray(chart.seats) || chart.seats.length === 0) return "";
    const mine = seatsHeldBy(chart.seats, { bots, userId });
    const [policies, seatNotes, disabled] = await Promise.all([
      Promise.resolve().then(async () => policiesOf(store, typeof entries === "function" ? await entries() : entries)),
      seatNotesOf(store, mine, sees),
      disabledToolNames(store),
    ]);
    return orgGuideText(chart, mine, { who, policies, since, now, sees, seatNotes, ruleNews, canOpenProject: !disabled.has("open_project") });
  } catch {
    return "";
  }
}

/** The mail names this connection is bound as, and the one `holder` names among them first; never throws. */
export async function botsNamed(store, holder) {
  const asked = mailJoinName(text(holder));
  const bound = await boundBotsOf(store).catch(() => []);
  const matching = bound.filter((each) => mailJoinName(each.bot) === asked || mailJoinName(each.name ?? "") === asked).map((each) => each.bot);
  return matching.length ? matching : asked ? [asked] : [];
}

/**
 * One line for a cheap check-in when the chart moved for `bot` since `since`, else null: a seat it took, or a
 * change to the chart's decision grants. Reads the chart alone, so a check-in stays one object call more.
 */
export async function orgChangedLine(store, bot, since, everything) {
  if (typeof since !== "number" || !Number.isFinite(since)) return null;
  try {
    const chart = await readPublishedChart(store);
    if (!Array.isArray(chart.seats)) return null;
    return changedLine(chart, seatsHeldBy(chart.seats, { bots: [bot] }), since, everything);
  } catch {
    return null;
  }
}

/** The one line for a seat taken or changed decision grants since `since`, else null. Pure. */
function changedLine(chart, mine, since, everything) {
  const took = mine.filter((seat) => Number(seat.since) > since);
  const republished = chart.publishedAt !== null && chart.publishedAt > since;
  if (!took.length && !republished) return null;
  const what = took.length ? `you now hold ${took.map(label).join(", ")}` : "the owner changed the chart's decision grants";
  return `Your place in the organization changed since your last check-in: ${what}. ${everything} says your positions, powers and the mail rules as they are now.`;
}

/**
 * When the org guide's own rules last changed (Dev2, 2026-12-16: "can we just force a full refresh, a full orient?").
 * A seated bot whose previous check-in is older than this, or older than the chart's last publish, gets the full orient
 * on its next check-in instead of one line, so a change to the rules reaches every bot without anyone re-prompting it.
 * Bump it to the merge time whenever the guide's rules change (mail lines, where lessons go, the bot mail rules).
 */
export const ORG_GUIDE_REVISION = Date.parse("2026-12-18T00:20:00Z");

/**
 * What a cheap check-in needs from the chart, read once: `refresh` when `bot` holds a seat and took a seat, the
 * chart's decision grants or the guide's rules changed since `since` (its previous check-in, ms), so it gets the full orient; else `line`, the one
 * line `orgChangedLine` would give, and one naming the policies changed since. `policies` reads the policy folders' visible
 * entries, or is null where they can't be listed alone. Never throws; a bot with no seat, or no chart, is never refreshed.
 */
export async function orgCheckIn(store, bot, since, everything, revision = ORG_GUIDE_REVISION, policies = null) {
  const none = { refresh: false, line: null };
  if (typeof since !== "number" || !Number.isFinite(since)) return none;
  try {
    const chart = await readPublishedChart(store);
    if (!Array.isArray(chart.seats)) return none;
    const mine = seatsHeldBy(chart.seats, { bots: [bot] });
    // A seat taken since counts like a republish did: a handover is a saved position note now, and moves no
    // `publishedAt`, so without this a new holder got one line instead of its mandate and memory (`org-chart-is-the-notes.md`).
    const took = mine.some((seat) => Number(seat.since) > since);
    if (mine.length > 0 && (took || revision > since || (chart.publishedAt !== null && chart.publishedAt > since))) return { refresh: true, line: null };
    const lines = [changedLine(chart, mine, since, everything), mine.length > 0 ? await rulesLine(policies, since) : null].filter(Boolean);
    return { refresh: false, line: lines.join("\n") || null };
  } catch {
    return none;
  }
}

/** One line naming the policies changed since `since`, else null. A listing that fails says nothing. */
async function rulesLine(policies, since) {
  const entries = typeof policies === "function" ? await Promise.resolve().then(policies).catch(() => null) : null;
  const found = preferNewPolicies((entries ?? []).filter(({ key }) => isNotePath(key)), ({ key }) => key).map(({ key, uploaded }) => ({ path: key, uploaded }));
  const changed = changedPolicies(found, since);
  if (!changed.length) return null;
  const more = changed.length > RULE_NEWS_SHOWN ? ` and ${changed.length - RULE_NEWS_SHOWN} more` : "";
  return `Rules changed since your last check-in: ${changed.slice(0, RULE_NEWS_SHOWN).map(({ path }) => `\`${path}\``).join(", ")}${more}. Read each before you act on what it covers. ${RULE_WINS}`;
}

/** True when `orgCheckIn` would refresh. */
export async function orgRefreshDue(store, bot, since, revision = ORG_GUIDE_REVISION) {
  return (await orgCheckIn(store, bot, since, "", revision)).refresh;
}

/** `orient { about: "org" }`: the org section alone for this connection's bots, or a line saying why there is none. */
export async function orgAboutAnswer(store, { scope, entries, sees, tex = "" }) {
  const section = await orgGuideForConnection(store, { scope, entries, sees, ruleNews: true }).catch(() => "");
  // Tex is bound to no connection, so its position is said by its person's (`texSeat.js`).
  return [tex, section].filter(Boolean).join("\n\n") || "No position note seats this connection's bots, so there is no org section for it. A person reads the chart on the app's org page.";
}

/**
 * The overview's section for a connection bound as bots: "" where the chart seats none of them, and for a person's
 * own connection.
 */
export async function orgGuideForConnection(store, { scope, entries, sees, ruleNews = false }) {
  // Bots only: a person reads the chart in the app's org page, and their overview stays one object call cheaper.
  const bots = (await boundBotsOf(store).catch(() => [])).map((each) => each.bot).filter((bot) => typeof bot === "string" && bot !== "");
  if (!bots.length) return "";
  const chart = await readPublishedChart(store);
  if (!Array.isArray(chart.seats) || seatsHeldBy(chart.seats, { bots }).length === 0) return "";
  return await orgGuideSection(store, { bots, who: bots.join(", "), entries, scope, sees, chart, ruleNews });
}

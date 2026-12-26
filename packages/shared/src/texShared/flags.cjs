/**
 * Every feature flag: one id per feature that is built and on production behind
 * a rollback switch (decided by the owner, 2026-11-08; updated 2026-12-17:
 * new behavior ships ON for everyone by default behind a rollback flag and is
 * cleaned up within 7 days; design in `docs/decisions/app-and-console/feature-flags.md`).
 *
 * Who has a flag is not here. Staff can override any flag in the console's
 * Features tab (`apps/convex/functions/featureFlags.ts`): `off` (instant
 * rollback), a list of people, or `everyone`. This repository is public, and
 * who is testing what is theirs.
 *
 * ## Every flag expires in 7 days
 *
 * The owner, 2026-12-17: new flags ship `defaultOn: true` (on for everyone by
 * default, with the console's `off` row as the instant rollback switch) and must
 * be cleaned up within `MAX_FLAG_DAYS` (7 days): either launch it (delete the
 * flag and keep the code) or remove the feature (delete both), unless the owner
 * explicitly asked for a `longLived: true` flag. Once `expires` has passed,
 * `flagProblems` names the flag and CI fails (`apps/convex/__tests__/featureFlags.test.ts`).
 *
 * ## Default on / staff in code
 *
 * `defaultOn: true` turns a flag on for everyone with no console row; setting
 * the console row to `off` or `people` still wins as the rollback switch.
 * `staff: true` turns a flag on for staff (`ADMIN_EMAILS`) with no row or in
 * `people` mode; a row set to `off` turns it off for staff too. Read by
 * `apps/convex/functions/lib/featureFlags.ts`.
 *
 * ## Guarded
 *
 * `guarded: true` marks a flag that changes who can reach something, where access rules are read, what money pays, or
 * something setting it back does not undo. Only a person sets one, in the console: a staff member's allowed AI
 * connection is refused it in both directions (`apps/convex/functions/lib/flagConnections.ts`). Mark a new flag of that kind when you add it.
 *
 * ## Ids
 *
 * `area.name`, lower case words joined by hyphens (`tex.conversation-threads`).
 * An id is never reused once its flag is gone: a person's list from the old
 * flag must not switch on the new one.
 *
 * Read by the control plane, the gateway and the app, so it is CommonJS with
 * its types beside it (`flags.d.cts`), as `folderJobInfo.cjs` is.
 */

/** The longest a flag may live, from `added` to `expires` (unless `longLived: true`). */
const MAX_FLAG_DAYS = 7;
/** How soon before `expires` the console shows a flag as due. */
const FLAG_DUE_DAYS = 2;
/** Date the 7-day cap took effect; flags added before it keep the 90-day cap. */
const SEVEN_DAY_RULE_START = "2026-12-17";

const FLAG_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The flags. New flags ship on for everyone by default (`defaultOn: true`)
 * with `expires` at most 7 days after `added`:
 *
 *   "tex.conversation-threads": {
 *     label: "Conversation threads",
 *     description: "Tex sorts texts into threads before it answers.",
 *     added: "2026-12-17",
 *     expires: "2026-12-24",
 *     defaultOn: true,
 *   },
 */
const FLAGS = Object.freeze({
  "mcp.orient-bound-held": { label: "Orient reuses a bot's recent binding", description: "A bot's check-in reuses the binding it read in the last minute (as fetch does) instead of asking the workspace object again. On for staff first; a binding changed in the last minute shows at the next check-in after it.", added: "2026-12-24", expires: "2026-12-31", defaultOn: false, staff: true },
  "mcp.orient-card-answer": { guarded: true, label: "Check-in reads the bot's card", description: "A bot's check-in is settled by the bot's card, read once in the workspace. On for everyone; set its console row to off to go back to the earlier card lookup.", added: "2026-12-24", expires: "2026-12-31", defaultOn: true },
  "mcp.handover-told-after": { guarded: true, label: "Handover notice kept until shown", description: "A bot is told its ask moved only once an answer has shown it, so a failed or lost check-in shows it next time. On for everyone; set its console row to off to mark it told as soon as it is read.", added: "2026-12-25", expires: "2027-01-01", defaultOn: true },
  "mcp.orient-check-once": { label: "Check-in looks each thing up once", description: "A bot's check-in looks up each note, the org chart and its projects once in the workspace, instead of again for every ask it lists. Off by default.", added: "2026-12-24", expires: "2026-12-31", defaultOn: false },
  "mcp.orient-one-trip-check": { label: "Bot check-in in one trip", description: "A bot's check-in asks the workspace object once: it finds the binding, looks for unread lifecycle sheets and answers, where there were three trips. Off: the three trips.", added: "2026-12-24", expires: "2026-12-31", defaultOn: false },
  "mcp.tree-changes": { label: "App asks only for changed files", description: "An open app asks the workspace for the files that changed since it last asked, instead of the whole file list. Off: whole lists, for apps already holding a marker too.", added: "2026-12-24", expires: "2026-12-31", defaultOn: true },
  "mcp.orient-parallel-binding": { label: "Parallel orient binding", description: "Read the caller's own bot card alongside its binding during check-in. On for everyone; set its console row to off to read them one after the other.", added: "2026-12-24", expires: "2026-12-31", defaultOn: true },
  "mobile.message-alerts": { label: "Phone alerts for new messages", description: "A new message to a person shows on their iPhone, with who wrote it and never what it says. Off by default; the gateway also needs CONTEXT_PHONE_ALERTS on.", added: "2026-12-24", expires: "2026-12-31", defaultOn: false },
  "bots.grant-per-run": { guarded: true, label: "A sign-in for each bot run", description: "Each run of a cloud bot gets its own short sign-in to Context, and ending a run ends only its own. Judged for the bot's owner. Off: a bot has one, which its next run replaces and any run's end ends.", added: "2026-12-24", expires: "2026-12-31", defaultOn: true },
  // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
  "runner.helper-classes": { label: "Bot helper classes", description: "A bot's box counts helpers as light and gives heavy commands (builds, typechecks, full test runs, installs, exports) a few slots sized to its memory, so code steps are no longer capped at 3. Off: every helper counts the same and at most 3 code steps run at once.", added: "2026-12-23", expires: "2026-12-30", longLived: true, defaultOn: true },
  // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
  "runner.session-diagnostics": { label: "Runner session diagnostics", description: "Show helper and failed tool summaries in session notes.", added: "2026-12-23", expires: "2026-12-30", longLived: true, defaultOn: true },
  "mail.in-notes": {
    guarded: true,
    label: "Mail in notes",
    description: "Gmail is copied into the person's notes again, so new mail starts a Tex check-in at once.",
    added: "2026-11-08",
    expires: "2027-01-15",
  },
  "notes.app-visibility-in-objects": {
    guarded: true,
    label: "App visibility in objects",
    description: "The app changes a note's visibility through the gateway in the workspace object, not through Convex.",
    added: "2026-11-29",
    expires: "2027-01-15",
    defaultOn: true,
    staff: true,
  },
  "shares.shared-with-me-in-objects": {
    guarded: true,
    label: "Shared with me from objects",
    description: "The app's Shared with me list follows the person's own object instead of holding a live Convex query.",
    added: "2026-11-29",
    expires: "2027-01-15",
    defaultOn: true,
    staff: true,
  },
  "files.share-cards-in-objects": {
    guarded: true,
    label: "Share cards and access lists from objects",
    description: "A share link finds its note, and the share dialog reads who has access, from the workspace object instead of Convex's tree copy.",
    added: "2026-11-29",
    expires: "2027-01-15",
    defaultOn: true,
    staff: true,
  },
  "files.tree-copy-stopped": {
    guarded: true,
    label: "Tree copy stopped",
    description: "Convex stops copying a workspace's tree and access rows from its workspace object (audit lines are still written). Only for a workspace whose every member has the flag.",
    added: "2026-12-09",
    expires: "2027-01-20",
  },
  "files.privacy-from-object": {
    guarded: true,
    label: "Privacy judged from the workspace object",
    description: "When the gateway opens a workspace on its object and already holds the reader's access rules from that object, Convex no longer renders the same rules from its own copy. Only for a workspace whose every member has the flag, or everyone.",
    added: "2026-12-23",
    expires: "2026-12-30",
    // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
    longLived: true,
    staff: true,
  },
  "shares.grants-from-object": {
    guarded: true,
    label: "Grants judged by the workspace object",
    description: "Reading, saving or listing a note granted to somebody outside the workspace asks the workspace object whether the grant still opens it, instead of Convex's copy of the rows. Only for an object-home workspace whose every member has the flag, or everyone.",
    added: "2026-12-24",
    expires: "2026-12-31",
    staff: true,
  },
  "tex.invite-confirm": {
    label: "Tex asks about workspace invites",
    description: "When someone who texts Tex is invited to a workspace, Context tells Tex (an id and a zone, nothing else), and Tex texts them once to ask whether they want to join.",
    added: "2026-12-09",
    expires: "2027-01-15",
    defaultOn: true,
  },
  "tex.mail-arrived": {
    guarded: true,
    label: "Tex hears about new mail at once",
    description: "When new mail lands in a person's own mailbox and they text Tex, Context sends Tex one typed signal per message (ids, arrival time, read, sent by them, who started the thread, their last reply to the sender; never a body, subject or address), so Tex's look-ahead can text them about an important unread mail within minutes.",
    added: "2026-12-09",
    expires: "2027-01-15",
    defaultOn: true,
  },
  "tex.group-rule-a": {
    guarded: true,
    label: "Group chats read what everyone in them may read (rule A)",
    description: "In a Tex group chat, each workspace the chat reaches carries every person's own standing, so Tex opens a note only when everyone in the chat can open it and changes it only when the asker can also edit it. Off: the chat keeps the older team-tier rule.",
    added: "2026-12-22",
    expires: "2026-12-29",
    // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
    longLived: true,
    defaultOn: true,
  },
  "console.growth-no-staff": {
    label: "Growth leaves staff out",
    description: "The staff console's Growth page leaves our own team and synthetic accounts, and the workspaces they made, out of its figures and lists. On for everyone; set its console row to off to count them again.",
    added: "2026-12-24",
    expires: "2026-12-31",
    defaultOn: true,
  },
  "console.growth-page": {
    label: "New Growth page",
    description: "The staff console's Growth page answers whether we are growing, where people come from, whether they stay and where they stop, with one list of people to follow up with. On for everyone who can open the console; set its console row to off for the page before it.",
    added: "2026-12-24",
    expires: "2026-12-31",
    defaultOn: true,
  },
  "design.kit-loading": {
    label: "One shared loading state",
    description: "A screen that waits draws the kit's Loading: quiet for the first second, then a spinner and what is happening, centred in a waiting pane. On for everyone; set its console row to off to show the words at once, at the side, as before.",
    added: "2026-12-24",
    expires: "2026-12-31",
    defaultOn: true,
  },
  "mail.agent-mail-app": {
    label: "Agent Mail as a full-page app",
    description: "The Mail button opens the new Agent Mail page (Asks, Inbox and Team, with threads that load a page at a time) instead of the older mail page. On for everyone; set its console row to off to go back to the older page.",
    added: "2026-12-22",
    expires: "2026-12-29",
    // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
    longLived: true,
    defaultOn: true,
  },
  "pages.context-style": {
    label: "Pages in Context's look",
    description: "Pages are drawn in the app's own tokens and components, and a page's own CSS, theme and accent are left out.",
    added: "2026-12-06",
    expires: "2027-01-15",
    defaultOn: true,
  },
  "onboarding.text-tex": {
    label: "Text Tex after web sign-up",
    description: "A fresh web sign-up with a phone ends on a screen that opens a first text to Tex (or shows a QR and the number), instead of going straight to the console.",
    added: "2026-12-09",
    expires: "2027-01-15",
    defaultOn: true,
  },
  "urls.clean-urls": {
    label: "Clean URLs",
    description: "Published sites use /<workspace>/<path> and console notes use /console/<workspace>/<path> with zero percent-encoding and 301 redirects from legacy URLs.",
    added: "2026-12-16",
    expires: "2027-01-15",
    defaultOn: true,
  },
  "mcp.mail-footer-markdown": {
    label: "Mail footer reads Markdown only",
    description: "When a bot passes its mailbox and the workspace object cannot count its new mail, the line at the end of every answer counts it from the mail note's Markdown instead of reading the note's whole editing history.",
    added: "2026-12-21",
    expires: "2026-12-28",
    // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
    longLived: true,
    defaultOn: true,
  },
  "mcp.review-sheet-once": {
    label: "Review pass reads each lifecycle sheet once",
    description: "A bot runner's work check-in reads each project's lifecycle sheet once for the whole review pass, instead of twice per authority rule, each read replaying the note's editing history.",
    added: "2026-12-22",
    expires: "2026-12-29",
    // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
    longLived: true,
    defaultOn: true,
  },
  "mcp.review-candidates-only": {
    label: "Review pass reads only rules with an open review",
    description: "A bot runner's work check-in reads the lifecycle sheets of only the projects with a review open for it, instead of every project the organization chart has a rule for.",
    added: "2026-12-22",
    expires: "2026-12-29",
    // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
    longLived: true,
    defaultOn: true,
  },
  "mcp.authority-markdown-reads": {
    label: "Org chart reads notes' Markdown only",
    description: "The org chart and review pass that orient and a bot's check-in read in the background read position notes, area about.md notes and lifecycle sheets as stored Markdown, without replaying each note's editing history.",
    added: "2026-12-22",
    expires: "2026-12-29",
    // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
    longLived: true,
    defaultOn: true,
  },
  "mcp.fetch-one-hop": {
    label: "Fetch reads its note beside the open",
    description: "A fetch of one note asks the workspace to read it in the same call that opens the workspace for the request, instead of opening first and reading after.",
    added: "2026-12-23",
    expires: "2026-12-30",
    // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
    longLived: true,
    defaultOn: true,
  },
  "mcp.check-sweep-behind": {
    label: "Check-ins wait briefly for the lifecycle sweep",
    description: "A bot check-in waits at most 300 ms for stale lifecycle sheets to be handed over; the reads still on their way finish after the answer is sent, so the next check-in lists their steps, instead of every check-in waiting up to 3 seconds.",
    added: "2026-12-23",
    expires: "2026-12-30",
    // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
    longLived: true,
    defaultOn: true,
  },
  "mcp.orient-batched-reads": {
    label: "Orient batches its note reads",
    description: "Within one orient call, bot cards and assistant cards are read once instead of once per area owner, area owners' seats are looked up a few at a time, and a bot check-in hands over stale lifecycle sheets with one lookup and parallel reads instead of one sheet at a time.",
    added: "2026-12-23",
    expires: "2026-12-30",
    // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
    longLived: true,
    defaultOn: true,
  },
  "mcp.orient-narrow-listing": {
    label: "Orient lists only the folders it reads",
    description: "Orient's area seats and a bot's check-in list only the areas, bots and policies folders, instead of every note in the workspace.",
    added: "2026-12-22",
    expires: "2026-12-29",
    // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
    longLived: true,
    defaultOn: true,
  },
  "mcp.waiting-prefetch": {
    label: "Waiting count asked beside a read",
    description: "A bot's read-only call (fetch, search) asks how much mail waits for it while the call runs, instead of after the answer is in.",
    added: "2026-12-21",
    expires: "2026-12-28",
    // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
    longLived: true,
    defaultOn: true,
  },
  "notes.editor-ux": {
    label: "Highlight and links that make the note",
    description: "The note editor offers Highlight on the phone's writing bar, in the right-click menu and on a shortcut (SUPA-341). Off for everyone until QA passes.",
    added: "2026-12-24",
    expires: "2026-12-31",
  },
  "notes.editor-ux-web": {
    label: "Highlight and links that make the note, web only",
    description: "The same controls as notes.editor-ux, on the web and in the desktop app only; the iPhone app ignores this one (SUPA-341).",
    added: "2026-12-24",
    expires: "2026-12-31",
    defaultOn: true,
  },
  "app.instant-pages": {
    label: "Instant pages",
    description: "The web app starts downloading the folder and note views as soon as it starts, instead of after sign-in on idle (SUPA-272).",
    added: "2026-12-21",
    expires: "2026-12-28",
    // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
    longLived: true,
    defaultOn: true,
  },
  "app.no-empty-frame": {
    label: "Pages open with no empty frame",
    description: "Agent Mail, a note or a folder page whose code is already downloaded is drawn in the frame it opens in, Agent Mail still on its way shows its own frame, and the file list goes and comes back at once with it. Off: an empty page shows for a moment first, and the list slides (SUPA-430).",
    added: "2026-12-25",
    expires: "2027-01-01",
  },
  "app.browser-copy": {
    guarded: true,
    label: "Browser copy of opened notes",
    description: "A note this browser opened before shows at once, read-only and marked as a copy, while the current version is fetched; the copy is dropped when access is refused and at sign-out (SUPA-272 option C).",
    added: "2026-12-22",
    expires: "2026-12-29",
    // Kept until staff can read its console setting (2026-12-24, SUPA-369); then launched or removed.
    longLived: true,
    defaultOn: false,
    staff: true,
  },
  // One kind of bot (SUPA-367; Seyi, 2026-12-25): what only bots see is on for everyone; what a person texting Tex could
  // notice is on for staff until it has worked for real once. docs/decisions/app-and-console/one-kind-of-bot.md
  "bots.engine-choice": { label: "Choose what answers", description: "A person or a bot picks the engine that answers (Claude Code, Codex, Antigravity or our models), on their own plan. Off: today's engine.", added: "2026-12-24", expires: "2026-12-31", staff: true },
  "bots.own-computers": { guarded: true, label: "Answer on your own computer", description: "A turn may run on a computer the same person owns, with the cloud as the backup. Off: turns stay in the cloud.", added: "2026-12-24", expires: "2026-12-31", staff: true },
  // Off for staff too, and it needs `bots.own-computers`: Bug Basher's review and the owner's yes come before `staff: true`.
  "bots.dedicated-computers": { guarded: true, label: "A server only for your bots", description: "A person can mark a computer of theirs as only for their bots. A bot that needs a repository or saved secrets may then run there on the computer's own sign-ins, for two hours at most. Off: such a bot stays in the cloud.", added: "2026-12-25", expires: "2027-01-01" },
  // Off for staff too, and it needs both switches above: Bug Basher's written pass comes first (computers.md, "Logins on a kept computer").
  "bots.computer-logins": { guarded: true, label: "Environment logins on your computer", description: "On a computer kept only for a person's bots, requests to the websites their environment has logins for go through Context, which adds the login. The computer never holds it. Off: a bot there uses the computer's own sign-ins.", added: "2026-12-25", expires: "2027-01-01" },
  "bots.own-folder": { guarded: true, label: "A bot reads its own private folder", description: "In a person's own workspace, a bot's runs may read its own folder, bots/<person>/<bot>, while it is private. Nothing else private there opens. Off: its card has to be shared first.", added: "2026-12-25", expires: "2027-01-01", defaultOn: true },
  "bots.one-home": { label: "One home for Tex and bots", description: "Tex and the bots a person makes keep the same files in the same places. Off: each keeps today's.", added: "2026-12-24", expires: "2026-12-31", defaultOn: true },
  "bots.on-tex": { guarded: true, label: "Bots on Tex's system", description: "A bot whose card says system: tex runs on Tex's graph, and the bots list and bot page show the new controls. Off: every bot stays on the bot runner, whatever its card says.", added: "2026-12-24", expires: "2026-12-31", defaultOn: true },
  "bots.turns-on-computers": { guarded: true, label: "A bot's own turns on a computer", description: "A bot on Tex whose card says runs_on: computer thinks there. Off: the bot runner starts it there.", added: "2026-12-25", expires: "2027-01-01", staff: true },
  "bots.helpers-box": { guarded: true, label: "Our cloud's box for bots on Tex", description: "A bot on Tex's system may run its coding helpers in our cloud. For our own bots only, and going away: everyone else's helpers run on a computer of their own. Off: Tex starts none there.", added: "2026-12-25", expires: "2027-01-01", staff: true },
  "bots.work-list": { label: "One work list", description: "A bot's threads and Tex's long jobs are one list, kept by the orchestrator. Off: today's threads and jobs.", added: "2026-12-24", expires: "2026-12-31", staff: true },
  "tex.no-group-lending": { guarded: true, label: "No computers lent to group chats", description: "A group chat's long work always runs in our cloud, and lending a computer to a group is gone. Off: lending works as today.", added: "2026-12-24", expires: "2026-12-31", staff: true },
  // Off for staff too, until SUPA-390 says to turn it on. docs/decisions/texting-assistant/vault.md
  "tex.group-chat-cards": { guarded: true, label: "Pay with a group chat's own cards", description: "In a group chat, a yes counts for a card shared only with that chat or saved by the person who asked. Off: only a card shared with the whole workspace pays there.", added: "2026-12-25", expires: "2027-01-01" },
  "tex.group-roster": { guarded: true, label: "Group chats follow the newest member list", description: "A group chat's folder follows the member list the messaging app gave.", added: "2026-12-24", expires: "2026-12-31", defaultOn: true },
  // Thin WorkspaceStore search split (SUPA-461): both default off for staged rollout and safe rollback.
  "search.split-shadow": {
    guarded: true,
    label: "SearchStore shadow mode",
    description: "Runs SearchStore beside WorkspaceStore (trigger outbox, text copy, pull, and authorize parity checks) without answering searches (SUPA-461). Off by default.",
    added: "2026-12-25",
    expires: "2027-01-01",
    defaultOn: false,
  },
  "search.split-serve": {
    guarded: true,
    label: "SearchStore serves agent and Tex search",
    description: "Routes agent and Tex exact-text, word and meaning searches through SearchStore with WorkspaceStore as the only access judge (SUPA-461). Off by default until shadow parity holds.",
    added: "2026-12-25",
    expires: "2027-01-01",
    defaultOn: false,
  },
  "bots.run-order": {
    guarded: true,
    label: "Bot run order",
    description: "A bot's Setup has a Run order row, where its person picks which model providers back up its main one and in what order, and bot_run has order and order-save (SUPA-359). Off for everyone until its design and QA checks pass.",
    added: "2026-12-24",
    expires: "2026-12-31",
    defaultOn: false,
  },
});

const FLAG_MODES = Object.freeze(["off", "people", "everyone"]);

function isFlagId(value) {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(FLAGS, value);
}

/** Milliseconds at midnight UTC of a `YYYY-MM-DD` day, or NaN. */
function dayMs(day) {
  if (typeof day !== "string" || !DAY.test(day)) return NaN;
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day ? ms : NaN;
}

/** Whole days from `today` (a `YYYY-MM-DD`) to the flag's `expires`: 0 on the day, negative after. */
function daysLeft(flag, today) {
  return Math.round((dayMs(flag.expires) - dayMs(today)) / 86_400_000);
}

/** Today in UTC as `YYYY-MM-DD`. */
function todayOf(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * Everything wrong with a registry on `today`, one sentence each; empty when
 * it is fine. An expired flag is one of them, on purpose.
 */
function flagProblems(flags, today) {
  const problems = [];
  for (const [id, flag] of Object.entries(flags)) {
    if (!FLAG_ID.test(id)) problems.push(`${id}: an id is area.name in lower case words joined by hyphens.`);
    if (!flag || typeof flag !== "object") {
      problems.push(`${id}: needs label, description, added and expires.`);
      continue;
    }
    if (typeof flag.label !== "string" || flag.label.trim() === "") problems.push(`${id}: needs a label.`);
    if (typeof flag.description !== "string" || flag.description.trim() === "") problems.push(`${id}: needs a description.`);
    if (flag.defaultOn !== undefined && typeof flag.defaultOn !== "boolean") problems.push(`${id}: defaultOn is true or left out.`);
    if (flag.staff !== undefined && typeof flag.staff !== "boolean") problems.push(`${id}: staff is true or left out.`);
    if (flag.guarded !== undefined && typeof flag.guarded !== "boolean") problems.push(`${id}: guarded is true or left out.`);
    if (flag.longLived !== undefined && typeof flag.longLived !== "boolean") problems.push(`${id}: longLived is true or left out.`);
    const added = dayMs(flag.added);
    const expires = dayMs(flag.expires);
    if (Number.isNaN(added)) problems.push(`${id}: added must be a YYYY-MM-DD day.`);
    if (Number.isNaN(expires)) problems.push(`${id}: expires must be a YYYY-MM-DD day.`);
    if (Number.isNaN(added) || Number.isNaN(expires)) continue;
    if (expires <= added) problems.push(`${id}: expires must come after added.`);
    const maxDays = flag.added < SEVEN_DAY_RULE_START ? 90 : MAX_FLAG_DAYS;
    if (!flag.longLived && expires - added > maxDays * 86_400_000) problems.push(`${id}: expires is more than ${maxDays} days after added.`);
    if (!flag.longLived && daysLeft(flag, today) < 0) problems.push(`${id}: expired on ${flag.expires}. Launch it (delete the flag, keep the code) or remove the feature.`);
  }
  return problems;
}

module.exports = { FLAGS, FLAG_MODES, MAX_FLAG_DAYS, FLAG_DUE_DAYS, isFlagId, daysLeft, todayOf, flagProblems };

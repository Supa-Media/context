/**
 * A projects folder held in memory, for `ProjectsFixture` alone: the notes a
 * folder page reads (`FolderListSource`), the creates, moves and removes a
 * project's List makes (`TaskHost.io`), and one note's words for the side
 * peek. Every write lands here, so a drop, a move into Backlog and its Undo
 * can be watched in a real browser. Fake names and paths only; nothing here
 * reaches a bucket.
 */

import { setNoteProperty } from "../../../../mcp/src/lists.js";
import type { FolderListSource, ListNote, PropertyValue } from "../../console/files/listBlock/model";
import { noteFromText } from "../../console/files/folderPage/tasks/pendingNotes";
import { noteLede, setNoteLede } from "../../console/files/folderPage/lede";
import { entriesIn } from "../../console/files/folderPage/model";
import type { FileEntry, FolderListing } from "../../console/files/types";
import { baseName } from "../../console/files/paths";
import { projectsFolderNow } from "../../console/files/jobIcons/jobFoldersNow";
import { isProjectId } from "../../console/files/folderPage/projects/projectIds";
import { FRONT_NOTES } from "../../../../mcp/src/lists/grammar.js";

/** The Projects folder the app looks for (`projectsFolderNow`): `1-projects` no longer is it, so the page lost its List and Board. */
export const PROJECTS = projectsFolderNow();

type Value = string | readonly string[] | null;

function frontmatter(properties: Record<string, Value>): string {
  const lines = Object.entries(properties)
    .filter(([, value]) => value !== null)
    .map(([key, value]) => (Array.isArray(value) ? `${key}:\n${value.map((each) => `  - ${each}`).join("\n")}` : `${key}: ${value as string}`));
  return lines.length === 0 ? "" : `---\n${lines.join("\n")}\n---\n`;
}

function note(title: string, properties: Record<string, Value>, words: string): string {
  return `${frontmatter(properties)}# ${title}\n\n${words}\n`;
}

const DAY = 24 * 60 * 60_000;

/**
 * The Projects redesign's folder (`redesign=1`, the plan, step 12): seven projects with a priority (P0 to P4), four with none,
 * different days since they changed, a risk, a stalled one, a long name, percents, areas, and owners that are two
 * people and two bots, one of them with no picture. Fake names only.
 */
export const REDESIGN_BOTS = [
  { name: "Lint Bot", keys: ["lint bot"], src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAEdElEQVR42u2YTUwcZRzG5/3Y3WF3mJldBNoSE3vwo8amfoSmHghRL2qIxcYTJistuyyKQi1tsRiqthEltrSk1gJSS9vEGA+kNsR4MBLsDdsajVJarFCFarvs7OwyOzPLzvu+HjZwMbC7sFAO+z/PJL953ud9nn8GKP/+ya2lgdwamxxQDigHlAPKAd0bIMbYGgJijEEICaVrAogxhjGmlIqCQAi5x0CWRWRZ+mHwxyqvf/jyVUkSaSqdVhCIUsrzjsmp252fdo1cG6321V8c+E4SUzCBFdqHGGMIIcZYldc/en1MksREIhGL6Tu9Vfua3tJ1A0K4qgpRSnmeP37i1O8jo6IoJBIJAAAAYNu2Uo7jOABW9cgsy7qvqLD3i3PdvWdlWbIsghAyDHP/3oZny8t03YCrCUQIEQRhaOhSd2+fxyNTSjHGd4PBypderAvUqJHIQoe1Ih4ilLqceXfuBCtfedUwTbvdDiGMxWJbS5/qPPoRxpgxBhaWJ8sKMcYQhJoWazl4WIvFeJ7nOM40TcHlajvUKgguQuniNBkAsblZ3MjuAk/7kc7BoUuCIFBKKaMOh6Pz2MfFxUWxmI4gzE4wUkptNpvD4Uhm7kLWyc/P7+o+feHit0WFhZZlQQgVRQ34qsvLyzRNQwhlpzosi0iiOPbHTV+gIRRSnE7n/xvAIsTtlq/+/Ev7J5087yCEYIxUNRLwvebb5Z2+G8QYp3kUKUxNKZVl6drojdo3do+P33p8y+aez44XFHh0XZ//4mTkjI9P1Na/HQ5HbBgBCGc07ZGHHvzy3OcAAEJISuukpRBjjHc4hn+64n+9MRic3rBh3ej1MV9dQ0hRXE4nIQTMNTnC6HDbkcmp23a7jQNAN4z7S0q6TnYghCzLSp8mNZDNZvv1t5GJW3+7XK54fFaSxBtjN32BhmlFcTmdCUIYx/J4fv+B94YvX/HIMiEk6f3mvY0l69ebZhzCzC7yYk9DCGc0zb/L+0HrO0o4DCEkliWJ+fNMPO+QRan/m4H+CwOiKFqEIITCauTQwQMvPP+cElYxRplmRwp8CKESVv013pbmPWokwgFgEZJk2ul/czY++/3gUOv7bW5ZIoRghKLR6I7Kih3bKxRlKTTpJjUhpMDj6T7d19beIYliEjQSiW5+7FHTNMcn/nI68wAAYVV9emvp2TOnDN1ImcjLrY4kU8/pvg/bO2RRYoxCBHXDRBDa7XbGmGURt1vqOXls48YHTNPM1Drzk248IIRCilLrq2Ycl9SJUpbHOxjjklFpmubR9hObNj2shFWM0JL7J4PvQAiFQkqgprqleU8kGgUAcBzgOA5jZJpm877GJ5/YEl4eTcblmtQpUFP9bnOTElbNeJxjbHLqn5e3V9QFamZmZtDyaJa4fhBCZVn86uv+3jPnNU17prysaXc9z/M0jTJfEaBkXYhifliNmIaxrrjYjMczTeTsL2iEEIwxgnB2bl/OylKFl/wmQohSSild8g3PMhDHcdlSJff3IweUA8oBraX5D8qMSHnGHPSNAAAAAElFTkSuQmCC" },
  { name: "Mail Bot", keys: ["mail bot"], src: null },
] as const;

const LIFECYCLE_HEAD = "id,step,type,owner,approvers,template,done when,prompt,state,by,at,link,approved,due";

/** Harbor, owned by Ada, waits on Ada (the fixture's viewer) and Grace to approve the brief; Bo already approved. Each step has a `due` (ET); the brief's has passed. */
export const HARBOR_LIFECYCLE = [
  LIFECYCLE_HEAD,
  '"brief","Write the brief",blocking,Ada,"Bo; Ada; Grace",projects/_templates/brief.md,the brief exists from the template and every approver approved,"Two pages at most. Decision first. Getting the approvals is the owner\'s job.",active,,,projects/harbor/kitchen-plan.md,Bo,2026-12-08 6:00 PM ET',
  'fields,Estimate and fields,blocking,Ada,,,"estimate, priority and builder set",,waiting,,,,,2026-12-10 12:00 PM ET',
  "assign,Work assigned,blocking,Ada,Lin,,a builder is named and Lin approved,,waiting,,,,,2026-12-11",
  "code,Code complete,blocking,Ada,,,every PR on the prs line is merged,Build behind an off flag.,waiting,,,,,2026-12-15 6:00 PM ET",
  "ux,UX review,verification,Ada,Lint Bot,,the mock check scores 85 or more and Lint Bot approved,,waiting,,,,,2026-12-16 6:00 PM ET",
  "qa,QA,verification,Ada,Grace,,basic checks pass on the preview and Grace approved,,waiting,,,,,2026-12-16 6:00 PM ET",
  "live,Live,blocking,Ada,,,deployed and a 1-hour read is clean,,waiting,,,,,2027-01-05",
].join("\n");

/** Harbor with its brief parked until the Dec 14 backlog review, the reason in `link` (Steve Jobs, t_hjjd). */
const HARBOR_PARKED = HARBOR_LIFECYCLE.split("\n")
  .map((line) => (line.startsWith('"brief"') ? line.replace(",active,,,projects/harbor/kitchen-plan.md,", ",parked,Ada,,held for the Dec 14 backlog review,") : line))
  .join("\n");

/** The newsletter has UX review and QA side by side, its estimate skipped. */
const NEWSLETTER_LIFECYCLE = [
  LIFECYCLE_HEAD,
  '"brief","Write the brief",blocking,Mail Bot,"Ada; Bo",,the brief exists and every approver approved,,done,"approved by Ada and Bo",2026-11-21 2:15 PM ET,projects/newsletter/overview.md,"Ada; Bo",2026-11-21 5:00 PM ET',
  "fields,Estimate and fields,blocking,Mail Bot,,,estimate set,,skipped,Ada,2026-11-21 2:20 PM ET,a monthly letter needs no estimate,,",
  "code,Code complete,blocking,Mail Bot,,,every PR merged,,done,Mail Bot,2026-12-04 6:40 PM ET,,,2026-12-04 6:00 PM ET",
  "ux,UX review,verification,Mail Bot,Lint Bot,,the mock check scores 85 or more and Lint Bot approved,,active,,,,,2027-01-12 6:00 PM ET",
  "qa,QA,verification,Mail Bot,Grace,,basic checks pass and Grace approved,,active,,,,,2026-12-08 5:00 PM ET",
  "live,Live,blocking,Mail Bot,,,deployed,,waiting,,,,,2027-01-15",
].join("\n");

/**
 * The folder's own lifecycle.csv, the steps every project in it starts from (`lifecycle=1`, SUPA-191 fix 2): a
 * project with no copy of its own (Courtyard, a single note; Website refresh, a folder) shows these as not started.
 */
export const FOLDER_LIFECYCLE = [
  "id,step,type,owner,approvers,template,done when,prompt",
  "brief,Write the brief,blocking,,Lin,projects/_templates/brief.md,the brief exists from the template and every approver approved,Two pages at most. Decision first.",
  'fields,Estimate and fields,blocking,,,,"estimate, priority and builder set",',
  "assign,Work assigned,blocking,,Lin,,a builder is named and Lin approved,",
  "code,Code complete,blocking,,,,every PR on the prs line is merged,",
  "ux,UX review,verification,,Lint Bot,,the mock check scores 85 or more and Lint Bot approved,",
  "qa,QA,verification,,Grace,,basic checks pass on the preview and Grace approved,",
  "live,Live,blocking,,,,deployed and a 1-hour read is clean,",
].join("\n");

/** The GitHub source's pull requests sheet, two of them labelled with Harbor's id. Fake titles only. */
const PR_SHEET = [
  "id,repo,number,title,author,opened,merged,deployed,lines_added,lines_removed,merge_commit,follow_up,branch,project",
  "r1,harbor-labs/kitchen-app,14,Oven placement on the floor plan,ada,2026-12-05T14:00:00Z,2026-12-06T10:00:00Z,2026-12-06T10:20:00Z,40,2,a1,,ovens,DEMO-30",
  "r2,harbor-labs/kitchen-app,15,Supplier list for the refit,bo,2026-12-06T09:00:00Z,2026-12-07T11:00:00Z,,12,0,b2,,suppliers,DEMO-30",
  "r3,harbor-labs/kitchen-app,16,Newsletter footer,mail-bot,2026-12-06T09:00:00Z,,,3,1,,,footer,DEMO-31",
].join("\n");

function redesignSeed(): { files: [string, string][]; ages: Record<string, number> } {
  const ranked = (path: string, daysAgo: number, properties: Record<string, Value>, title: string, words: string): [string, string, number] => [path, note(title, properties, words), daysAgo];
  const rows: [string, string, number][] = [
    ranked(`${PROJECTS}/harbor/overview.md`, 0, { id: "DEMO-30", status: "in progress", priority: "p0", owner: "@ada", assignee: "@bo", percent: "80", area: "Operations", repo: "Supa-Media/context", prs: ["268 (projects redesign behind flag, merged)", "279 (turn the redesign off, merged, live)", "278 (redesign follow-up, held)", "harbor-labs/kitchen-app#12 (menu screens, staging)"], update: "Kitchen plans signed off; builders start Monday.", threads: ["Ada · kitchen plan sign-off (t_ab12)", "Weekly harbour check-in (t_cd34)"] }, "Harbor refit", "Refit the harbour kitchen before the season."),
    ranked(`${PROJECTS}/ledger-cleanup.md`, 1, { status: "in progress", priority: "p0", owner: "@bo", percent: "40", area: "Finance", risk: "Vendor invoices are late" }, "Ledger clean-up", "Match every invoice to a payment."),
    ranked(`${PROJECTS}/lint-pass.md`, 3, { status: "to do", priority: "p1", owner: "Lint Bot", percent: "10", area: "Operations" }, "Lint pass on the site", "Check every page for broken links."),
    ranked(`${PROJECTS}/newsletter/overview.md`, 2, { status: "in progress", priority: "p2", owner: "Mail Bot", assignee: "Lint Bot", percent: "60", area: "Marketing" }, "Newsletter, monthly", "One letter a month to the list."),
    ranked(`${PROJECTS}/website-refresh/overview.md`, 20, { status: "to do", priority: "p3", owner: ["@ada", "@bo"], percent: "0", area: "Marketing" }, "Website refresh", "New photos and a new menu page."),
    ranked(`${PROJECTS}/renew-the-supplier-contracts-for-every-site-and-every-seasonal-menu-before-the-autumn-review/overview.md`, 0, { status: "in progress", priority: "p1", owner: "@bo", assignee: "@ada", percent: "90", area: "Finance" }, "Renew the supplier contracts for every site and every seasonal menu before the autumn review", "Four suppliers left."),
    ranked(`${PROJECTS}/menu-costing.md`, 1, { status: "to do", priority: "p4", owner: "@ada" }, "Menu costing", "Price every dish against this month's supplier invoices."),
    // Lifecycles (doc projects/project-lifecycle): Harbor waits on one approver; the newsletter has UX review and QA side by side.
    [`${PROJECTS}/harbor/lifecycle.csv`, HARBOR_LIFECYCLE, 0],
    [`${PROJECTS}/newsletter/lifecycle.csv`, NEWSLETTER_LIFECYCLE, 2],
    // A plain note in Harbor's folder: the panel's "Notes in this folder".
    [`${PROJECTS}/harbor/kitchen-plan.md`, note("Kitchen plan", {}, "Where the ovens go."), 0],
    [`${PROJECTS}/courtyard.md`, note("Courtyard seating", { status: "to do", owner: "@ada", percent: "20" }, "Chairs and tables for the yard."), 1],
    [`${PROJECTS}/rota.md`, note("Staff rota for spring", { status: "finished" }, "Done in the spring."), 6],
    [`${PROJECTS}/training.md`, note("Training for the new till", { status: "to do", owner: "Mail Bot" }, "Walk every shift through the till."), 9],
    [`${PROJECTS}/old-pilot.md`, note("Old pilot scheme", { status: "Stalled" }, "Waiting on the council."), 30],
    // A paused word and a project with no status yet: the ring's pause mark and its dotted "no status" ring.
    [`${PROJECTS}/terrace-permit.md`, note("Terrace permit", { status: "blocked", owner: "@ada", percent: "50" }, "Waiting on the planning office."), 4],
    [`${PROJECTS}/tasting-menu.md`, note("Tasting menu", { id: "DEMO-40", owner: "@ada" }, "An idea for the winter."), 5],
    // The GitHub source's sheet: Harbor's pull requests by its id, read by the panel before its prs: line.
    ["data/github/pull-requests.csv", PR_SHEET, 0],
    // A project kept in an area: its id puts it on the List (Dev, 2026-12-07, part 4 of SUPA-182).
    ["areas/operations/supplier-audit/overview.md", note("Supplier audit", { id: "DEMO-41", status: "in progress", priority: "p2", owner: "@bo", percent: "30", area: "Operations" }, "Check every supplier's paperwork."), 2],
  ];
  return { files: rows.map(([path, text]) => [path, text] as [string, string]), ages: Object.fromEntries(rows.map(([path, , days]) => [path, days])) };
}

/**
 * The Harbor refit's comments (`comments=1`, the plan, 2026-12-07): two open threads, one answered by a bot and one
 * waiting on one, and one resolved. Fake names; each time is so many hours before now.
 */
export function harborComments(now: number = Date.now()): string {
  const at = (hours: number) => new Date(now - hours * 60 * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  return [
    "",
    "```comments",
    'ab12 "Harbor refit"',
    `- ${at(5)} @ada: @lint-bot can you check the kitchen plan links before Monday?`,
    `- ${at(4.8)} Lint Bot: Checked: 2 links were broken, both fixed in kitchen-plan.md.`,
    `- ${at(4.2)} @ada: Thanks!`,
    'cd34 "Opening week"',
    `- ${at(2)} @bo: @mail-bot draft the opening-week newsletter?`,
    'ef56 "Old till"',
    `- ${at(30)} @bo: Can the till go back to the old register?`,
    `- ${at(28)} @ada resolved`,
    "```",
    "",
  ].join("\n");
}

/** The folder as a busy workspace has it: long names, tags, owners, progress, a parked pair and a plain note. */
function seed(): Map<string, string> {
  const files: [string, string][] = [
    [`${PROJECTS}/togather/overview.md`, note("Togather: first 1,000 active members", { status: "in progress", priority: "p1", owner: "@ada", tags: ["togather"] }, "Grow the community app to a thousand people who come back every week.")],
    [`${PROJECTS}/togather/launch-plan.md`, note("Togather early-adopter launch plan, 2026-09-26 to 2026-10-04", { status: "to do" }, "Invite lists, the first event, and who says what.")],
    [`${PROJECTS}/togather/market-size.md`, note("Togather market size", {}, "Notes on the size of the market.")],
    [`${PROJECTS}/portal/overview.md`, note("Portal: the member portal redesign and the payments migration", { status: "in progress", priority: "p0", owner: "@lin", tags: ["portal"], due: "2026-10-02" }, "One place for members to pay, book and read.")],
    [`${PROJECTS}/software/overview.md`, note("Software rebuild of the booking engine", { status: "in progress", owner: "@ada" }, "Rewrite the booking engine so a week of bookings loads in a second.")],
    ...Array.from({ length: 10 }, (_, at): [string, string] => [`${PROJECTS}/software/step-${at + 1}.md`, note(`Booking engine step ${at + 1}`, { status: at < 3 ? "finished" : "to do" }, "One step of the rebuild.")]),
    [`${PROJECTS}/context-search/overview.md`, note("Context search that answers in one second on a phone", { status: "in progress", priority: "p2", owner: "@ada", tags: ["context"] }, "Search every note on the device before the bucket answers.")],
    ...[1, 2, 3, 4].map((at): [string, string] => [`${PROJECTS}/context-search/part-${at}.md`, note(`Search part ${at}`, { status: "to do" }, "A part of search.")]),
    [`${PROJECTS}/context-sharing/overview.md`, note("Context sharing links for one folder", { status: "in progress", priority: "p3", owner: "@ada", tags: ["context", "sharing"] }, "A link an owner mints and can revoke.")],
    ...[1, 2, 3].map((at): [string, string] => [`${PROJECTS}/context-sharing/part-${at}.md`, note(`Sharing part ${at}`, { status: at === 1 ? "finished" : "to do" }, "A part of sharing.")]),
    [`${PROJECTS}/retention/overview.md`, note("Personal communication retention migration", { status: "in progress" }, "Keep raw texts, emails and chat messages from the current calendar month and the previous two months in the inbox. Archive older raw captures under the archive, one folder per month, and leave a pointer behind so nothing is lost on the way.")],
    [`${PROJECTS}/cafe/overview.md`, note("Café opening", { status: "to do", owner: "@grace", tags: ["cafe"], due: "2026-11-14" }, "Open a café on the corner by spring.")],
    [`${PROJECTS}/winter-retreat.md`, note("Winter retreat", { status: "finished", owner: "@grace" }, "Done in January.")],
    [`${PROJECTS}/reading-list.md`, note("Reading list for the team", {}, "Books worth a look.")],
    [`${PROJECTS}/backlog/overview.md`, note("Backlog", {}, "Projects parked for later.")],
    [`${PROJECTS}/backlog/podcast/overview.md`, note("A podcast about building in public", { status: "to do", owner: "@ada", tags: ["media"] }, "Twelve episodes, one a fortnight.")],
    [`${PROJECTS}/backlog/offline-maps.md`, note("Offline maps for the field team", { status: "to do" }, "Maps that work with no signal.")],
  ];
  return new Map(files);
}

const entry = (kind: "file" | "folder", path: string): FileEntry => ({
  kind,
  path,
  name: baseName(path),
  visibility: "team",
  inherited: "team",
  exception: false,
  readOnly: false,
});

/** The seed a mock without its own folder draws: the busy workspace, or the redesign's, with how many days ago each changed. */
export function seedFor(kind: "busy" | "redesign"): { files: readonly (readonly [string, string])[]; ages: Readonly<Record<string, number>> } {
  if (kind === "redesign") return redesignSeed();
  return { files: [...seed()], ages: {} };
}

/**
 * Each project in the Projects folder's shape gets an id, as the backfill gave every workspace's (`project_ids`): the
 * id is what puts a project on the List. A folder's front note directly in it (or in its Backlog), or a note there
 * with a status; a note that has one keeps it.
 */
function numberProjects(files: Map<string, string>): void {
  let n = 0;
  for (const [path, text] of files) {
    if (!path.startsWith(`${PROJECTS}/`) || !path.endsWith(".md")) continue;
    const parts = path.slice(PROJECTS.length + 1).split("/");
    if (parts[0] === "backlog" && parts.length > 1) parts.shift();
    const props = noteFromText(path, text, 0).properties;
    const front = parts.length === 2 && FRONT_NOTES.includes(parts[1]!);
    const single = parts.length === 1 && !FRONT_NOTES.includes(parts[0]!) && typeof props.status === "string" && props.status !== "";
    if ((!front && !single) || props.id !== undefined) continue;
    n += 1;
    const next = setNoteProperty(text, "id", `DEMO-${n}`) as { text: string } | { error: string };
    if ("text" in next) files.set(path, next.text);
  }
}

export interface ProjectsStore {
  readonly source: FolderListSource;
  listing(folder: string): FolderListing;
  text(path: string): string | null;
  write(path: string, text: string): void;
  create(path: string, text: string): void;
  move(from: string, to: string): void;
  remove(path: string): void;
  subscribe(listener: () => void): () => void;
}

export function projectsStore(options: {
  canWrite: boolean;
  slowBodies?: number;
  /** The folder to hold; a mock's own, handed in at run time and never committed (`ProjectsFixture`, `redesign=1`). */
  files?: readonly (readonly [string, string])[];
  /** Days ago each note changed, by path; any note not named changed an hour ago or so. */
  ages?: Readonly<Record<string, number>>;
  seed?: "busy" | "redesign";
  /** Draw the Harbor refit's comments block in its front note (`comments=1`, `harborComments`). */
  comments?: boolean;
  /** Hold the folder's own lifecycle.csv (`lifecycle=1`, `FOLDER_LIFECYCLE`), for the projects with none of their own. */
  lifecycle?: boolean;
  /** Park Harbor's brief until a review (`parked=1`, `HARBOR_PARKED`). */
  parked?: boolean;
}): ProjectsStore {
  const seeded = seedFor(options.seed ?? "busy");
  const files = new Map((options.files ?? seeded.files).map(([path, text]) => [path, text] as [string, string]));
  if (options.comments === true) {
    const harbor = `${PROJECTS}/harbor/overview.md`;
    const text = files.get(harbor);
    if (text !== undefined) files.set(harbor, `${text}${harborComments()}`);
  }
  if (options.lifecycle === true && options.files === undefined) files.set(`${PROJECTS}/lifecycle.csv`, FOLDER_LIFECYCLE);
  if (options.parked === true && files.has(`${PROJECTS}/harbor/lifecycle.csv`)) files.set(`${PROJECTS}/harbor/lifecycle.csv`, HARBOR_PARKED);
  numberProjects(files);
  const ages = options.files === undefined ? seeded.ages : (options.ages ?? {});
  const times = new Map<string, number>();
  let clock = Date.now() - 60 * 60_000;
  for (const path of files.keys()) times.set(path, ages[path] === undefined ? (clock += 60_000) : Date.now() - ages[path]! * DAY);
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of [...listeners]) listener();
  };
  // With the opening paragraph the server's rows carry, so a page can draw it before the note itself is read.
  const notes = (): ListNote[] => [...files].map(([path, text]) => ({ ...noteFromText(path, text, times.get(path) ?? 0), lede: noteLede(text) }));
  const touch = (path: string) => times.set(path, Date.now());
  const setProperties = async (path: string, changes: readonly (readonly [string, Value])[], opts?: { create?: boolean }) => {
    let text = files.get(path) ?? (opts?.create === true ? "" : null);
    if (text === null) return "That note isn’t here any more.";
    for (const [key, value] of changes) {
      const next = setNoteProperty(text, key, value as PropertyValue | null) as { text: string } | { error: string };
      if ("error" in next) return next.error;
      text = next.text;
    }
    files.set(path, text);
    touch(path);
    changed();
    return null;
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  const source: FolderListSource = {
    load: async (folder) => ({ notes: notes().filter((each) => folder === "" || each.path.startsWith(`${folder}/`)), complete: true }),
    // The projects kept outside the Projects folder, as the gateway's `/files/projects` names them.
    loadProjects: async () => notes().filter((each) => !each.path.startsWith(`${PROJECTS}/`) && isProjectId(each.properties.id)),
    subscribe,
    readBody: async (path) => {
      if ((options.slowBodies ?? 0) > 0) await new Promise((resolve) => setTimeout(resolve, options.slowBodies));
      const text = files.get(path);
      return text === undefined ? null : { text, encrypted: false };
    },
    searchOwners: async () => ({
      people: [
        { value: "@ada", name: "Ada", isMe: true },
        { value: "@grace", name: "Grace", isMe: false },
        { value: "@lin", name: "Lin", isMe: false },
        { value: "@ada", name: "Ada", isMe: false },
        { value: "@bo", name: "Bo", isMe: false },
      ],
      agents: ["Scout"],
      truncated: false,
    }),
    ...(options.canWrite
      ? {
          setProperty: (path: string, key: string, value: string | null, opts?: { create?: boolean }) => setProperties(path, [[key, value]], opts),
          setProperties,
          setLede: async (path: string, text: string, opts?: { create?: boolean }) => {
            const before = files.get(path) ?? (opts?.create === true ? "" : null);
            if (before === null) return "That note isn’t here any more.";
            const next = setNoteLede(before, text);
            if ("error" in next) return next.error;
            files.set(path, next.text);
            touch(path);
            changed();
            return null;
          },
        }
      : {}),
  };
  return {
    source,
    listing: (folder) => ({
      path: folder,
      folderDefault: "team",
      entries: entriesIn(folder, notes()).map((each) => entry(each.kind, each.path)),
      truncated: false,
      manifestUsable: true,
    }),
    text: (path) => files.get(path) ?? null,
    write: (path, text) => {
      files.set(path, text);
      touch(path);
      changed();
    },
    create: (path, text) => {
      if (files.has(path)) throw new Error("Something is already there.");
      files.set(path, text);
      touch(path);
      changed();
    },
    move: (from, to) => {
      for (const [path, text] of [...files]) {
        if (path !== from && !path.startsWith(`${from}/`)) continue;
        const next = `${to}${path.slice(from.length)}`;
        files.delete(path);
        files.set(next, text);
        times.set(next, times.get(path) ?? Date.now());
      }
      changed();
    },
    remove: (path) => {
      for (const each of [...files.keys()]) if (each === path || each.startsWith(`${path}/`)) files.delete(each);
      changed();
    },
    subscribe,
  };
}

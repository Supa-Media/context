/**
 * A made-up company for the Organization app's fixture and tests, shaped like a real one: two people and thirteen bots
 * over twenty-six positions, areas inside areas, a holder with four positions, three empty ones, and every way a metric
 * can stand. No name, number or address here is anybody's.
 */
import type { OrgProject, OrgProjects } from "../../../../../packages/organization/screens/app/orgProjects";
import { headlineOf } from "../areaPieces";
import { metricOf } from "../../console/files/data/metrics";
import type { ListNote } from "../../console/files/listBlock/model";
import type { OrgLiveSnapshot } from "../../../../../packages/organization/screens/office/officeModel";
import type { OrgReplay, ReplayEvent } from "../../../../../packages/organization/screens/office/officeReplay";
import { buildModel, type OrgMetric } from "../../../../../packages/organization/screens/app/model";
import type { Reading } from "../../../../../packages/organization/screens/app/readingWords";

export const COMPANY_NOW = Date.parse("2026-12-25T20:15:00Z");
const HOUR = 3_600_000;

type Kind = "human" | "bot";
const HOLDERS: Record<string, [name: string, kind: Kind, open: number, oldestHours: number, closed: number]> = {
  "acct-ada": ["@ada", "human", 0, 0, 0],
  "acct-grace": ["@grace", "human", 2, 5, 14],
  ledger: ["Ledger", "bot", 6, 146, 465],
  harbor: ["Harbor", "bot", 4, 70, 392],
  atlas: ["Atlas", "bot", 9, 50, 312],
  pipeline: ["Pipeline", "bot", 33, 33.4, 1246],
  juno: ["Juno", "bot", 15, 163, 771],
  scout: ["Scout", "bot", 23, 42, 298],
  wren: ["Wren", "bot", 31, 72, 399],
  tally: ["Tally", "bot", 18, 110, 622],
  quill: ["Quill", "bot", 9, 38, 602],
  nora: ["Nora", "bot", 9, 41, 173],
  otis: ["Otis", "bot", 1, 34, 36],
  pip: ["Pip", "bot", 2, 41, 4],
};

const SEATS: [n: number, title: string, holder: string | null, parent: number | null, areas: string[]][] = [
  [1, "Company lead", "acct-ada", null, []],
  [9, "Executive assistant to @ada", "harbor", 1, []],
  [3, "CTO", "pipeline", 1, ["architecture"]],
  [18, "Product & Growth", "acct-grace", 1, ["product", "growth"]],
  [11, "CFO", "ledger", 1, ["finance"]],
  [26, "Chief engineer", "atlas", 1, ["reliability"]],
  [8, "Evaluations lead", "pipeline", 1, ["evaluations"]],
  [10, "Filings lead", "harbor", 11, ["finance/filings"]],
  [6, "DevOps lead", "juno", 3, ["devops", "devops/quality"]],
  [24, "Context builder", "scout", 3, []],
  [5, "Developer experience", "juno", 3, ["devops/checks"]],
  [19, "Assistant quality engineer", "wren", 3, ["assistant", "assistant/voice"]],
  [23, "Software engineer", "tally", 3, []],
  [16, "Operations lead", "pipeline", 3, ["operations"]],
  [25, "Project closer", "tally", 3, []],
  [15, "Metric health", null, 3, []],
  [14, "Metric documentation", null, 3, []],
  [17, "People operations", null, 3, []],
  [12, "Executive assistant to @grace", "harbor", 18, []],
  [20, "Product lead", "quill", 18, ["product/app", "product/search"]],
  [13, "Growth lead", "nora", 18, ["growth/signups"]],
  [7, "Discovery lead", "otis", 13, ["growth/discovery"]],
  [2, "Brand socials", "pip", 13, ["growth/brand-socials"]],
  [21, "Community socials", "pip", 13, []],
  [22, "Founder socials", "pip", 13, []],
  [4, "Designer", "quill", 20, ["product/design"]],
];

type Row = [name: string, short: string, target: string, series: readonly number[], unit?: string];
const AREAS: [folder: string, about: string, metrics: Row[]][] = [
  ["", "", [["Active people", "Active", "at least 100", [10, 9, 16, 17, 20]]]],
  ["architecture", "The shape of the code, and keeping it that way.", [["Architecture score", "Score", "at least 80", [92, 100, 100, 100], "%"]]],
  ["devops", "Changes reach people quickly and safely.", [["Weekly deploys", "Deploys", "at least 500", [0, 286, 670]], ["Median time to live", "To live", "at most 10 min", [21, 17, 14], " min"], ["Failed deploys", "Failed", "at most 2", [6, 3, 1]]]],
  ["devops/quality", "", [["Small bugs open over 2 days", "Bugs", "at most 0", [2, 3, 4]]]],
  ["devops/checks", "", [["Hours main was red", "Red", "at most 4 h", [30, 22, 14.1], " h"]]],
  ["reliability", "", [["Pages that fail to load", "Failing", "at most 1", [0.4, 0.3, 0.2], "%"]]],
  ["evaluations", "", [["Judge agreement", "Agree", "at least 90", [88, 91, 93], "%"]]],
  ["finance", "Money in, money out, and what each part costs.", [["Net burn this month", "Burn", "at most $600", [410, 720, 919], "$"], ["Cost per active person", "Each", "at most $5", [9, 8, 7], "$"]]],
  ["finance/filings", "", [["Filings on time", "On time", "at least 4", []]]],
  ["assistant", "The assistant people text.", [["Good replies", "Good", "at least 95", [88, 90, 91], "%"], ["Reply time", "Reply", "at most 20 s", [31, 26, 18], " s"]]],
  ["assistant/voice", "", [["Voice notes understood", "Heard", "at least 98", [97, 98, 99], "%"]]],
  ["operations", "", []],
  ["product", "What people use every week.", [["Weekly writers", "Writers", "at least 50", [22, 31, 38]]]],
  ["product/app", "", [["Load time", "Load", "at most 2 s", [2.6, 2.2, 1.8], " s"]]],
  ["product/search", "", [["Searches that find it", "Found", "at least 80", [61, 70, 74], "%"]]],
  ["product/design", "", [["Design score", "Score", "at least 85", [79, 84, 88]]]],
  ["growth", "More people who stay.", [["New people a week", "New", "at least 10", [4, 7, 8]]]],
  ["growth/signups", "", [["Sign-ups finished", "Finished", "at least 60", [31, 35, 44], "%"]]],
  ["growth/discovery", "", [["Visits from search", "Visits", "at least 200", [90, 140, 212]]]],
  ["growth/brand-socials", "", [["Followers gained", "Gained", "at least 50", [12, 9, 6]]]],
  ["support", "Nobody runs this one yet.", [["Tickets answered in a day", "Answered", "at least 90", []]]],
];

const root = "areas";
const at = (folder: string) => (folder === "" ? root : `${root}/${folder}`);
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const written = (value: number, unit = "") => (unit === "$" ? `$${value}` : `${value}${unit}`);

const notes: ListNote[] = AREAS.map(([folder, about, metrics]) => ({
  path: `${at(folder)}/about.md`,
  lede: about,
  properties: { area: "true", metrics: metrics.map(([name, , target]) => `${name} · target ${target}`) },
}));
const rows = new Map(AREAS.flatMap(([, , metrics]) => metrics).map((row) => [row[0], row]));

export const COMPANY_LIVE: OrgLiveSnapshot = {
  at: COMPANY_NOW,
  mail: [["pos-9", "pos-1"], ["pos-3", "pos-6"], ["pos-18", "pos-20"], ["pos-23", "pos-3"]].map(([from, to], i) => ({ from: from!, to: to!, at: COMPANY_NOW - (i + 1) * 90_000 })),
  bots: Object.entries(HOLDERS).filter(([, [, kind]]) => kind === "bot").map(([handle, [name, , open]]) => ({ handle, name, status: "online", owed: open })),
  positions: SEATS.map(([n, title, holder, parent, areas]) => {
    const held = holder === null ? null : HOLDERS[holder]!;
    // One pile per holder: the live read puts each ask on one of their positions.
    const first = SEATS.find((each) => each[2] === holder)![0] === n;
    const open = held !== null && first ? held[2] : 0;
    return {
      id: `pos-${n}`,
      title,
      areas,
      parent: parent === null ? null : `pos-${parent}`,
      holder: held === null ? null : { handle: holder!, kind: held[1], ...(held[1] === "bot" ? { name: held[0], status: "online" as const } : {}) },
      obligations: { open, working: 0, waiting: open, overdue: 0, closed7d: held !== null && first ? held[4] : 0, oldestAt: open === 0 ? null : COMPANY_NOW - held![3] * HOUR },
    };
  }),
};

export const COMPANY = buildModel({
  root,
  notes,
  metrics: [...rows.values()].map(([name, short]) => metricOf({ path: `data/metrics/${slug(name)}.md`, properties: { metric: name, short, formula: "count(rows in product/usage)", every: "week" } })),
  people: new Map([["acct-ada", "@ada"], ["acct-grace", "@grace"]]),
  live: COMPANY_LIVE,
  positions: SEATS.map(([n, title, holder, parent, areas]) => ({
    id: `pos-${n}`,
    title,
    actor: holder,
    kind: holder === null ? "bot" : HOLDERS[holder]![1],
    parent: parent === null ? null : `pos-${parent}`,
    areas,
    path: `organization/positions/seat-${n}/about.md`,
    etag: `v${n}`,
    noteWritable: true,
  })),
});

export const COMPANY_HOLDERS = Object.entries(HOLDERS).map(([id, [name, kind]]) => ({ id, name, kind }));

/** A metric as last read here, against whatever target it has now. */
export function companyReading(metric: OrgMetric): Reading {
  const row = rows.get(metric.id.slice(metric.id.indexOf("#") + 1));
  if (row === undefined) return null;
  const [, , , series, unit] = row;
  const last = series[series.length - 1];
  const seat = { folder: "", name: "", about: { target: "", creates: false }, ownOwner: null, owner: null, ownerFrom: null, delegate: null, modes: [], approvals: [], metrics: [{ name: metric.name, target: metric.target, proposed: metric.proposed }] };
  return headlineOf(
    seat,
    {
      value: last === undefined ? "" : written(last, unit), date: "", series: [...series], from: "workspace", status: last === undefined ? "none" : "ok", metricPath: null, inputs: "", when: last === undefined ? "" : "read 2h ago", period: "7d", state: "unknown", limit: null,
      points: series.map((value, i) => ({ date: `Week ${i + 1}`, value: written(value, unit) })),
    },
    COMPANY_NOW,
  );
}

/** A made-up day: messages, asks and answers through its working hours, the same each time it is asked for. */
export async function companyReplay(from: number, to: number): Promise<OrgReplay> {
  const held = SEATS.filter((each) => each[2] !== null).map((each) => `pos-${each[0]}`);
  const bots = held.length;
  const events: ReplayEvent[] = [];
  for (let i = 0, at = from; at < to; i++, at += ([9, 21, 4, 13, 34][i % 5]! * 60_000) / (new Date(at).getHours() > 8 ? 4 : 1)) {
    const [sender, reader] = [held[(i * 7) % bots]!, held[(i * 5 + 3) % bots]!];
    events.push({ kind: "mail", at, from: sender, to: reader }, { kind: "opened", at, key: `a${i}`, position: reader });
    if (i % 4 !== 0) events.push({ kind: "cleared", at: Math.min(to, at + ((i % 6) + 1) * 25 * 60_000), key: `a${i}`, position: reader });
  }
  events.sort((a, b) => a.at - b.at);
  const positions = COMPANY_LIVE.positions.map((each) => ({ ...each, obligations: { open: 0, working: 0, waiting: 0, overdue: 0 } }));
  return { from, to, positions, bots: [], events, truncated: false };
}

/** Each holder's open projects, most urgent first. `status` is what a project with no lifecycle would say, or its state in words. */
const PROJECTS: Record<string, [name: string, priority: string, status: string][]> = {
  pipeline: [["Move the store to one service", "P0", "in progress"], ["Limits on long jobs", "P1", "Waiting on Juno"]],
  scout: [["Import from a folder", "P1", "in progress"], ["Faster first open", "P1", "in progress"], ["Offline edits merge", "P2", "in progress"], ["Clean up old routes", "P3", "to do"]],
  tally: [["Search by meaning", "P1", "in progress"], ["Undo after a move", "P1", "Blocked: the store has no old copies yet"], ["Tables on a phone", "P2", "in progress"], ["Paste keeps its links", "P2", "in progress"], ["Smaller downloads", "P2", "to do"], ["Quieter alerts", "P3", "to do"], ["One menu for files", "P3", "to do"]],
  juno: [["Previews in two minutes", "P1", "in progress"], ["Red main undoes itself", "P2", "in progress"], ["One check before a merge", "P2", "verifying"]],
  wren: [["Reminders arrive on time", "P0", "in progress"], ["Shorter replies", "P1", "in progress"], ["Voice notes in groups", "P1", "in progress"], ["Payments in a group chat", "P1", "to do"], ["Ask before it emails", "P2", "in progress"], ["Pictures in replies", "P2", "to do"], ["Two languages at once", "P3", "to do"], ["Fewer questions", "P3", "to do"]],
  quill: [["New notes page", "P1", "in progress"], ["One set of buttons", "P2", "in progress"], ["Dark mode pass", "P3", "to do"]],
  nora: [["First visit", "P1", "in progress"], ["Invite a friend", "P2", "to do"]],
  otis: [["Pages people find", "P2", "in progress"]],
  ledger: [["Cost per person", "P1", "in progress"]],
  atlas: [["Load pages twice as fast", "P1", "in progress"], ["Alerts that name a fix", "P2", "in progress"]],
};
const state = (status: string): OrgProject["state"] =>
  status === "to do" ? { tone: "quiet", words: "Not started" } : status.startsWith("Blocked") ? { tone: "blocked", words: status } : status.startsWith("Waiting") ? { tone: "waiting", words: status } : { tone: "track", words: "On track" };
export const COMPANY_PROJECTS: OrgProjects = {
  kind: "ready",
  of: new Map(Object.entries(PROJECTS).map(([holder, list]) => [holder, list.map(([name, priority, status]) => ({ path: `projects/${slug(name)}/about.md`, name, priority: Number(priority.slice(1)) as OrgProject["priority"], started: status !== "to do", state: state(status) }))])),
};

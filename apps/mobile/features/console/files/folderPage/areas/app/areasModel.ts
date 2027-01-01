/** The Areas pages' view of the notes and the edits to send back. The caller supplies the clock and the reader. */
import {
  answersOf, checkInOf, isAsked, roundAt, stillToAnswer, type Answer, type AnswerRow, type CheckIn,
} from "@context/areas/rules/checkIns.js";
import { standingOf, type AreaCheckIn, type JudgedReading } from "@context/areas/rules/standing.js";
import type { AppArea, CheckInItem } from "@context/areas/screens/app/contract";
import { parseFormBlocks, parseResponsesFile, renderFormBlock } from "../../../../../../../mcp/src/forms.js";
import {
  FIELD_NAME_RE, isSecretFieldName, MAX_LINE_CAP, RESERVED_FIELD_NAMES,
} from "../../../../../../../mcp/src/forms/grammar.js";
import { metricKey } from "../../../data/metricLines";
import type { DataSource } from "../../../data/sources";
import { alongOf, verdictOf } from "../../../data/verdict";
import type { FormConfig, FormSubmission } from "../../../formBlock";
import type { ListNote } from "../../../listBlock/model";
import { ABOUT_NOTE } from "../../../paths";
import { AREA_KEY, type AreaNode, type Seat, type SeatEdit } from "../../areaSeat";
import { cardSlug } from "../../cards";
import { areaTitle, inside, text, type Change } from "../../noteLines";
import type { AreaReading } from "../areaMetric";
import { headlineOf } from "../headline";
import { isArea } from "../seat";

export interface ReadCheckIn extends AreaCheckIn {
  readonly aboutPath: string;
  readonly text: string;
  /** Its answers as kept, to check a changed form against; null before the first one. */
  readonly sheet: string | null;
}

export interface Problem {
  readonly problem: string;
}

export function flatSeats(tree: AreaNode): Seat[] {
  const found = new Map<string, Seat>();
  function visit(node: AreaNode) {
    for (const child of node.areas) {
      if (found.has(child.seat.folder) || child.seat.folder === tree.seat.folder) continue;
      found.set(child.seat.folder, child.seat);
      visit(child);
    }
  }
  visit(tree);
  return [...found.values()];
}

/** Compare calendar dates in the same zone, even when the day has 23 or 25 hours. */
export function dayWords(at: number, now: number, timeZone?: string): string {
  const dates = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" });
  function dateOf(ms: number) {
    const parts = dates.formatToParts(ms);
    const part = (name: string) => Number(parts.find((p) => p.type === name)?.value);
    return Date.UTC(part("year"), part("month") - 1, part("day"));
  }
  const days = (dateOf(at) - dateOf(now)) / 86_400_000;
  if (days === 0) return "Today";
  if (days === -1) return "Yesterday";
  if (days === 1) return "tomorrow";
  const words: Intl.DateTimeFormatOptions = Math.abs(days) < 7 ? { weekday: "long" } : { month: "short", day: "numeric" };
  return new Intl.DateTimeFormat("en-US", { timeZone, ...words }).format(at);
}

export function checkInSources(sources: readonly DataSource[]): DataSource[] {
  return sources.filter(({ about }) => text(about?.properties.source) === "check-in");
}

interface Block {
  readonly line: number;
  readonly config?: FormConfig;
  readonly error?: string;
}

function firstForm(note: string): Block | null {
  return (parseFormBlocks(note) as Block[])[0] ?? null;
}

export function readCheckIn(source: DataSource, note: string, sheet: string | null): ReadCheckIn | Problem | null {
  if (!source.about) return null;
  const form = firstForm(note);
  const read = checkInOf(source.folder, source.about.properties, form);
  if (!read || "problem" in read) return read;
  const { checkIn } = read;
  const found = { checkIn, aboutPath: source.aboutPath, text: note, sheet };
  if (sheet === null) return { ...found, answers: [] };
  const parsed = parseResponsesFile(sheet, form?.config) as { error: string } | { responses: AnswerRow[] };
  if ("error" in parsed) return { problem: `Its answers can't be read: ${parsed.error}.` };
  return { ...found, answers: answersOf(checkIn, parsed.responses) };
}

/** A leading gap predating the very first answer is different from a missed round. */
function roundsOf(folder: string, checkIns: readonly ReadCheckIn[], now: number): AppArea["weeks"] {
  const source = checkIns.find(({ checkIn }) => !checkIn.paused && checkIn.areas.includes(folder));
  if (!source) return [];
  const answers = source.answers.filter((a) => a.area === folder && a.at <= now);
  const weeks: Answer["standing"][] = [];
  let index = answers.length - 1;
  let end = now;
  while (index >= 0 && weeks.length < 8) {
    const { opened } = roundAt(source.checkIn, end);
    let mark: Answer["standing"] = null;
    while (index >= 0 && answers[index]!.at >= opened) {
      const { standing } = answers[index--]!;
      if (standing === "Slipping" || !mark) mark = standing;
    }
    weeks.unshift(mark);
    end = opened - 1;
  }
  return weeks;
}

/** What the first and the last mark of a history are called, by how often it asks. */
function roundWords(folder: string, checkIns: readonly ReadCheckIn[], count: number) {
  const every = checkIns.find(({ checkIn }) => !checkIn.paused && checkIn.areas.includes(folder))?.checkIn.every ?? "week";
  const unit = every === "2 weeks" ? "week" : every;
  const back = (count - 1) * (every === "2 weeks" ? 2 : 1);
  return {
    weeksFrom: `${back} ${unit}${back === 1 ? "" : "s"} ago`,
    weeksTo: every === "day" ? "Today" : every === "2 weeks" ? "Now" : `This ${unit}`,
  };
}

/** "Since today", "Since Monday", "Since Dec 7": the words of a day inside a sentence. */
function sinceWords(standing: ReturnType<typeof standingOf>, now: number) {
  if (standing.sinceAt === null) return standing;
  const day = dayWords(standing.sinceAt, now);
  return { ...standing, since: day === "Today" || day === "Yesterday" ? day.toLowerCase() : day };
}

/** Trend points already say "Dec 15". Match the last seven calendar days without guessing a year for older points. */
function recentDays(now: number) {
  const short = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
  const days = new Map<string, { label: string; time: number }>();
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  for (let i = 0; i < 7; i++) {
    days.set(short.format(date), { label: dayWords(date.getTime(), now), time: date.getTime() });
    date.setDate(date.getDate() - 1);
  }
  return days;
}

/** A sheet has a dated last reading but its older labels omit the year. Only relabel the recent end of the series. */
function lineDays(reading: AreaReading, points: readonly { date: string }[], days: ReturnType<typeof recentDays>) {
  const labels = reading.series.map((_, i) => points[i]?.date ?? "");
  const latest = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(reading.date) ? reading.date + "T00:00:00" : reading.date);
  let upper = Number.isFinite(latest) ? latest : Infinity;
  for (let i = labels.length - 1; i >= 0; i--) {
    const date = labels[i]!.replace(/, \d{1,2} [AP]M$/, "");
    if (!date) continue;
    const day = days.get(date);
    if (!day || day.time > upper) break;
    if (i === 0 && reading.start && reading.start.at < day.time - 86_400_000) break;
    labels[i] = day.label;
    upper = day.time;
  }
  return labels;
}

interface AreaInputs {
  seats: readonly Seat[];
  notes: readonly ListNote[];
  readingOf: (seat: Seat) => AreaReading | undefined;
  checkIns: readonly ReadCheckIn[];
  now: number;
}

export function appAreas({ seats, notes, readingOf, checkIns, now }: AreaInputs): AppArea[] {
  const byPath = new Map(notes.map((note) => [note.path, note]));
  const days = recentDays(now);
  return seats.map((seat) => {
    const { folder } = seat;
    const reading = readingOf(seat);
    const headline = headlineOf(seat, reading, now);
    let number: AppArea["number"] = null;
    let line: AppArea["line"] = null;
    let part = 0.55;
    let judged: JudgedReading[] = [];
    if (reading?.status === "ok" && headline?.value) {
      const target = headline.proposed ? null : seat.metrics[0]?.target ?? null;
      number = { value: headline.value, aim: target === null ? "" : headline.goal };
      part = Math.max(0.1, alongOf(headline.value, target, now) ?? part);
      const points = headline.points;
      judged = points.length
        ? points.map(({ value, date }) => ({ good: verdictOf(value, target, reading.start ?? null, now)?.good ?? null, when: date }))
        : [{ good: headline.verdict?.good ?? null, when: headline.date }];
      if (reading.series.length >= 2) {
        line = {
          values: reading.series,
          goal: target === null ? null : reading.limit,
          days: lineDays(reading, points, days),
        };
      }
    }
    const weeks = roundsOf(folder, checkIns, now);
    return {
      folder, name: areaTitle(seat.name), good: text(byPath.get(seat.about.target)?.properties.good),
      number, line, part, standing: sinceWords(standingOf(folder, judged, checkIns, now), now),
      weeks, ...roundWords(folder, checkIns, weeks.length),
    };
  });
}

export function saidAbout(area: string, checkIns: readonly ReadCheckIn[]): Answer[] {
  return checkIns.flatMap(({ answers }) => answers.filter((answer) => answer.area === area)).sort((a, b) => b.at - a.at);
}

function asksMe(checkIn: CheckIn, me: string) {
  return !checkIn.paused && isAsked(checkIn, me, [], null);
}

export interface FlowItem extends CheckInItem {
  readonly from: ReadCheckIn;
}

export function flowItems(checkIns: readonly ReadCheckIn[], areas: readonly AppArea[], me: string, now: number): FlowItem[] {
  const byFolder = new Map(areas.map((area) => [area.folder, area]));
  const items: FlowItem[] = [];
  for (const from of checkIns) {
    const { checkIn, answers } = from;
    if (!asksMe(checkIn, me)) continue;
    for (const folder of stillToAnswer(checkIn, answers, me, now)) {
      const area = byFolder.get(folder);
      if (!area) continue;
      const last = answers.filter((answer) => answer.area === folder && answer.at <= now).at(-1) ?? null;
      items.push({ id: `${checkIn.folder}:${folder}`, area, questions: checkIn.questions, last, from });
    }
  }
  return items;
}

export function isAskedAnything(checkIns: readonly ReadCheckIn[], me: string): boolean {
  return checkIns.some(({ checkIn }) => asksMe(checkIn, me));
}

export function nextWords(checkIns: readonly ReadCheckIn[], me: string, now: number): string {
  let soonest: { next: number; timeZone: string } | null = null;
  for (const { checkIn } of checkIns) {
    if (!asksMe(checkIn, me)) continue;
    const { next } = roundAt(checkIn, now);
    if (!soonest || next < soonest.next) soonest = { next, timeZone: checkIn.timeZone };
  }
  return soonest ? dayWords(soonest.next, now, soonest.timeZone) : "";
}

export function quickCheckIn(area: string, checkIns: readonly ReadCheckIn[], me: string): ReadCheckIn | null {
  return checkIns.find(({ checkIn }) => asksMe(checkIn, me) && checkIn.areas.includes(area)
    && checkIn.questions.some((q) => q.name === "standing")
    && checkIn.questions.every((q) => q.name === "standing" || !q.required)) ?? null;
}

export function quickValues(from: ReadCheckIn, area: string, standing: "Good" | "Slipping", words: string): FormSubmission["values"] | Problem {
  const field = from.checkIn.questions.find((q) => q.type === "text" || q.type === "line");
  if (!words.trim()) return valuesOf(from, area, { standing });
  if (!field) return { problem: "This check-in has no question for your words. Add one or send just how it’s going." };
  return valuesOf(from, area, { standing, [field.name]: words.trim() });
}

export function valuesOf(from: ReadCheckIn, area: string, values: Readonly<Record<string, string>>): FormSubmission["values"] {
  const fields = Object.entries(values).filter(([name]) => name !== "area").map(([field, value]) => ({ field, value }));
  if (from.checkIn.areas.length > 1) fields.unshift({ field: "area", value: area });
  return fields;
}

export function newArea(root: string, name: string, good: string, seats: readonly Seat[], notes: readonly ListNote[]):
  { target: string; changes: Change[] } | Problem {
  const title = name.trim();
  if (!title) return { problem: "Give the area a name." };
  if (!/[a-z0-9]/i.test(title)) return { problem: "Use a letter or a number in the name." };
  const slug = cardSlug(title);
  if (seats.some((seat) => cardSlug(seat.name) === slug || cardSlug(areaTitle(seat.name)) === slug)) {
    return { problem: `There is an area called ${title} already.` };
  }
  const folder = inside(root) + slug;
  if (!isArea(folder, root, notes)) return { problem: "That folder is reserved. Give the area another name." };
  if (notes.some((note) => note.path === folder || note.path.startsWith(inside(folder)))) {
    return { problem: `${folder} already exists.` };
  }
  const changes: Change[] = [[AREA_KEY, "true"]];
  if (good.trim()) changes.push(["good", good.trim()]);
  return { target: inside(folder) + ABOUT_NOTE, changes };
}

/** Everything in the data folder is as open as that folder, so a check-in there would tell its readers about a closed area. */
export function tooOpenFor(area: string, data: string | undefined): boolean {
  return area !== "team" && data !== "private" && area !== data;
}

interface NewCheckIn {
  dataFolder: string;
  area: Pick<AppArea, "name" | "folder">;
  me: string;
  timeZone: string;
  taken: readonly string[];
}

export function newCheckIn({ dataFolder, area, me, timeZone, taken }: NewCheckIn): { path: string; text: string } {
  const title = `${area.name.trim()} check-in`;
  const slug = cardSlug(title);
  const prefix = inside(dataFolder) + slug;
  const used = new Set(taken);
  let folder = prefix;
  for (let n = 2; used.has(folder); n++) folder = `${prefix}-${n}`;
  const responses = `${folder}/answers.csv`;
  const block = renderFormBlock({
    id: folder.slice(inside(dataFolder).length, inside(dataFolder).length + 40),
    responses, layout: "table", submit: "member",
    fields: [
      { name: "standing", type: "select", ask: "How’s it going?", options: ["Good", "Slipping"], required: true },
      { name: "happening", type: "text", ask: "What’s happening?", max: 600 },
    ],
  });
  if ("error" in block && block.error !== undefined) throw new Error(block.error);
  const handle = "@" + me.trim().replace(/^@+/, "");
  const note = [
    "---", `title: ${JSON.stringify(title)}`, "source: check-in",
    "areas:", `  - ${JSON.stringify(area.folder)}`,
    "every: week", "on: Monday", 'at: "9:00 AM"', `timezone: ${timeZone}`,
    "asks:", `  - ${JSON.stringify(handle)}`, "---", "",
    "A short look at how it’s going.", "", block.text, "", `![[${responses}]]`, "",
  ];
  return { path: inside(folder) + ABOUT_NOTE, text: note.join("\n") };
}

function columnName(ask: string, config: FormConfig): string {
  const used = new Set(config.fields.map((field) => field.name));
  const name = ask.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (FIELD_NAME_RE.test(name) && !used.has(name) && !RESERVED_FIELD_NAMES.has(name) &&
      name !== "standing" && name !== "area" && !isSecretFieldName(name)) return name;
  let free = "question";
  for (let n = 2; used.has(free); n++) free = `question_${n}`;
  return free;
}

interface QuestionToAdd {
  readonly ask: string;
  readonly type: "line" | "number" | "checkbox";
}

/** Keep even comments, other blocks and the author's spelling of the old fields. Only the new field is rendered. */
export function withQuestion(note: string, question: QuestionToAdd): { text: string } | Problem {
  const form = firstForm(note);
  if (!form?.config) return { problem: form?.error ?? "There is no form to add the question to." };
  const { config } = form;
  const ask = question.ask.trim();
  const name = columnName(ask, config);
  const field = { name, ask, type: question.type, ...(question.type === "line" ? { max: MAX_LINE_CAP } : {}) };
  const block = renderFormBlock({ ...config, fields: [field] });
  if (!block.text) return { problem: ("error" in block && block.error) || "The question couldn’t be written." };
  const entry = block.text.split("\n").find((line: string) => /^\s+-\s/.test(line));
  if (!entry) return { problem: "The question couldn’t be written." };

  // The parser counts lines from one. Its opening line therefore indexes the first line inside the fence.
  const lines = note.split("\n");
  let index = form.line;
  let count = 0;
  while (index < lines.length && count < config.fields.length) {
    if (/^\s+-\s/.test(lines[index]!)) count++;
    index++;
  }
  lines.splice(index, 0, entry + (lines[index - 1]?.endsWith("\r") ? "\r" : ""));
  const changed = lines.join("\n");
  const check = firstForm(changed);
  const fields = check?.config?.fields;
  if (!fields || fields.length !== config.fields.length + 1 || fields.at(-1)?.name !== name || fields.at(-1)?.ask !== ask) {
    return { problem: check?.error ?? "The question couldn’t be added." };
  }
  return { text: changed };
}

export function addedEdit(seat: Seat, name: string, target: string | null): SeatEdit {
  const metrics = [...seat.metrics];
  const index = metrics.findIndex((metric) => metricKey(metric.name) === metricKey(name));
  if (index === -1) metrics.push({ name: name.trim(), target });
  else metrics[index] = { name: metrics[index]!.name, target: target ?? metrics[index]!.target };
  return { owner: seat.ownOwner, delegate: seat.delegate, modes: seat.modes, approvals: seat.approvals, metrics };
}

export function introOf(note: string): string {
  const body = note.replace(/\r\n/g, "\n").replace(/^---[ \t]*\n(?:[\s\S]*?\n)?---[ \t]*(?:\n|$)/, "").trimStart();
  return body.replace(/^#[ \t]+.*(?:\n|$)/, "").split(/^[ \t]{0,3}(?:`{3,}|~{3,})/m, 1)[0]!.trim();
}

/**
 * What a bot is working on, as its Activity tab draws it (SUPA-367): the work list its orchestrator keeps
 * (`texContract/workList.cjs`), sorted so what waits on a person comes first, with the words for each state and what a
 * person can do to it. Pure.
 *
 * `say` and `options` are read beside the contract's fields: the question an item waits with and the answers it offers,
 * or what a finished one made. An item that sends neither is drawn without them.
 */

import { workListOf, type WorkThread } from "@context/shared/src/texContract/workList.cjs";
import type { StatusTone } from "../../../../design/components/StatusWords";
import { timeLabel } from "../../mail/model";

export interface WorkItem extends WorkThread {
  readonly say: string | null;
  readonly options: readonly string[];
}

/** What a person does to one item: `answer` carries their words. */
export type WorkAct = { readonly do: "stop" | "restart" | "approve" } | { readonly do: "answer"; readonly text: string };

const MAX_SAY = 1_000;
const MAX_OPTIONS = 4;
const MAX_OPTION = 80;
// eslint-disable-next-line no-control-regex
const line = (value: unknown, most: number) => (typeof value === "string" ? value.replace(/[\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, most).trim() : "");

const ORDER: readonly WorkThread["state"][] = ["waiting", "review", "working", "failed", "done"];

/** An offered answer goes back word for word, so one that is not whole and on one line is left out, never cut to fit. */
const offered = (each: unknown): each is string => typeof each === "string" && each !== "" && line(each, MAX_OPTION) === each;

/** The gateway's answer as items, what needs a person first, then the newest; null for anything that is not a work list. */
export function workItemsOf(body: unknown): WorkItem[] | null {
  const raw = body !== null && typeof body === "object" ? (body as { threads?: unknown }).threads : undefined;
  if (!Array.isArray(raw)) return null;
  const extras = new Map<unknown, Record<string, unknown>>();
  for (const each of raw) if (each !== null && typeof each === "object" && !extras.has((each as { id?: unknown }).id)) extras.set((each as { id?: unknown }).id, each as Record<string, unknown>);
  return workListOf({ threads: raw })
    .threads.map((thread) => {
      const extra = extras.get(thread.id);
      const options = Array.isArray(extra?.options) ? extra.options.filter(offered) : [];
      return { ...thread, say: line(extra?.say, MAX_SAY) || null, options: [...new Set(options)].slice(0, MAX_OPTIONS) };
    })
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || b.lastProgressAt - a.lastProgressAt);
}

/** Whether somebody stopped it, rather than it failing. */
export const wasStopped = (item: WorkItem) => item.state === "failed" && item.reason === "killed-stopped";

export function workStatus(item: WorkItem): { tone: StatusTone; words: string } {
  if (item.state === "waiting") return { tone: "waiting", words: "Waiting on you" };
  if (item.state === "review") return { tone: "waiting", words: "Ready to check" };
  if (item.state === "working") return { tone: "track", words: "Working" };
  if (item.state === "done") return { tone: "done", words: "Done" };
  return wasStopped(item) ? { tone: "quiet", words: "Stopped" } : { tone: "blocked", words: "Didn't finish" };
}

/** The one fact under its name: when it asked, started or ended. */
export function workFact(item: WorkItem, now: number): string {
  const [word, at] =
    item.state === "waiting" ? ["Asked", item.lastProgressAt] : item.state === "working" ? ["Started", item.startedAt] : [item.state === "failed" ? "Ended" : "Finished", item.endedAt ?? item.lastProgressAt];
  return at > 0 ? `${word} ${timeLabel(new Date(at).toISOString(), now)}` : "";
}

/** "2 waiting on you, 1 working": the line over the list, naming only what there is. */
export function workSummary(items: readonly WorkItem[]): string {
  const count = (test: (item: WorkItem) => boolean) => items.filter(test).length;
  const parts: [number, string][] = [
    [count((each) => each.state === "waiting" || each.state === "review"), "waiting on you"],
    [count((each) => each.state === "working"), "working"],
    [count((each) => each.state === "failed" && !wasStopped(each)), "didn't finish"],
    [count(wasStopped), "stopped"],
    [count((each) => each.state === "done"), "done"],
  ];
  return parts.filter(([many]) => many > 0).map(([many, words]) => `${many} ${words}`).join(", ");
}

/** The pull request it opened, as a link; the contract already refused anything that is not `owner/repo#12`. */
export function pullLink(pr: string | null): { label: string; url: string } | null {
  const match = pr === null ? null : /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(pr);
  return match === null ? null : { label: `${match[2]} #${match[3]}`, url: `https://github.com/${match[1]}/${match[2]}/pull/${match[3]}` };
}

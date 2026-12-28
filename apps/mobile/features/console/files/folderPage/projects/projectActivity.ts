import { useEffect, useState } from "react";
import type { BotRunIO } from "../areas/useBotRunIO";
import type { WorkItem } from "../areas/botWork";
import type { FolderItem } from "../model";
import { cardSlug } from "../areas/seat";
import { lifecycleAt } from "./lifecycle";
import { assigneeOf } from "../taskProps";

type Thread = Pick<WorkItem, "task" | "state" | "lastProgressAt" | "endedAt">;
type Snapshot = { at: number; threads: Thread[] };
type Read = BotRunIO["work"];
const POLL = 30000;
const RECENT = 5 * 60000;
const botOf = (item: FolderItem) => (assigneeOf(item.properties) ? cardSlug(assigneeOf(item.properties)!) : "");
const closed = (item: FolderItem) => /^(finished|done|closed|completed)$/i.test(item.status) || item.projectWork?.stage === "Finished";

export function activityOf(item: FolderItem, snapshot: Snapshot | undefined, now: number) {
  if (closed(item)) return "Finished";
  if (!snapshot || now - snapshot.at > POLL * 2 || now < snapshot.at) return "Unknown";
  const prefix = item.path.replace(/\/$/, "");
  const open = snapshot.threads.filter((t) => t.state === "working" && t.endedAt == null);
  const matched = open.filter(
    (t) =>
      t.task === prefix ||
      (item.kind === "folder"
        ? t.task === prefix + "/about.md" || t.task === prefix + "/lifecycle.csv"
        : t.task === prefix.replace(/\.md$/, ".lifecycle.csv")),
  );
  if (matched.some((t) => t.lastProgressAt > 0 && t.lastProgressAt <= now && now - t.lastProgressAt <= RECENT)) return "Working";
  if (matched.length) return matched.some((t) => t.lastProgressAt <= 0 || t.lastProgressAt > now) ? "Unknown" : "Quiet";
  return open.some((t) => !t.task || (item.kind === "folder" && t.task.startsWith(prefix + "/"))) ? "Unknown" : "Idle";
}

// Check both Eastern offsets against the calendar. No guessing at a repeated hour.
function easternStart(value: string) {
  const wall = value.toUpperCase().replace(/ 0(\d):/, " $1:").replace(/\s+/g, " ");
  const [date, time, half] = wall.split(" ");
  const [hour, minute] = time!.split(":").map(Number);
  const utc = Date.parse(date + "T00:00:00Z") + ((hour! % 12 + (half === "PM" ? 12 : 0)) * 60 + minute!) * 60000;
  if (!Number.isFinite(utc)) return NaN;
  const hits = [utc + 4*3600000, utc + 5*3600000].filter(at => lifecycleAt(new Date(at)).replace(/\s+/g," ") === wall);
  return hits.length === 1 ? hits[0]! : NaN;
}

export type StepClock = { step: string; estimate: number; at: string; active: boolean };
export function stepTime(clocks: readonly StepClock[] | undefined, now: number) {
  if (!clocks?.length) return null;
  // Parallel checks are separate budgets. Surface the most overdue one.
  return clocks
    .map((clock) => {
      const start = !clock.active
        ? NaN
        : /^\d{4}-\d{2}-\d{2} (?:0?[1-9]|1[0-2]):[0-5]\d [AP]M ET$/i.test(clock.at)
          ? easternStart(clock.at)
          : /T\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(clock.at)
            ? Date.parse(clock.at)
            : NaN;
      const minutes = start <= now ? (now - start) / 60000 : null;
      const budget = Number.isFinite(clock.estimate) && clock.estimate > 0 ? clock.estimate : null;
      const ratio = minutes !== null && budget !== null ? minutes / budget : null;
      const used = minutes === null ? (clock.active ? "Unknown" : "—") : minutes < 1 ? "<1m" : (ratio !== null && ratio > 2 && Math.floor(minutes) <= 2 * budget! ? ">" : "") + Math.floor(minutes) + "m";
      const label = used + " / " + (budget === null ? "Unset" : budget + "m");
      return { label, ratio, over: ratio !== null && ratio > 2, step: clocks.length > 1 ? clock.step : "" };
    })
    .sort((a, b) => (b.ratio ?? -1) - (a.ratio ?? -1))[0]!;
}

/** One read per assignee, shared across all priorities. Keep only activity facts. */
export function useProjectActivity(items: readonly FolderItem[], read: Read) {
  const key = [
    ...new Set(
      items
        .filter((item) => !closed(item))
        .map(botOf)
        .filter(Boolean),
    ),
  ]
    .sort()
    .join("\n");
  const [now, tick] = useState(Date.now);
  const [cache, setCache] = useState<{ read: Read; key: string; data: Map<string, Snapshot> }>();
  useEffect(() => {
    if (!items.length) return;
    let live = true;
    let busy = false;
    const poll = () => {
      tick(Date.now());
      if (busy || !read || !key || (typeof document !== "undefined" && document.hidden)) return;
      busy = true;
      const queue = key.split("\n");
      async function next() {
        while (live && queue.length) {
          const bot = queue.shift()!;

          const at = Date.now();
          try {
            const result = await read!(bot);
            if (live && result && "items" in result) {
              const threads = result.items.map(({ task, state, lastProgressAt, endedAt }) => ({ task, state, lastProgressAt, endedAt }));
              tick(Date.now());
              setCache((old) => ({ read, key, data: new Map(old?.read === read && old?.key === key ? old.data : []).set(bot, { at, threads }) }));
            }
          } catch {
            /* Reports expire after two missed polls. */
          }
        }
      }
      void Promise.all([next(), next(), next()]).finally(() => {
        busy = false;
      });
    };
    poll();
    const timer = setInterval(poll, POLL);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [key, read, items.length]);
  return (item: FolderItem) => ({
    activity: activityOf(item, cache && cache.read === read && cache.key === key ? cache.data.get(botOf(item)) : undefined, now),
    timing: stepTime(item.projectWork?.clocks, now),
  });
}

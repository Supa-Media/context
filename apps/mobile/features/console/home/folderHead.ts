import { parentPath } from "../files/paths";
import { clientOf, relativeWhen, rowText, targetOf, type ActivityEntry } from "../activity/activity";
import { unboundName } from "../faces/botIdentity";

/**
 * What the phone's folder page says under its title (board 07 of the Home
 * artboards the owner approved on 2026-09-30): what the folder holds, who has
 * been in it this week, and its latest change in one line.
 *
 * Built from the workspace's activity (`activity.md`, already read through the
 * privacy filter) and the device's copy of the tree, so it asks nothing new of
 * the server and names nothing the reader could not already see.
 */

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const FACES = 3;

export interface FolderActor {
  key: string;
  /** "@ada" for a person, "@ada (unbound)" for a connection of theirs bound as no bot, a bot's own name; never an app's. */
  name: string | null;
  /** A bot (or Tex), drawn as its own picture or initial (`AgentIdentityFace`), never a robot (Seyi, 2026-12-05). */
  agent: boolean;
  /** A login bound as a bot is that bot: its own name and picture, not the app's (`activity.bot`). */
  bot?: string;
}

export interface FolderLatest {
  /** "@ada revised Acme brief", the sentence the activity list uses. */
  text: string;
  /** "2h", "Mon", "12 Sep". */
  when: string;
  /** What the line opens, when the change left something to open. */
  path: string | null;
  actor: FolderActor;
}

/** A path inside a folder, never a sibling that only shares its name's start. */
export function isInside(path: string, folder: string): boolean {
  return folder === "" || path.startsWith(`${folder}/`);
}

const isPlumbing = (path: string) => path.split("/").some((segment) => segment.startsWith("."));

function actorOf(entry: ActivityEntry): FolderActor {
  const via = clientOf(entry.via);
  if (typeof entry.bot === "string" && entry.bot !== "") return { key: `bot:${entry.bot.toLowerCase()}`, name: entry.bot, agent: true, bot: entry.bot };
  // Tex is its own bot; any other connection bound as no bot is an agent on its person's grant, "@ada (unbound)", drawn
  // with their face faded in a dashed ring: never the app it came through, and never "@ada", which is the person's own
  // hand (Seyi, 2026-12-05: "I'm not an agent").
  if (via === "Tex") return { key: "agent:tex", name: "Tex", agent: true };
  if (via && entry.by) return { key: `unbound:${entry.by}`, name: unboundName(entry.by), agent: true };
  if (via) return { key: `agent::${via}`, name: "An agent", agent: true };
  return { key: `person:${entry.by ?? ""}`, name: entry.by, agent: false };
}

/** The latest change's sentence, its unbound agent named as its face is: "@ada (unbound) revised brief". */
function latestText(entry: ActivityEntry): string {
  const title = rowText(entry).title;
  const actor = actorOf(entry);
  if (!actor.key.startsWith("unbound:") || !entry.by || !title.startsWith(`${entry.by} `)) return title;
  return `${actor.name}${title.slice(entry.by.length)}`;
}

export function folderActivity(
  entries: readonly ActivityEntry[],
  folder: string,
  now: number,
): { latest: FolderLatest | null; actors: FolderActor[] } {
  const here = entries
    .filter((entry) => entry.paths.some((path) => isInside(path, folder)))
    .map((entry) => ({ entry, at: Date.parse(entry.at) }))
    .filter(({ at }) => Number.isFinite(at))
    .sort((a, b) => b.at - a.at);
  const newest = here[0]?.entry;
  const actors: FolderActor[] = [];
  for (const { entry, at } of here) {
    if (now - at > WEEK_MS || actors.length === FACES) break;
    const actor = actorOf(entry);
    if (!actors.some((seen) => seen.key === actor.key)) actors.push(actor);
  }
  return {
    latest:
      newest === undefined
        ? null
        : { text: latestText(newest), when: relativeWhen(newest.at, now), path: targetOf(newest), actor: actorOf(newest) },
    actors,
  };
}

/** What a folder holds, counted all the way down, as Home counts it. */
export function folderCounts(
  notes: readonly string[],
  folders: readonly string[],
  folder: string,
): { notes: number; folders: number } {
  return folderCounter(notes, folders)(folder);
}

type Counter = (folder: string) => { notes: number; folders: number };

const counters = new WeakMap<readonly string[], { folders: readonly string[]; counter: Counter }>();

/** Every folder's counts from one walk of the paths, which a page with a row for each folder asks for together. */
export function folderCounter(notes: readonly string[], folders: readonly string[]): Counter {
  const made = counters.get(notes);
  if (made !== undefined && made.folders === folders) return made.counter;
  let counts: Map<string, { notes: number; folders: number }> | null = null;
  const counter: Counter = (folder) => {
    counts ??= countAll(notes, folders);
    return counts.get(folder) ?? { notes: 0, folders: 0 };
  };
  counters.set(notes, { folders, counter });
  return counter;
}

function countAll(notes: readonly string[], folders: readonly string[]): Map<string, { notes: number; folders: number }> {
  const counts = new Map<string, { notes: number; folders: number }>();
  /** Add to `folder` and every folder above it, the top included. */
  const add = (folder: string, key: "notes" | "folders", by: number) => {
    for (let at = folder; ; at = parentPath(at)) {
      const held = counts.get(at) ?? { notes: 0, folders: 0 };
      held[key] += by;
      counts.set(at, held);
      if (at === "") return;
    }
  };
  // Notes come folder by folder, so each folder is walked up once for all of its own.
  const direct = new Map<string, number>();
  for (const path of notes) {
    if (path.startsWith(".") || path.includes("/.")) continue;
    const folder = parentPath(path);
    direct.set(folder, (direct.get(folder) ?? 0) + 1);
  }
  for (const [folder, held] of direct) add(folder, "notes", held);
  for (const folder of folders) if (folder !== "" && !isPlumbing(folder)) add(parentPath(folder), "folders", 1);
  return counts;
}

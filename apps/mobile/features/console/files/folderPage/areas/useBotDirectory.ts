import { useEffect, useMemo, useRef, useState } from "react";
import type { FileEntry } from "../../types";
import type { FolderPageHost } from "../useFolderPage";
import type { ListNote } from "../../listBlock/model";
import { readFolder } from "../pageCache";
import { areaTitle, BOTS_FOLDER } from "./seat";
import { cardsHere, directoryRows, ownerFolder, viewer } from "./botDirectory";
import { addBotAnswered, addBotAsked, askToAddBot } from "./addBotMemory";

type Info = { cards: readonly ListNote[]; me?: string | undefined; direct?: boolean };
type Scope = { source: FolderPageHost["source"]; workspace: string; folder: string; root: string; checkFront: boolean };
type Result = { scope: Scope; info: Info | null };
const NONE: readonly ListNote[] = [];

/** Direct links to bot pages still open the full editor. A folder with a normal front note is an owner folder. */
async function directory(scope: Scope, current: () => boolean): Promise<Info> {
  const { folder, root, source, checkFront } = scope;
  const query = source.queryNotes!;
  if (checkFront) {
    const front = await directoryRows(query, BOTS_FOLDER, ["bot", "kind"], current);
    if (cardsHere(root, BOTS_FOLDER, front).some(row => row.path === folder + "/about.md")) return { direct: true, cards: NONE };
  }
  const [rows, me] = await Promise.all([directoryRows(query, folder, undefined, current), viewer(source)]);
  return { cards: cardsHere(root, folder, rows), me };
}

/** A selected bot needs its own mail and area assignments. Only Add needs other owners' names for uniqueness. */
async function details(scope: Scope, path: string | null, cards: readonly ListNote[]) {
  const { source, root } = scope;
  const folders = [root, path === null ? BOTS_FOLDER : path.slice(0, -"/about.md".length)];
  const reads = await Promise.all(folders.map(folder => readFolder(source, folder, true)));
  if (reads.some(read => !read.complete)) throw new Error("Incomplete bot details");
  const notes = new Map(reads.flatMap(read => read.notes).map(note => [note.path, note]));
  if (path !== null) {
    const selected = notes.get(path);
    const seen = cards.find(card => card.path === path);
    if (!seen || !selected || (selected.noteId && selected.noteId !== seen.noteId)) throw new Error("Bot changed");
  }
  return [...notes.values()];
}

export type BotDirectory = NonNullable<ReturnType<typeof useBotDirectory>>;

export function useBotDirectory(
  host: FolderPageHost | undefined, root: string, folder: string, rows: readonly FileEntry[],
  loading: boolean, front: string | null, open: (path: string) => void,
) {
  const home = folder === BOTS_FOLDER;
  const source = host?.source;
  const workspace = host?.workspaceId;
  const checkFront = !home && front !== null;
  const scope = useMemo<Scope | null>(() =>
    source?.queryNotes && workspace !== undefined && (home || /^bots\/[^/]+$/.test(folder))
      ? { source, workspace, folder, root, checkFront } : null,
  [source, workspace, home, folder, root, checkFront]);
  const [result, setResult] = useState<Result>();
  const [extra, setExtra] = useState<{ scope: Scope; notes: readonly ListNote[]; path: string | null }>();
  const [round, setRound] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const request = useRef(0);
  const busy = useRef(false);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    setProblem(null);
    setExtra(undefined);
    setWaiting(false);
    busy.current = false;
    setResult(undefined);
    if (scope === null || loading) return;
    let version = 0;
    const read = () => {
      const id = ++version;
      const current = () => id === version;
      void directory(scope, current).then(info => {
        if (current()) setResult({ scope, info });
      }, () => {
        if (!current()) return;
        request.current++;
        busy.current = false;
        setWaiting(false);
        setResult({ scope, info: null });
        setExtra(undefined);
      });
    };
    read();
    const stop = scope.source.subscribe?.(read);
    return () => { version++; request.current++; stop?.(); };
  }, [scope, loading, round]);

  const info = result?.scope === scope && !loading ? result.info : undefined;
  const cards = info?.cards ?? NONE;
  const ready = !!info && !info.direct;
  const own = ownerFolder(info?.me);
  const mine = own === folder;
  const more = ready && extra?.scope === scope ? extra : undefined;
  const notes = useMemo(() => {
    if (!more) return cards;
    const merged = new Map(more.notes.map(note => [note.path, note]));
    for (const card of cards) {
      const full = merged.get(card.path);
      if (full?.noteId && full.noteId !== card.noteId) merged.set(card.path, card);
      else merged.set(card.path, { ...full, ...card, properties: { ...full?.properties, ...card.properties } });
    }
    return [...merged.values()];
  }, [cards, more]);
  const folders = home ? rows.filter(row => row.kind === "folder" && /^bots\/[^/]+$/.test(row.path) && !cards.some(card => card.path === row.path + "/about.md")) : [];
  const retry = () => setRound(n => n + 1);
  const run = async (task: () => Promise<() => void>) => {
    if (busy.current) return;
    busy.current = true;
    const id = ++request.current;
    setProblem(null);
    setWaiting(true);
    try {
      const finish = await task();
      if (id === request.current) finish();
    } catch {
      if (id === request.current) setProblem("Couldn’t open that. Try again.");
    } finally {
      if (id === request.current) { busy.current = false; setWaiting(false); }
    }
  };

  const prepare = (path: string | null, next: () => void) => {
    if (!ready || !scope || (path === null && !mine)) return;
    void run(async () => {
      const notes = await details(scope, path, cards);
      return () => { setExtra({ scope, notes, path }); next(); };
    });
  };
  const canWrite = ready && !!host?.tasks && !!source?.setProperty && !!own;
  const exists = folders.some(row => row.path === own);
  const tasks = host?.tasks;
  const create = !home || !canWrite || !scope || !own || (!exists && !tasks?.io.makeFolder) ? undefined : () => {
    void run(async () => {
      if (cards.some(card => card.path === own + "/about.md")) throw new Error("Already a bot");
      if (!exists) await tasks!.io.makeFolder!(own);
      return () => {
        if (!exists) tasks!.refresh([BOTS_FOLDER, own]);
        askToAddBot(scope.workspace, own);
        open(own);
      };
    });
  };
  // Agent Mail uses the same entry point. Visiting Bots alone never creates a folder.
  useEffect(() => {
    if (!home || !ready || !addBotAsked(workspace)) return;
    addBotAnswered();
    create?.();
  }, [home, ready, workspace, create]);

  if (!scope || info?.direct) return undefined;
  return {
    folder, home, mine, cards, folders, notes, me: info?.me, prepare, create, problem, retry, waiting,
    ready, failed: info === null, inspecting: more?.path != null, canWrite,
    title: home ? "Bots" : areaTitle(folder.slice(BOTS_FOLDER.length + 1)) + "’s bots",
  };
}

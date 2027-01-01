import { handleOf } from "@context/shared/src/botFolders.cjs";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FileEntry } from "../../types";
import type { FolderPageHost } from "../useFolderPage";
import type { ListNote } from "../../listBlock/model";
import { readFolder } from "../pageCache";
import { isReadCancelled } from "../../folderReadQueue";
import { BOTS_FOLDER } from "../cards";
import { areaTitle } from "../noteLines";
import { cardsHere, directoryRows, ownerFolder } from "./botDirectory";
import { useLinkedEnvironment } from "./linkedEnvironment";
import { addBotAnswered, addBotAsked, askToAddBot } from "./addBotMemory";

type Info = { cards: readonly ListNote[]; linked?: readonly ListNote[]; direct?: boolean };
type Scope = { source: FolderPageHost["source"]; workspace: string; folder: string; root: string; checkFront: boolean; linked: string | null; me: string | undefined };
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
  const rows = await directoryRows(query, folder, undefined, current);
  const linked = scope.linked ? cardsHere(root, scope.linked, await directoryRows(query, scope.linked, undefined, current)) : NONE;
  return { cards: cardsHere(root, folder, rows), linked };
}

/** A selected bot needs its own mail and area assignments. Both Add and area assignments need all visible names to disambiguate namesakes. */
async function details(scope: Scope, path: string | null, cards: readonly ListNote[]) {
  const { source, root } = scope;
  const folders = [root, BOTS_FOLDER];
  if (path !== null) folders.push(path.slice(0, -"/about.md".length));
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
  const me = handleOf(host?.botOwnerHandle) || undefined;
  const link = useLinkedEnvironment();
  const linked = home && link ? ownerFolder(me) : null;
  const scope = useMemo<Scope | null>(() =>
    source?.queryNotes && workspace !== undefined && (home || /^bots\/[^/]+$/.test(folder))
      ? { source, workspace, folder, root, checkFront, linked, me } : null,
  [source, workspace, home, folder, root, checkFront, linked, me]);
  const [result, setResult] = useState<Result>();
  const [extra, setExtra] = useState<{ scope: Scope; notes: readonly ListNote[]; path: string | null }>();
  const [round, setRound] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const request = useRef(0);
  // A notification invalidates even an opening that is still waiting for its area or mail reads.
  // Only the exact directory snapshot that started the opening can publish that panel.
  const latest = useRef<Info | null>(null);
  const active = useRef<{ path: string | null; id: string | undefined } | null>(null);
  const release = useCallback(() => { active.current = null; setExtra(undefined); }, []);
  const busy = useRef(false);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    setProblem(null);
    active.current = null;
    setExtra(undefined);
    setWaiting(false);
    busy.current = false;
    latest.current = null;
    setResult(undefined);
    if (scope === null || loading) return;
    let version = 0;
    const read = () => {
      latest.current = null;
      const id = ++version;
      const current = () => id === version;
      void directory(scope, current).then(async info => {
        if (!current()) return;
        const held = active.current;
        if (held) {
          if (held.path !== null && !info.cards.some(card => card.path === held.path && card.noteId === held.id)) throw new Error("Bot changed");
          const notes = await details(scope, held.path, info.cards);
          if (!current()) return;
          if (held === active.current) setExtra({ scope, notes, path: held.path });
        }
        latest.current = info;
        setResult({ scope, info });
      }).catch((error: unknown) => {
        if (!current()) return;
        if (isReadCancelled(error)) return;
        request.current++;
        active.current = null;
        busy.current = false;
        setWaiting(false);
        // With no connection the directory can't be asked, so the page draws the cards this device kept instead.
        setResult({ scope, info: scope.source.isOffline?.() ? { direct: true, cards: NONE } : null });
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
  const own = ownerFolder(me);
  const mine = own === folder;
  const more = ready && extra?.scope === scope ? extra : undefined;
  const notes = more?.notes ?? cards;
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
    } catch (error) {
      if (id === request.current && !isReadCancelled(error)) setProblem("Couldn’t open that. Try again.");
    } finally {
      if (id === request.current) { busy.current = false; setWaiting(false); }
    }
  };

  const prepare = (path: string | null, next: () => void) => {
    if (!ready || !scope || (path === null && !mine)) return;
    void run(async () => {
      const notes = await details(scope, path, cards);
      return () => {
        if (latest.current !== info) throw new Error("Directory changed");
        active.current = { path, id: cards.find(card => card.path === path)?.noteId };
        setExtra({ scope, notes, path });
        next();
      };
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
    if (!home || !ready || !me || !addBotAsked(workspace)) return;
    addBotAnswered();
    create?.();
  }, [home, ready, me, workspace, create]);

  if (!scope || info?.direct) return undefined;
  return {
    folder, home, mine, cards, folders, notes, me, linkedCards: info?.linked, release, prepare, create, problem, retry, waiting,
    ready, failed: info === null, inspecting: more?.path != null, canWrite,
    title: home ? "Bots" : areaTitle(folder.slice(BOTS_FOLDER.length + 1)) + "’s bots",
  };
}

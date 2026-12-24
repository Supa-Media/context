/** One bot's settings beside its chat, from its card, the runner and its saved webhook: what the Bots page reads. */

import { useQuery } from "convex/react";
import { useEffect, useMemo, useState } from "react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { runtimeLabel } from "@context/shared/src/botPresence.cjs";
import { botHealth, cardPresence } from "../../files/folderPage/areas/botHealth";
import { botsOf } from "../../files/folderPage/areas/bots";
import { environmentFolderOf, environmentsIn } from "../../files/folderPage/areas/environments";
import { harnessWords, runOfCard } from "../../files/folderPage/areas/runSetup";
import { botsFolder, legacyBotsFolder } from "../../files/folderPage/areas/seat";
import { useBotRun } from "../../files/folderPage/areas/useBotRun";
import { useBotRunIO } from "../../files/folderPage/areas/useBotRunIO";
import type { PropertyChanges } from "../../files/folderPage/useFolderPage";
import { readFolder } from "../../files/folderPage/pageCache";
import { areasFolderNow } from "../../files/jobIcons/jobFoldersNow";
import type { FolderListSource, ListNote } from "../../files/listBlock/model";
import type { MailParty } from "../data/types";
import type { BotView } from "../ports";
import { POSITIONS, botFiles, botOf, statusOf } from "./botFiles";

const NONE: readonly ListNote[] = [];

/** The notes under each of `folders`, read again when the source says they changed. Null until the first read. */
function useNotesIn(source: FolderListSource | undefined, folders: readonly string[]): readonly ListNote[] | null {
  const [notes, setNotes] = useState<readonly ListNote[] | null>(null);
  const [round, setRound] = useState(0);
  const key = folders.join("\n");
  useEffect(() => source?.subscribe?.(() => setRound((n) => n + 1)), [source]);
  useEffect(() => {
    if (source === undefined || key === "") return;
    let live = true;
    void Promise.all(key.split("\n").map((folder) => readFolder(source, folder, round > 0).then((read) => read.notes, () => NONE))).then((reads) => {
      if (live) setNotes([...new Map(reads.flat().map((note) => [note.path, note])).values()]);
    });
    return () => {
      live = false;
    };
  }, [source, key, round]);
  return notes;
}

export function useLiveBot({ party, workspaceId, me, source, canEdit }: { party: MailParty | null; workspaceId: string; me: string | undefined; source: FolderListSource | undefined; canEdit: boolean }): BotView | null | undefined {
  const root = areasFolderNow();
  const cards = useNotesIn(party === null ? undefined : source, [botsFolder(root), legacyBotsFolder(root), POSITIONS]);
  const bots = useMemo(() => (cards === null ? [] : botsOf(root, cards, me)), [cards, root, me]);
  const bot = party === null ? null : botOf(party, bots);
  // A folder page reads two levels, so a bot's own folder is asked for by name to find its memory.
  const own = useNotesIn(bot === null ? undefined : source, bot === null ? [] : [bot.card.path.slice(0, bot.card.path.lastIndexOf("/"))]);
  const io = useBotRunIO(workspaceId);
  const runner = useBotRun(bot === null ? undefined : io, bot?.slug ?? "");
  const hooks = useQuery(api.functions.botHooks.botHookList, bot === null ? "skip" : { workspaceId: workspaceId as Id<"workspaces"> });
  // Its own runner answers `on: false` where it is not run by Context.
  const live = runner.status?.on === true ? runner.status : null;

  if (party === null || source === undefined) return null;
  if (cards === null) return undefined;
  if (bot === null) return null;
  const notes = [...cards, ...(own ?? NONE)];
  const run = bot.run ?? runOfCard({}, bot.card.bot);
  // Context starts its runs: in its own cloud, or on a computer lent to bots (`runs_on: computer`).
  const onComputer = run.runsOn === "computer";
  const managed = run.runsOn === "cloudflare" || onComputer;
  // The runner is asked first: until it answers, a bot Context runs has no status to say.
  if (managed && io !== undefined && runner.status === undefined) return undefined;
  const mine = canEdit && bot.mine && source.setProperties !== undefined;
  const write = async (changes: PropertyChanges) => {
    const save = source.setProperties;
    return save === undefined ? "You can read this bot but not change it." : save(bot.card.path, changes).catch(() => "That change could not be saved.");
  };
  const paused = notes.find((note) => note.path === bot.card.path)?.properties?.paused === "true";
  const row = hooks?.find((each) => each.bot === bot.slug) ?? null;
  const health = hooks === undefined ? null : botHealth(row, [], Date.now(), { ...cardPresence(bot.card), reach: bot.card.reach });
  const view: BotView = {
    status: statusOf(managed ? (live?.run ?? null) : null, managed ? null : health, paused, onComputer ? live?.place : null),
    paused,
    files: botFiles(party, bot, notes),
    facts: [],
    page: bot.card.path.slice(0, bot.card.path.lastIndexOf("/")),
    ...(mine ? { onPause: () => write([["paused", paused ? null : "true"]]) } : {}),
  };
  if (!managed || live === null || io === undefined) {
    view.facts = [
      { label: "Runs on", value: managed ? harnessWords(run) : `${harnessWords(run)}, outside Context` },
      ...(managed ? [] : [{ label: "Gets mail by", value: runtimeLabel(row !== null ? "webhook" : (bot.card.runtime ?? "loop")) }]),
      ...(bot.whose === "" ? [] : [{ label: "Belongs to", value: bot.whose }]),
    ];
    return managed ? view : { ...view, hint: "Its model and limits are set where it runs." };
  }
  if (mine && live.manual === true && live.run.state !== "paused" && live.run.state !== "off") {
    view.onWake = async () => {
      const answer = await io.wake(bot.slug);
      return "error" in answer ? answer.error : null;
    };
  }
  const environments = environmentsIn(environmentFolderOf(bot.card.path), notes);
  view.run = {
    rows: { slug: bot.slug, mine: bot.mine, run, environment: bot.environment ?? null, sealedKey: live.key, io, write, onSealed: runner.sealed, environments, workspace: live.run.workspace, fresh: runner, readOnly: !mine },
    now: live.run,
    editable: mine,
    onLimit: (dollars) => write([["daily_limit", String(dollars)]]),
  };
  return view;
}

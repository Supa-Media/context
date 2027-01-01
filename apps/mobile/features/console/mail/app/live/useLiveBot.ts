/** One bot's settings beside its chat, from its card, the runner and its saved webhook: what the Bots page reads. */

import { createElement, useMemo } from "react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { botHealth, cardPresence } from "../../../files/folderPage/bots/botHealth";
import { botsOf } from "../../../files/folderPage/bots/bots";
import { environmentFolderOf, environmentsIn } from "../../../files/folderPage/bots/environments";
import { othersEnvironments } from "../../../files/folderPage/bots/othersEnvironments";
import { runOfCard } from "../../../files/folderPage/bots/runSetup";
import { botsFolder, legacyBotsFolder } from "../../../files/folderPage/cards";
import { helpersOf } from "../../../files/folderPage/bots/botHelpers";
import { useBotHelperNotes } from "../../../files/folderPage/bots/useBotHelperNotes";
import { useNotesUnder } from "../../../files/folderPage/bots/useNotesUnder";
import { useNotesIn } from "../../../files/folderPage/bots/useNotesIn";
import { useBotRun } from "../../../files/folderPage/bots/useBotRun";
import { useBotRunIO } from "../../../files/folderPage/bots/useBotRunIO";
import type { PropertyChanges } from "../../../files/folderPage/useFolderPage";
import { AREAS } from "../../../files/folderPage/areasHere";
import { useAreasOn } from "../../../plugins/areasOn";
import { areasFolderNow } from "../../../files/jobIcons/jobFoldersNow";
import type { FolderListSource, ListNote } from "../../../files/listBlock/model";
import type { MailParty } from "../data/types";
import type { BotView } from "../ports";
import { texBotView, useTexBot } from "../../../files/folderPage/bots/TexBotView";
import { LiveBotMore } from "./LiveBotMore";
import { OUTSIDE_HINT, POSITIONS, botFiles, botOf, outsideFacts, seatsOf, statusOf } from "./botFiles";
import { useQueryWhileSignedIn } from "../../../useQueryWhileSignedIn";

const NONE: readonly ListNote[] = [];
const NO_LINES: Record<string, unknown> = {};

export function useLiveBot({ party, workspaceId, workspace, me, source, canEdit, onOpen }: { party: MailParty | null; workspaceId: string; workspace: string | undefined; me: string | undefined; source: FolderListSource | undefined; canEdit: boolean; onOpen: (path: string) => void }): BotView | null | undefined {
  const root = areasFolderNow();
  const app = useAreasOn() === true ? AREAS : null;
  const cards = useNotesIn(party === null ? undefined : source, [botsFolder(root), legacyBotsFolder(root), POSITIONS]);
  const bots = useMemo(() => (cards === null ? [] : botsOf(root, cards, me, app)), [cards, root, me, app]);
  const bot = party === null ? null : botOf(party, bots);
  // A folder page reads two levels, so a bot's own folder is asked for by name to find its memory.
  const own = useNotesIn(bot === null ? undefined : source, bot === null ? [] : [bot.card.path.slice(0, bot.card.path.lastIndexOf("/"))]);
  // Its helpers are a folder further down.
  const deep = useBotHelperNotes(bot === null ? undefined : source, bot?.card.path, NONE);
  // So are its owner's environments, beside it.
  const withEnvironments = useNotesUnder(source, bot === null ? null : environmentFolderOf(bot.card.path), cards ?? NONE);
  const io = useBotRunIO(workspaceId);
  const runner = useBotRun(bot === null ? undefined : io, bot?.slug ?? "");
  const hooks = useQueryWhileSignedIn(api.functions.botHooks.botHookList, bot === null ? "skip" : { workspaceId: workspaceId as Id<"workspaces"> });
  // Its own runner answers `on: false` where it is not run by Context.
  const live = runner.status?.on === true ? runner.status : null;

  const card = (bot === null ? undefined : [...(cards ?? NONE), ...(own ?? NONE)].find((note) => note.path === bot.card.path)?.properties) ?? NO_LINES;
  const tex = useTexBot(bot, card, io);

  if (party === null || source === undefined) return null;
  if (cards === null) return undefined;
  if (bot === null) return null;
  const notes = [...cards, ...(own ?? NONE)];
  const run = bot.run ?? runOfCard({}, bot.card.bot);
  // Context starts its runs: in its own cloud, or on a computer lent to bots (`runs_on: computer`).
  const onComputer = tex === null && run.runsOn === "computer";
  const managed = tex === null && (run.runsOn === "cloudflare" || onComputer);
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
    seat: seatsOf(bot, notes).map((each) => each.title).join(", "),
    files: botFiles(party, bot, notes),
    helpers: helpersOf(bot, deep),
    facts: [],
    more: createElement(LiveBotMore, { key: bot.slug, bot, root, held: notes, hooks, source, workspaceId, workspace, me, canEdit: canEdit && source.setProperties !== undefined, managed: managed || tex !== null, open: onOpen }),
    page: bot.card.path.slice(0, bot.card.path.lastIndexOf("/")),
    ...(mine ? { onPause: () => write([["paused", paused ? null : "true"]]) } : {}),
  };
  const environments = environmentsIn(environmentFolderOf(bot.card.path), withEnvironments);
  const rows = live === null || io === undefined ? null : { slug: bot.slug, mine: bot.mine, run, environment: bot.environment ?? null, sealedKey: live.key, io, write, onSealed: runner.sealed, environments, othersEnvironments: () => othersEnvironments(source, bot.card.path, cards), workspace: live.run.workspace, fresh: runner, readOnly: !mine };
  if (tex !== null) return texBotView(tex, view, { editable: mine, write, rows, onRaise: runner.raise, now: live?.run ?? null });
  if (!managed || rows === null || live === null || io === undefined) {
    view.facts = outsideFacts(bot, run, row !== null);
    return managed ? view : { ...view, hint: OUTSIDE_HINT };
  }
  if (mine && live.manual === true && live.run.state !== "paused" && live.run.state !== "off") {
    view.onWake = async () => {
      const answer = await io.wake(bot.slug);
      return "error" in answer ? answer.error : null;
    };
  }
  view.run = {
    rows,
    now: live.run,
    editable: mine,
    onLimit: (dollars) => write([["daily_limit", String(dollars)]]),
    onRaise: runner.raise,
  };
  return view;
}

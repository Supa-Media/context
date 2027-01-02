/**
 * The rest of a bot's settings in Agent Mail: the Bots page's own rows (`packages/bots/screens/page/BotMore.tsx`). It is mounted only once
 * More settings is open, and reads then what the chat never needs: the areas, their routines and how those ran.
 */

import { BotMore } from "@context/mail/host/botCards";
import { AREAS, type Bot, botLookups, BotLookupsScope, botsOf, conversationsOf, type HookRow, mailOfBot, useAreaRoutineState, useNotesIn, useThreads, withHooks } from "@context/mail/host/bots";
import { type FolderListSource, type ListNote, type PropertyChanges, useWriteNote } from "@context/mail/host/notes";
import { useAreasOn } from "@context/mail/host/places";
import type { Id } from "@context/mail/host/start";
import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { Loading } from "@context/sdk/screens";
import { useMailIO } from "../../page/useMailIO";

export interface LiveBotMoreProps {
  bot: Bot;
  root: string;
  /** What the panel has read already: every bot's card, the positions and this bot's own folder. */
  held: readonly ListNote[];
  hooks: readonly HookRow[] | undefined;
  source: FolderListSource;
  workspaceId: string;
  workspace: string | undefined;
  me: string | undefined;
  canEdit: boolean;
  managed: boolean;
  open: (path: string) => void;
}

export function LiveBotMore({ bot: known, root, held, hooks, source, workspaceId, workspace, me, canEdit, managed, open }: LiveBotMoreProps) {
  const io = useMailIO(workspaceId);
  const writeNote = useWriteNote();
  const app = useAreasOn() === true ? AREAS : null;
  const areas = useNotesIn(source, [root]);
  const bots = useMemo(() => withHooks(botsOf(root, [...held, ...(areas ?? [])], me, app), hooks === undefined ? undefined : new Set(hooks.map((row) => row.bot))), [root, held, areas, me, app, hooks]);
  const bot = bots.find((each) => each.slug === known.slug) ?? known;
  // Its routines sit below what a folder's read holds, so each of its areas' own is asked for by name.
  const routines = useNotesIn(source, bot.areas.map((area) => `${area.folder}/routines`));
  const notes = useMemo(() => [...new Map([...held, ...(areas ?? []), ...(routines ?? [])].map((note) => [note.path, note])).values()], [held, areas, routines]);
  const { state } = useAreaRoutineState(true, "");
  const lookups = useMemo(() => (hooks === undefined ? undefined : botLookups(hooks, state, Date.now())), [hooks, state]);
  const mail = useMemo(() => mailOfBot(bot, conversationsOf(root, notes, bots, me, app)), [bot, root, notes, bots, me, app]);
  const paths = useMemo(() => mail.map((each) => each.path), [mail]);
  const threads = useThreads(paths, source.readBody);
  // "No area yet" is said only once the areas are read.
  if (areas === null || (bot.areas.length > 0 && routines === null)) return <View style={styles.wait}><Loading words="Loading" /></View>;
  return (
    <BotLookupsScope lookups={lookups}>
      <BotMore
        bot={bot}
        root={root}
        notes={notes}
        mail={mail}
        threads={threads}
        canEdit={canEdit}
        io={io}
        chooseMany={async (target, changes: PropertyChanges) => (source.setProperties === undefined ? "You can read this bot but not change it." : source.setProperties(target, changes).catch(() => "That change could not be saved."))}
        open={open}
        openMail={open}
        managed={managed}
        workspaceId={workspaceId}
        {...(canEdit ? { create: (path: string, text: string) => writeNote({ workspaceId: workspaceId as Id<"workspaces">, path, text }) } : {})}
        {...(me === undefined ? {} : { me })}
        {...(workspace === undefined ? {} : { workspace })}
      />
    </BotLookupsScope>
  );
}

const styles = StyleSheet.create({ wait: { minHeight: 44, justifyContent: "center" } });

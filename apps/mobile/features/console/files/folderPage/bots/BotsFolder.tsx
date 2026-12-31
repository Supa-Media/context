/**
 * The bots folder's page body, `bots/` beside the Areas folder: what `BotsPage.tsx` draws, with the holders' cards and
 * faces, the saved webhooks, the routines' answers and the save behind "Add a bot" read here. It was part of the Areas
 * page, which needed all of it to draw no area.
 */

import { reachOf } from "@context/shared/src/botApps.cjs";
import { newBotMailName, newCardPath, sameOwnerClash } from "@context/shared/src/botFolders.cjs";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { View } from "react-native";
import type { OwnerSearch } from "../../owners";
import type { ListNote } from "../../listBlock/model";
import type { Face } from "../Glyphs";
import type { FolderPageHost, PropertyChanges } from "../useFolderPage";
import { botCardsIn, botsFolder, cardChanges, cardOf, type Card } from "../cards";
import { useAreaRoutineState } from "../useAreaRoutineState";
import { useHolders } from "../useHolders";
import { BotsPage, type BotsPageProps } from "./BotsPage";
import { HookRows, type HookRow } from "./HookRows";

export interface BotsFolderProps {
  directory?: BotsPageProps["directory"];
  /** The Areas folder, by job; the bots folder sits beside it. */
  root: string;
  notes: readonly ListNote[];
  compact: boolean;
  canEdit: boolean;
  faceOf: (owner: string | null) => Face;
  label: (owner: string) => string;
  isAgent: (owner: string) => boolean;
  /** The workspace's people, for whose a new bot is. */
  people: OwnerSearch;
  /** The workspace's agents (`agents:`). */
  agents: readonly string[];
  /** Adds a name to the workspace's agents (a new bot); absent for somebody who may not. */
  addAgent?: (name: string) => Promise<string | null>;
  /** The workspace's handle, `@supa`, named in a bot's prompt. */
  workspace?: string;
  chooseMany: BotsPageProps["chooseMany"];
  onSelect: (path: string) => void;
  /** Reads a note's text at the reader's clearance. Absent where nothing can be read. */
  readBody?: BotsPageProps["read"];
  onPanel?: (panel: ((width: number) => ReactNode) | null) => void;
  host?: FolderPageHost;
  /** On a bot's own folder page (`bots/<bot>/`), that bot's slug: the page is that bot. */
  bot?: string;
  /** Whether every note of the folder has been read. */
  complete?: boolean;
  /** Draws the reader's own delegate seat above the list. */
  seatBar?: BotsPageProps["seatBar"];
}

export function BotsFolder({ directory, root, notes, compact, canEdit, faceOf: plainFace, label, isAgent, people, agents, addAgent, workspace: handle, chooseMany, onSelect, readBody, onPanel, host, bot, complete = false, seatBar }: BotsFolderProps) {
  const { cardNotes, cardFor, faceOf, senderFace, me: myHandle } = useHolders({ root, folder: root, notes, agents, people, faceOf: plainFace, host, directory });
  // Every bot's health reads its routines' answers (`botHealth.tsx`), asked again when a routine is added or moved.
  const routinePaths = useMemo(() => notes.filter((note) => note.path.includes("/routines/")).map((note) => note.path).join("\n"), [notes]);
  const { state: routineState } = useAreaRoutineState(!directory || directory.inspecting, routinePaths);
  // The workspace's saved webhooks, which every member reads: whether each bot is reached, and how its last call went.
  const [hooks, setHooks] = useState<readonly HookRow[] | undefined>(undefined);
  // A bot added from the bots folder's page: its name joins the workspace's agents, and its card is written in its own
  // folder (`bots/<bot>/about.md`). It holds no area until an area's Owner menu gives it one.
  const addBot = useCallback(
    async (name: string, whose: string, app: string, extra: PropertyChanges = []): Promise<string | null> => {
      if (addAgent === undefined) return "Bots can’t be added here.";
      const same = (agent: string) => agent.trim().toLowerCase() === name.trim().toLowerCase();
      if (!agents.some(same)) {
        const why = await addAgent(name);
        if (why !== null) return why;
      }
      // A name is unique only in one person's folder (bots grouped by owner, Dev2 2026-11-28): a second Muse of theirs
      // is refused, another person's Muse is fine and goes in `bots/<whose>/muse/`, signing `muse-<whose>`.
      const cards = botCardsIn(root, cardNotes);
      const clash = sameOwnerClash(cards, name, whose);
      if (clash !== null) return clash;
      const path = newCardPath(botsFolder(root), name, whose);
      if (cardNotes.some((note) => note.path === path)) return `${name} is already a bot here.`;
      const was = cardOf(name, "agent", root, cardNotes, path);
      const card: Card = { ...was, holder: name, kind: "agent", bot: app, belongsTo: whose, reach: reachOf(null, app) };
      return chooseMany(path, [...cardChanges(card), ["mail_name", newBotMailName(cards, name, whose)] as const, ...extra], true);
    },
    [addAgent, agents, chooseMany, root, cardNotes],
  );
  return (
    <View testID="areas-view">
      {host === undefined || (directory && !directory.inspecting) ? null : <HookRows workspaceId={host.workspaceId} onRows={setHooks} />}
      <BotsPage
        {...(directory ? { directory } : {})}
        root={root}
        {...(bot === undefined ? {} : { only: bot })}
        notes={cardNotes}
        {...(host?.source === undefined ? {} : { source: host.source })}
        compact={compact}
        canEdit={canEdit}
        {...(myHandle === undefined ? {} : { me: myHandle })}
        // A mail note is named for its sender (`grok-bot`, `seyi`): a bot's is drawn with its face, a person's with their name.
        faceOf={(who) => (who === null ? faceOf(null) : (senderFace(who) ?? (isAgent(who) || who.startsWith("@") || !cardFor(who, "agent").creates ? faceOf(who) : { kind: "person", name: who })))}
        label={label}
        {...(readBody === undefined ? {} : { read: readBody })}
        {...(canEdit && host?.tasks !== undefined ? { create: (path: string, text: string) => host.tasks!.io.create(path, text) } : {})}
        chooseMany={chooseMany}
        open={onSelect}
        {...(onPanel === undefined ? {} : { onPanel })}
        {...(canEdit && addAgent !== undefined ? { people, addBot } : {})}
        {...(host === undefined ? {} : { workspaceId: host.workspaceId })}
        {...(handle === undefined ? {} : { workspace: handle })}
        {...(hooks === undefined ? {} : { hooks })}
        routineState={routineState}
        complete={complete}
        {...(host?.botsOnTex === undefined ? {} : { onTex: host.botsOnTex })}
        {...(seatBar === undefined ? {} : { seatBar })}
        {...(host?.botRun === undefined ? {} : { run: host.botRun })}
        {...(canEdit && host?.source.storePicture !== undefined ? { storePicture: host.source.storePicture } : {})}
        {...(host?.source.readPicture === undefined ? {} : { readPicture: host.source.readPicture })}
      />
    </View>
  );
}

/**
 * Refresh all, on the bots page (Dev2, 2026-11-27: "maybe a refresh all button?"): each bot the page lists is mailed
 * its setup again, one after another, as its own panel's Refresh does (`refreshBot.ts`), and each panel then says
 * when its own bot was refreshed.
 */

import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { useMailIO } from "../../../appDoors/mail/noteIO";
import type { FolderListSource, ListNote } from "../../listBlock/model";
import { directoryRows, refreshTargets } from "./botDirectory";
import type { BotDirectory } from "./useBotDirectory";
import { botMailNote, type Bot } from "./bots";
import { noteStarted, refreshBot, startedMail, type RefreshIO } from "./refreshBot";

export interface RefreshAllProps {
  own?: { directory: Pick<BotDirectory, "cards" | "folder">; source: FolderListSource; root: string; compact: boolean };
  bots: readonly Bot[];
  notes: readonly ListNote[];
  me: string;
  workspace?: string;
  create: (path: string, text: string) => Promise<unknown>;
  io?: RefreshIO;
}

/** Sends each bot its Refresh and says how it went: "Refreshed 3 bots", or which didn't go. */
export async function refreshAll({ bots, notes, me, workspace, create, io, own }: RefreshAllProps, current = () => true): Promise<string> {
  const query = own?.source.queryNotes;
  if (own && !query) return "Couldn’t verify your bots. Try again.";
  const failed: string[] = [];
  let sent = 0;
  for (const bot of bots) {
    const path = botMailNote(bot, me);
    if (!current()) break;
    let exists = notes.some((note) => note.path === path) || startedMail(path);
    if (own && query) {
      try {
        const mail = await directoryRows(query, bot.mailFolder, [], current);
        exists = mail.some(note => note.path === path);
        if (!current()) break;
      } catch {
        failed.push(bot.name);
        continue;
      }
    }
    const verify = async () => {
      if (!own || !query || !current()) return false;
      const { folder, cards } = own.directory;
      const shown = cards.find(card => card.path === bot.card.path);
      const fresh = await directoryRows(query, folder, ["kind", "bot", "belongs_to", "mail_name", "holder"], current);
      const same = fresh.filter(row => row.noteId === shown?.noteId && row.properties.mail_name === shown.properties.mail_name &&
        row.properties.holder === shown.properties.holder);
      return current() && refreshTargets(own.root, folder, me, [bot], same).length === 1;
    };
    const result = await refreshBot(bot, { me, ...(own ? { verify } : {}), ...(workspace === undefined ? {} : { workspace }), exists, create, ...(io === undefined ? {} : { io }) });
    if ("error" in result) failed.push(bot.name);
    else {
      sent += 1;
      if (result.started) noteStarted(result.path);
    }
  }
  const done = `Refreshed ${sent} ${sent === 1 ? "bot" : "bots"}`;
  return failed.length === 0 ? done : `${done}; ${failed.join(", ")} didn't send. Try again.`;
}

export function RefreshAllButton(props: RefreshAllProps) {
  const styles = useThemedStyles(makeStyles);
  const [running, setRunning] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const live = useRef(true);
  const busy = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const run = async () => {
    if (busy.current) return;
    busy.current = true;
    setSaid(null);
    setRunning(true);
    try {
      setSaid(await refreshAll(props, () => live.current));
    } catch {
      setSaid("Couldn’t verify your bots. Try again.");
    } finally {
      busy.current = false;
      setRunning(false);
    }
  };
  return (
    <View style={styles.bar}>
      {props.own && running ? <Text variant="treeMeta" role="status" style={styles.grow}>Refreshing…</Text> : said !== null ? (
        <Text variant="treeMeta" style={[styles.muted, styles.grow]} {...(props.own ? { role: "status" as const } : { numberOfLines: 2 })} testID="bots-refresh-all-said">
          {said}
        </Text>
      ) : (
        <View style={styles.grow} />
      )}
      <Button
        label={props.own ? "Refresh my bots" : running ? "Sending…" : "Refresh all"}
        kind="quiet"
        size={props.own ? props.own.compact ? "lg" : "md" : "sm"}
        style={{ alignSelf: "center" }}
        onPress={() => void run()}
        disabled={!props.own && running}
        accessibilityLabel={props.own ? "Refresh my bots" : "Ask every bot here to refresh its setup, name and logo"}
        testID="bots-refresh-all"
      />
    </View>
  );
}

function Live({ workspaceId, ...props }: RefreshAllProps & { workspaceId: string }) {
  const io = useMailIO(workspaceId);
  return <RefreshAllButton {...props} io={io} />;
}

/** With the workspace's note reads and saves where the page names its workspace; elsewhere (a fixture) without. */
export function AnyRefreshAll({ workspaceId, ...props }: RefreshAllProps & { workspaceId?: string }) {
  return workspaceId === undefined || workspaceId === "" ? <RefreshAllButton {...props} /> : <Live {...props} workspaceId={workspaceId} />;
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    bar: { flexDirection: "row", alignItems: "center", gap: space.x3 },
    grow: { flexGrow: 1, flexShrink: 1 },
    muted: { color: colors.muted },
  });

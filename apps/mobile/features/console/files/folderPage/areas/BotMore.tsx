/**
 * What a bot's panel keeps under More settings beside how it runs: how it is reached, where it works with its caps, its
 * routines, how it answers its mail, its backup and Refresh. The same rows from the Bots page and from Agent Mail
 * (`agentMail/live/LiveBotMore.tsx`), each handing it the notes it has read.
 */

import { worksInLine } from "@context/shared/src/areaRoutines.cjs";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Text } from "../../../../design/components/Text";
import { layout, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { useMailLook } from "../../../agentMail/parts/look";
import { timeLabel } from "../../mail/model";
import type { ListNote } from "../../listBlock/model";
import type { PropertyChanges } from "../useFolderPage";
import type { Thread } from "./areaMail";
import { botMailNote, cardFacts, routinesOfBot, type Bot, type Conversation } from "./bots";
import { cardPresence, useBotFeedback, useBotHealth, useBotObligations, useBotScorecard } from "./botHealth";
import { BotScorecardView } from "./BotScorecardView";
import { headline } from "./botScorecard";
import { BotSetup } from "./BotSetup";
import { BotWorksRows } from "./BotWorksRows";
import { noteStarted, refreshBot, refreshedThisSession, refreshesVersion, startedMail, subscribeRefreshes, type RefreshIO } from "./refreshBot";

export interface BotMoreProps {
  bot: Bot;
  root: string;
  notes: readonly ListNote[];
  /** Its conversations, and what each holds, for when it was last refreshed. */
  mail: readonly Conversation[];
  threads: ReadonlyMap<string, Thread>;
  canEdit: boolean;
  me?: string;
  create?: (path: string, text: string) => Promise<unknown>;
  io?: RefreshIO;
  workspace?: string;
  workspaceId?: string;
  chooseMany: (target: string, changes: PropertyChanges, creates: boolean) => Promise<string | null>;
  open: (path: string) => void;
  /** Opens a conversation where mail is read. */
  openMail: (path: string) => void;
  /** Its card says Context runs it, so nothing here sets up how it is reached. */
  managed: boolean;
  /** The numbered setup steps, shown once the status line's fix asks for them. */
  steps?: boolean;
  /** How it runs, drawn with how it is reached. */
  runRows?: ReactNode;
}

export function BotMore({ bot, root, notes, mail, threads, canEdit, me, create, io, workspace, workspaceId, chooseMany, open, openMail, managed, steps = false, runRows }: BotMoreProps) {
  const styles = useThemedStyles(makeStyles);
  const { compact } = useMailLook();
  const [problem, setProblem] = useState<string | null>(null);
  const [numbers, setNumbers] = useState(false);
  const health = useBotHealth(bot.slug, bot.card.reach, cardPresence(bot.card));
  const scorecard = useBotScorecard(bot.slug);
  const feedback = useBotFeedback(bot.slug);
  const obligations = useBotObligations(bot.slug);
  const routines = routinesOfBot(bot, root, notes);
  // What its card states: its same-owner backup (agent mail v2, change 7).
  const facts = cardFacts(bot, root, notes);
  const week = scorecard === undefined ? null : headline(scorecard, "week");
  const editsCaps = canEdit && bot.mine;
  const mine = me === undefined ? null : botMailNote(bot, me);
  const hasMine = mine !== null && (notes.some((note) => note.path === mine) || startedMail(mine));
  const canWrite = canEdit && create !== undefined && me !== undefined && mine !== null;

  // Refresh mails the bot its setup again and stays here (Dev, 2026-11-26: "clicking on refresh here keeps you on
  // the page"): a line added to the reader's mail with it, or that mail started. It can go again any time, and says
  // when it last went (Dev, 2026-11-26: "show the last time it was refreshed, and also allow it to send more than once").
  // When it last went is this bot's own: what this session sent it, else the newest Refresh in its mail (Dev2,
  // 2026-11-27: refreshing one bot showed the others as refreshed too, from one time kept for the whole panel).
  useSyncExternalStore(subscribeRefreshes, refreshesVersion, refreshesVersion);
  const [refreshing, setRefreshing] = useState(false);
  const lastRefreshed = [refreshedThisSession(bot.slug) ?? null, ...mail.map((each) => threads.get(each.path)?.refreshedAt ?? null)]
    .filter((at): at is string => typeof at === "string" && !Number.isNaN(Date.parse(at)))
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  const refresh = async () => {
    if (refreshing || !canWrite || mine === null || me === undefined || create === undefined) return;
    if (hasMine && io === undefined) return openMail(mine);
    setRefreshing(true);
    try {
      const sentNow = await refreshBot(bot, { me, ...(workspace === undefined ? {} : { workspace }), exists: hasMine, create, ...(io === undefined ? {} : { io }) });
      if ("error" in sentNow) return setProblem(sentNow.error);
      if (sentNow.started) {
        noteStarted(sentNow.path);
      }
      setProblem(null);
    } finally {
      setRefreshing(false);
    }
  };

  const setCap = async (folder: string, raw: string) => {
    const cap = raw.trim() === "" ? null : Number(raw.replace("%", "").trim());
    if (cap !== null && (!Number.isInteger(cap) || cap < 0 || cap > 100)) return setProblem("A cap is a whole percent from 0 to 100, or empty for none.");
    const lines = bot.areas.map((area) => worksInLine({ area: area.folder, cap: area.folder === folder ? cap : area.cap }));
    setProblem(await chooseMany(bot.card.path, [["works_in", lines]], false));
  };

  return (
    <View testID="bot-more">
        {managed ? null : (
          <BotSetup
            bot={bot}
            health={health}
            canEdit={canEdit}
            cardPath={bot.card.path}
            chooseMany={chooseMany}
            compact
            steps={steps}
            {...(runRows === undefined ? {} : { runRows })} {...(workspace === undefined ? {} : { workspace })} {...(workspaceId === undefined ? {} : { workspaceId })} />
        )}
        <BotWorksRows bot={bot} routines={routines} editsCaps={editsCaps} setCap={(folder, raw) => void setCap(folder, raw)} open={open} />
        <Text variant="treeMeta" style={styles.group}>Mail</Text>
        {/* How much it is asked and how it answers, in one line; pressed, the full scorecard (projects/bot-scorecard). */}
        {week === null ? null : (
          <Pressable onPress={() => setNumbers(!numbers)} accessibilityRole="button" aria-expanded={numbers} style={[styles.week, compact && styles.touch]} testID="bot-panel-week">
            <Text variant="tree" style={styles.muted} numberOfLines={1}>
              {week.typical === "–" ? week.line : `${week.line} · ${week.typical} typical reply`}
            </Text>
          </Pressable>
        )}
        {numbers ? <BotScorecardView card={scorecard} feedback={feedback} obligations={obligations} now={Date.now()} open={open} /> : null}
        <View style={[styles.fact, compact && styles.touch]} testID="bot-panel-card">
          <Text variant="tree" style={styles.factLabel}>Backup bot</Text>
          <Text variant="tree" style={facts.backupRefused === null ? styles.strong : styles.warn} numberOfLines={2}>
            {facts.backup === null ? "None" : facts.backupRefused === null ? facts.backup : `${facts.backup}, ignored: ${facts.backupRefused}`}
          </Text>
        </View>
        {/* Refresh is mail to the bot: with no webhook and no check-ins nothing would reach it. */}
        {canWrite && health?.state !== "not set up" ? (
          <View style={styles.refresh}>
            <Button label={refreshing ? "Sending…" : "Refresh name and logo"} kind="quiet" size={compact ? "lg" : "sm"} onPress={() => void refresh()} disabled={refreshing} accessibilityLabel={`Ask ${bot.name} to refresh its setup, name and logo`} testID="bot-panel-refresh" />
            {lastRefreshed === undefined ? null : (
              <Text variant="treeMeta" style={styles.muted} numberOfLines={1} testID="bot-panel-refreshed">
                {`Refreshed ${timeLabel(lastRefreshed)}`}
              </Text>
            )}
          </View>
        ) : null}
      {problem === null ? null : <Text variant="treeMeta" role="alert" style={styles.problem}>{problem}</Text>}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    strong: { color: colors.text },
    muted: { color: colors.muted },
    warn: { color: colors.warnText },
    problem: { color: colors.critText },
    week: { justifyContent: "center", minHeight: 32 },
    group: { color: colors.text2, fontWeight: "600", paddingTop: space.x3, paddingBottom: space.x1 },
    fact: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 32 },
    touch: { minHeight: layout.minTouchTarget },
    factLabel: { flexGrow: 1, flexShrink: 0 },
    refresh: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingTop: space.x3 },
  });

/**
 * A bot's setup, on its own page and panel rather than on each area it holds (Dev, 2026-11-27: "the setup options
 * should be in the bot page"): how it reaches Context, its webhook (host, header, who set it, Send a test, Replace, or
 * set by hand; `PanelBotHook.tsx`) and the one setup prompt. It reaches Context one of two ways, its card's `reach`:
 * a webhook Context calls, or checking in every 15 minutes (`reach: mail`), where `orient { check: true }` answers only
 * whether anything is new (Dev, 2026-11-27: "design it in a lightweight way where the MCP can just return wether it
 * has anything new in its inbox or not"). A saved webhook wins over the card.
 *
 * Who changes it: its person, or whoever may replace the saved webhook (`botHookList` `canReplace`: who set it, or the
 * workspace's owner). Everyone else sees what is saved, read-only. While it isn't working, Setup is three numbered
 * steps tied to its health (`setupSteps.ts`, `SetupStepsCard.tsx`): copy the prompt, paste it into the bot's own chat,
 * and what turns its status green; pasting it again is the way back from every bad state (Dev, 2026-11-27: "fix this
 * side panel to be more clear on how to set things up"). When the bot this panel saw failing works again, one green
 * line says so.
 */

import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { writeClipboard } from "../../../../design/clipboard";
import { Button } from "../../../../design/components/Button";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { appOf, relays } from "@context/shared/src/botApps.cjs";
import { cadenceWords, DEFAULT_CHECK_MINUTES } from "@context/shared/src/botPresence.cjs";
import { PromptBox, botSetupPrompt } from "./PanelBotFields";
import { Ways } from "./RunParts";
import { BotHookFields } from "./PanelBotHook";
import type { Bot } from "./bots";
import { useBotHookRow, type BotHealth } from "./botHealth";
import { SetupDone, SetupStepsCard } from "./SetupStepsCard";
import { SetupRow } from "./SetupRow";
import { backWords, setupSteps } from "./setupSteps";
import type { PropertyChanges } from "../useFolderPage";

export interface BotSetupProps {
  bot: Bot;
  health: BotHealth | undefined;
  canEdit: boolean;
  /** The workspace's `@handle`, named in the prompt. */
  workspace?: string;
  /** The workspace's id, for its saved webhooks; absent in a fixture, where only the prompt is drawn. */
  workspaceId?: string;
  /** The bot's card's path, named in the prompt. */
  cardPath?: string;
  /** Writes the card's front matter, for its reach; absent where it can't be changed. */
  chooseMany?: (target: string, changes: PropertyChanges, creates: boolean) => Promise<string | null>;
  /** How it runs, under the bot runner flag (`BotRunRows.tsx`), drawn first. */
  runRows?: React.ReactNode;
  /** It runs on Cloudflare: the webhook, the check-in and the setup prompt are a self-hosted bot's, so none is drawn. */
  cloud?: boolean;
  /**
   * The bot panel's Setup tab (mock v3): how it is reached, its webhook and its prompt as one row each, and the numbered
   * steps only when `steps` is on, which the status line's fix turns on (Dev, 2026-12-13: the old steps card stayed).
   */
  compact?: boolean;
  steps?: boolean;
}

type Way = "webhook" | "check";

/** Its one setup prompt, for the way it reaches Context; the panel's status line copies the same words. */
export function setupPromptOf(bot: Bot, way: Way, workspace?: string, cardPath?: string): string {
  return botSetupPrompt(
    { ...bot.card, reach: way === "check" ? "mail" : "webhook" },
    bot.areas.map((area) => ({ folder: area.folder, title: area.title, modes: area.modes, ...(area.actsFor === undefined ? {} : { actsFor: area.actsFor }) })),
    workspace,
    cardPath,
  );
}
const WAYS: readonly { id: Way; label: string }[] = [
  { id: "webhook", label: "Webhook" },
  { id: "check", label: "Checks in every 15 min" },
];

export function BotSetup({ bot, health, canEdit, workspace, workspaceId, cardPath, chooseMany, runRows, cloud = false, compact = false, steps: stepsShown = true }: BotSetupProps) {
  const styles = useThemedStyles(makeStyles);
  const row = useBotHookRow(bot.slug);
  const mayChange = canEdit && (bot.mine || row?.canReplace === true);
  const [chosen, setChosen] = useState<Way | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  // "Copied" goes back to Copy after a moment, as other Copy words do.
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (copyTimer.current !== null) clearTimeout(copyTimer.current);
  }, []);
  const flash = (words: string) => {
    setCopied(words);
    if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(null), 2000);
  };
  const poke = !relays(bot.card.bot);
  const way: Way = row !== null && row !== undefined ? "webhook" : (chosen ?? (bot.card.reach === "mail" ? "check" : "webhook"));
  const choose = async (next: Way) => {
    if (chooseMany === undefined || next === way) return;
    setChosen(next);
    setProblem(await chooseMany(bot.card.path, [["reach", next === "check" ? "mail" : "webhook"]], false));
  };
  const prompt = setupPromptOf(bot, way, workspace, cardPath);
  const failing = health?.bad === true;
  // Drawn open while it isn't working, or before a webhook bot has one; a check-in bot that checks in keeps its Copy.
  const promptOpen = mayChange && (failing || (row === null && way === "webhook"));
  const again = way === "check" ? (health?.state === "stopped checking" || health?.state === "not answering" ? `Paste it into ${bot.name} again. It sets its 15-minute check-in up again, on a timer that outlasts its chat.` : `Paste it into ${bot.name}. It connects Context and checks in every 15 minutes.`) : row === null ? `Paste it into ${bot.name}. It connects Context, asks you to sign in, and saves its webhook.` : `Paste it into ${bot.name}. It saves its webhook again and sends a test.`;

  const saved = row !== null && row !== undefined;
  // Numbered steps tied to its health (`setupSteps.ts`), and a line once the bot this panel first saw failing is
  // working again (Dev, 2026-11-27: "fix this side panel to be more clear on how to set things up").
  const steps = promptOpen && stepsShown ? setupSteps(bot.name, appOf(bot.card.bot)?.label.replace(/ bot$/i, "") ?? null, health, way) : null;
  const sawBad = useRef(false);
  if (health?.bad === true) sawBad.current = true;
  const back = mayChange && sawBad.current && health !== undefined && health.tone === "ok";
  const promptBlock = steps !== null ? (
    <SetupStepsCard steps={steps} prompt={prompt} />
  ) : promptOpen ? (
    <>
      <PromptBox title="Setup prompt" text={prompt} copyWord="Copy setup prompt" testID="bot-setup-prompt" />
      <Text variant="treeMeta" style={styles.muted}>
        {again}
      </Text>
    </>
  ) : null;
  const hook =
    way === "check" ? (
      promptOpen || !mayChange ? null : <CopyPrompt text={prompt} />
    ) : workspaceId === undefined || workspaceId === "" ? (
      saved || mayChange ? null : <Text variant="treeMeta" style={styles.muted}>No webhook yet.</Text>
    ) : (
      <BotHookFields workspaceId={workspaceId} bot={bot.slug} label={bot.name} canEdit={mayChange} {...(promptOpen ? {} : { extra: <CopyPrompt text={prompt} /> })} />
    );

  return (
    <View style={compact ? undefined : styles.section} testID="bot-setup">
      <Text variant="treeMeta" style={styles.group}>
        How it runs
      </Text>
      {runRows}
      {cloud ? null : compact ? (
        <View>
          {steps === null ? null : <SetupStepsCard steps={steps} prompt={prompt} />}
          {/* Poke's webhook is its chat, set up with its key on Keys: no way to pick, no webhook of its own, no prompt. */}
          {poke ? null : (
          <>
          {/* A saved webhook is how it is reached, so its Webhook row says so alone. */}
          {saved ? null : (
          <SetupRow label="Reached by" value={way === "check" ? `Checks in every ${cadenceWords(bot.card.checksEvery ?? DEFAULT_CHECK_MINUTES)}` : "Webhook"} testID="bot-setup-reach">
            {/* A saved webhook is how it is reached (`bots.ts` `withHooks`), so the choice is only before one is saved. */}
            {mayChange && chooseMany !== undefined && row === null ? (
              <>
                <Ways<Way> label={`How ${bot.name} reaches Context`} options={WAYS} value={way} onPick={(next) => void choose(next)} testID="bot-setup-way" />
                {appOf(bot.card.bot) === null ? null : (
                  <Text variant="treeMeta" style={styles.muted} testID="bot-setup-why">
                    {appOf(bot.card.bot)?.why}
                  </Text>
                )}
              </>
            ) : null}
          </SetupRow>
          )}
          {/* Its webhook list unread (no lookups here): no row rather than a guess. */}
          {way === "webhook" && row !== undefined ? (
            <SetupRow label="Webhook" value={row === null ? "None" : row.host} testID="bot-setup-hook">
              {mayChange && workspaceId !== undefined && workspaceId !== "" ? <BotHookFields workspaceId={workspaceId} bot={bot.slug} label={bot.name} canEdit={mayChange} compact /> : null}
            </SetupRow>
          ) : null}
          {mayChange ? <SetupRow label="Setup prompt" value={copied ?? "Copy"} onPress={() => void writeClipboard(prompt).then((ok) => flash(ok ? "Copied" : "Couldn't copy"))} testID="bot-setup-copy" /> : null}
          </>
          )}
          {problem === null ? null : (
            <Text variant="treeMeta" style={styles.problem}>
              {problem}
            </Text>
          )}
          {failing && !mayChange ? (
            <Text variant="treeMeta" style={styles.muted} testID="bot-setup-fix">
              {`To fix it, ${bot.whose || "its person"} pastes its setup prompt into ${bot.name} again.`}
            </Text>
          ) : null}
          {back && health !== undefined ? <SetupDone words={backWords(bot.name, health)} /> : null}
        </View>
      ) : (
        <>
      {/* A saved webhook is how it is reached (`bots.ts` `withHooks`), so the choice is only before one is saved. */}
      {mayChange && chooseMany !== undefined && row === null ? (
        <Ways<Way> label={`How ${bot.name} reaches Context`} options={WAYS} value={way} onPick={(next) => void choose(next)} testID="bot-setup-way" />
      ) : null}
      {/* Its app's way, and why (`botApps.cjs`), while there is still a choice. */}
      {mayChange && row === null && appOf(bot.card.bot) !== null ? (
        <Text variant="treeMeta" style={styles.muted} testID="bot-setup-why">
          {appOf(bot.card.bot)?.why}
        </Text>
      ) : null}
      {mayChange && chooseMany !== undefined && row === null ? null : way === "check" ? (
        <Text variant="treeMeta" style={styles.muted} testID="bot-setup-way">
          {`Checks in every ${cadenceWords(bot.card.checksEvery ?? DEFAULT_CHECK_MINUTES)}`}
        </Text>
      ) : null}
      {problem === null ? null : (
        <Text variant="treeMeta" style={styles.problem}>
          {problem}
        </Text>
      )}
      {/* Someone who can't change it is told who can, and what puts it back in good standing (Dev, 2026-11-27). */}
      {failing && !mayChange ? (
        <Text variant="treeMeta" style={styles.muted} testID="bot-setup-fix">
          {`To fix it, ${bot.whose || "its person"} pastes its setup prompt into ${bot.name} again.`}
        </Text>
      ) : null}
      {back && health !== undefined ? <SetupDone words={backWords(bot.name, health)} /> : null}
      {/* The steps lead; a saved webhook follows them. Without steps, a saved webhook first, then the prompt. */}
      {saved && steps === null ? hook : null}
      {promptBlock}
      {saved && steps === null ? null : hook}
        </>
      )}
    </View>
  );
}

/** Its setup prompt, copied from a button beside the webhook's own while it works. */
function CopyPrompt({ text }: { text: string }) {
  const [said, setSaid] = useState<string | null>(null);
  return (
    <Button label={said ?? "Copy setup prompt"} kind="quiet" size="sm" onPress={() => void writeClipboard(text).then((ok) => setSaid(ok ? "Copied" : "Couldn't copy"))} testID="bot-setup-copy" />
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { gap: space.x1 },
    group: { color: colors.text2, fontWeight: "600", paddingTop: space.x3, paddingBottom: space.x1 },
    muted: { color: colors.muted },
    problem: { color: colors.critText },
  });

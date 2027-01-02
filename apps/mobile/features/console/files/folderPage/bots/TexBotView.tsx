/**
 * What the one bot panel (`packages/mail/screens/app/parts/BotDetails.tsx`) says of a bot on Tex's system (SUPA-367): what it is
 * working on, and how it runs. The Bots page, the office and Agent Mail each build a `BotView` as they do for any bot and
 * pass it through `texBotView`, so no place says something different of the same bot.
 */

import { useEffect, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { EmptyState } from "../../../../design/components/EmptyState";
import { Loading } from "../../../../design/components/Loading";
import type { StatusTone } from "../../../../design/components/StatusWords";
import { systemOf } from "@context/shared/src/texContract/engineChoice.cjs";
import { space } from "../../../../design/tokens";
import { Fact, Section } from "../../../appDoors/mail/look";
import type { BotView } from "../../../appDoors/mail/bot";
import type { PropertyChanges } from "../useFolderPage";
import { TextLink } from "../../../../design/components/TextLink";
import { Note } from "./RunParts";
import { BotAnswersRows } from "./BotAnswersRows";
import { BotLimit, BotSpend } from "./BotSpend";
import { serverFlash, harnessWords, modelWords } from "./runSetup";
import { BotRunRows, type BotRunRowsProps } from "./BotRunRows";
import { BotWorkList } from "./BotWorkList";
import { answeringNow, answersOf, onComputer, waitsNow, type OwnComputer } from "./botAnswers";
import type { Bot } from "./bots";
import { runOfCard, type RunNow } from "./runSetup";
import type { BotRunIO } from "./useBotRunIO";
import { useBotWork } from "./useBotWork";

export interface TexBot {
  bot: Bot;
  props: Record<string, unknown>;
  io: BotRunIO | undefined;
  /** Its person's computers: undefined while read, null when they couldn't be. */
  computers: readonly OwnComputer[] | null | undefined;
}

/** What the panel needs of a bot on Tex's system, or null for every other bot: one still on the bot runner keeps its own page. */
export function useTexBot(bot: Bot | null, props: Record<string, unknown>, io: BotRunIO | undefined): TexBot | null {
  const on = systemOf(props.system) === "tex" && bot !== null;
  const computers = useOwnComputers(io, on && bot.mine);
  return on ? { bot, props, io, computers } : null;
}

/** The one status its panel and its chat both say, and whether a message to it has to wait. */
export function texBotStatus(tex: TexBot, paused: boolean): { tone: StatusTone; words: string; waits: boolean } {
  const answers = answersOf(tex.props);
  return { ...answeringNow(answers, paused, tex.computers, tex.bot.mine), waits: waitsNow(answers, paused, tex.computers) };
}

/**
 * The place's own view with what only a bot on the runner has taken out (its run, spend and wake, its webhook's health),
 * and this bot's work and settings put in. `rows` are the runner's, for its environment: the plan's sign-in for Context
 * cloud is kept there, so that row shows wherever the cloud may answer for it. On a computer kept for its person's bots it
 * starts only with their yes to its logins there, so that row is here too (docs/decisions/app-and-console/computer-logins.md).
 */
export function texBotView(
  tex: TexBot,
  view: BotView,
  {
    editable,
    write,
    rows,
    now: today = null,
    onRaise,
  }: {
    editable: boolean;
    write: (changes: PropertyChanges) => Promise<string | null>;
    rows: Omit<BotRunRowsProps, "only"> | null;
    /** What was spent today. */ now?: RunNow | null;
    onRaise?: () => Promise<string | null>;
  },
): BotView {
  const { trouble: _trouble, onWake: _wake, run: _run, hint: _hint, ...rest } = view;
  const answers = answersOf(tex.props);
  // At its limit it answers nobody until midnight, whatever its card says.
  const now = !view.paused && today?.state === "paused" ? { tone: "waiting" as const, words: "Paused at today’s limit" } : texBotStatus(tex, view.paused);
  const active = rows?.run ?? runOfCard(tex.props, tex.bot.card.bot);
  const flash = serverFlash(active);
  const privateSetup = flash && tex.bot.mine && editable && rows && !rows.readOnly;
  const needsKey = privateSetup && (!rows.sealedKey.saved || rows.sealedKey.billing !== rows.run.billing);
  const setup = needsKey ? "Check model access in Settings" : privateSetup && rows.waitsForLogins ? "Approve logins in Settings" : null;
  const cloudMayAnswer = answers.with === "own" && !answers.onlyMine;
  // A computer subscription is paid separately. Dedicated Flash turns still use the bot’s cap.
  const limited = (flash || answers.with === "tex") && today !== null && onRaise !== undefined;
  const run = flash ? active : runOfCard({ ...tex.props, billing: "anthropic-key" }, tex.bot.card.bot);
  return {
    ...rest,
    status: setup && !view.paused && today?.state !== "paused" ? { tone: "waiting", words: setup } : { tone: now.tone, words: now.words },
    facts: [],
    // The gateway gives its list to its person alone: a thread can quote notes nobody else here may open.
    ...(tex.bot.mine ? { work: (preview: boolean) => <TexBotWork preview={preview} key={tex.bot.slug} io={tex.io} bot={tex.bot} mayAct={editable} /> } : {}),
    ...(limited
      ? {
          spend: (
            <Section head="Today">
              <View style={styles.pad}>
                <BotSpend run={run} now={today} editable={editable} onRaise={onRaise} />
              </View>
            </Section>
          ),
        }
      : {}),
    settings: (
      <>
        <Section head="How it runs">
          <View style={styles.pad}>
            <BotAnswersRows
              flash={flash}
              hasEnvironment={!!rows?.environment}
              key={tex.bot.slug}
              bot={tex.bot.name}
              props={tex.props}
              computers={tex.computers}
              readOnly={!editable || !tex.bot.mine}
              write={write}
              access={privateSetup ? <BotRunRows {...rows} sealedKey={needsKey ? { saved: false, billing: null, ends: null } : rows.sealedKey} only={["keys"]} names={{ keys: active.billing === "openrouter-key" ? "OpenRouter key" : "API key" }} /> : null}
            />
            {rows && !flash && editable && rows.run.billing === "subscription" && answers.with === "own" ? (
              <Note>OpenRouter key · Choose OpenRouter in Provider to use DeepSeek Flash on a dedicated computer.</Note>
            ) : null}
            {/* The gateway keeps a run order only for a card on Cloudflare, so any other has no backups to warn about. */}
            {rows !== null && cloudMayAnswer ? (
              <BotRunRows {...rows} run={{ ...rows.run, runsOn: "cloudflare" }} {...(rows.run.runsOn === "cloudflare" ? {} : { runOrder: false })} only={["environment"]} />
            ) : null}
            {rows !== null && onComputer(answers) ? <BotRunRows {...rows} only={cloudMayAnswer ? ["logins"] : ["environment", "logins"]} /> : null}
          </View>
        </Section>
        {rows && answers.with === "own" ? (
          <Section head="Runtime">
            <Fact label="Harness" value={harnessWords(rows.run)} />
            {!flash ? <Fact label="Model" value={modelWords(rows.run)} /> : null}
            {flash && active.billing === "openrouter-key" ? (
              <View style={styles.pad}>
                <TextLink label="DeepSeek Flash prices on OpenRouter" onPress={() => void Linking.openURL("https://openrouter.ai/deepseek/deepseek-v4.1-flash-1214").catch(() => undefined)} />
              </View>
            ) : null}
            {onComputer(answers) ? <Fact label="Box" value="Uses the computer" /> : null}
            <View style={styles.pad}>
              <BotRunRows {...rows} only={["box", "helpers"]} />
              <Note>The environment supplies tools and approved logins. The helper limit controls how many tasks can run together.</Note>
              {!limited && rows.run.billing === "subscription" ? <Note>Subscription use counts against your plan.</Note> : null}
            </View>
          </Section>
        ) : null}
        {!limited ? null : (
          <Section head="Limits">
            <View style={styles.pad}>
              {!flash ? <BotSpend run={run} now={today} editable={editable} onRaise={onRaise} /> : null}
              <BotLimit run={run} now={today} editable={editable} onLimit={(dollars) => write([["daily_limit", String(dollars)]])} />
            </View>
          </Section>
        )}
      </>
    ),
    ...(tex.bot.mine ? {} : { hint: `Only ${tex.bot.whose || "its person"} changes its setup.` }),
  };
}

/** Its work list; nothing at all from a gateway that has no list to give. */
function TexBotWork({ io, bot, mayAct, preview }: { preview: boolean; io: BotRunIO | undefined; bot: Bot; mayAct: boolean }) {
  const { work, act, reload } = useBotWork(io, bot.slug);
  if (work.state === "none") return preview ? null : <EmptyState headline="Work unavailable" />;
  return (
    <Section head={preview ? "Recent work" : "Work"}>
      <View style={styles.pad}>
        {work.state === "loading" ? (
          <Loading words={`Reading what ${bot.name} is working on`} />
        ) : work.state === "failed" ? (
          <EmptyState headline="Couldn't read its work" detail={work.why} action={{ label: "Try again", onPress: () => void reload(), testID: "bot-work-again" }} testID="bot-work-failed" />
        ) : (
          <BotWorkList preview={preview} bot={bot.name} items={work.items} mayAct={mayAct} act={act} />
        )}
      </View>
    </Section>
  );
}

function useOwnComputers(io: BotRunIO | undefined, on: boolean): readonly OwnComputer[] | null | undefined {
  const read = io?.computers;
  const [computers, setComputers] = useState<readonly OwnComputer[] | null | undefined>(undefined);
  useEffect(() => {
    if (!on || read === undefined) return;
    let live = true;
    void read().then(
      (next) => live && setComputers(next),
      () => live && setComputers(null),
    );
    return () => {
      live = false;
    };
  }, [on, read]);
  return computers;
}

const styles = StyleSheet.create({ pad: { paddingHorizontal: space.x5 } });

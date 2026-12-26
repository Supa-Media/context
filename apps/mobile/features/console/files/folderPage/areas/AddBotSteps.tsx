/**
 * Each step of Add a bot in the side panel (`AddBotPanel.tsx`; `projects/bot-runner`, mock 2): what it asks, drawn
 * from the same pieces as the Setup rows (`RunParts.tsx`).
 */

import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { BILLING_LABEL, HARNESSES, HARNESS_LABEL, MODELS, PLANS, dollars, modelOf, tokenWords, type Harness, type Plan, type RunsOn } from "@context/shared/src/botRunner.cjs";
import { anyComputerAllows, COMPUTER_NOTE } from "./botComputers";
import { ClaudeConnect } from "./ClaudeConnect";
import { Note, OptionRows, Ways } from "./RunParts";
import { computerAllowed, runsOnNote, ADD_STEPS, CLOUD_ONLY_WORDS, BILLING_META, PLAN_SHORT, SUMMARY_KEY, billingsFor, cloudAllowed, priceWords, summaryOf, type AddDraft, type AddStep } from "./runSetup";
import type { BotRunIO } from "./useBotRunIO";

export interface StepProps {
  step: AddStep;
  d: AddDraft;
  put: (patch: Partial<AddDraft>) => void;
  io: BotRunIO;
  /** The mail name the bot will have, which Claude's sign-in is started for. */
  mail: string;
  login: { loginId: string; code: string } | null;
  setLogin: (login: { loginId: string; code: string } | null) => void;
}

/** About how many tokens a day buys on a model, most of them input: input weighted two to one. */
export function tokensPerDay(limit: number, model: string): string {
  const found = modelOf(model);
  if (found === null) return "";
  return tokenWords((limit / ((2 * found.inPerM + found.outPerM) / 3)) * 1e6);
}

export function StepBody({ step, d, put, io, mail, login, setLogin }: StepProps) {
  const styles = useThemedStyles(makeStyles);
  // "A computer" is offered only to someone with a computer that takes their bots; until that is known the step is as it was.
  const [lent, setLent] = useState(false);
  const readComputers = io.computers;
  useEffect(() => {
    if (step !== "host" || readComputers === undefined) return;
    let live = true;
    void readComputers().then((computers) => live && setLent(anyComputerAllows(computers)), () => undefined);
    return () => {
      live = false;
    };
  }, [step, readComputers]);
  if (step === "name") {
    return (
      <>
        <TextField label="Name" size="sm" value={d.name} onChangeText={(name) => put({ name })} autoFocus placeholder="e.g. Ledger" testID="add-bot-name" />
        <TextField label="Role" optional size="sm" value={d.role} onChangeText={(role) => put({ role })} placeholder="e.g. Answers finance asks in Finance" testID="add-bot-role" />
      </>
    );
  }
  if (step === "harness") {
    return (
      <>
        <Ways<Harness> label="Harness" options={HARNESSES.filter(each => each !== "codex" && (each !== "antigravity" || !!io.managed)).map((each) => ({ id: each, label: HARNESS_LABEL[each] }))} value={d.harness} onPick={(harness) => put({ harness })} testID="add-bot-harness" />
        <Note>{d.harness==="antigravity" ? "Create paused with direct mail only. Connect Google after creation." : cloudAllowed(d.harness) ? "Runs on Cloudflare or your own machine." : `${CLOUD_ONLY_WORDS}: this one runs on your own machine.`}</Note>
      </>
    );
  }
  if (step === "model") {
    return (
      <>
        <OptionRows label="Model" options={MODELS.filter(model => model.provider !== "openai").map((model) => ({ id: model.id, label: model.label, meta: priceWords(model.id) }))} value={d.model} onPick={(model) => put({ model })} testID="add-bot-model" />
        <Note>Price per 1M tokens, in / out</Note>
      </>
    );
  }
  if (step === "billing") {
    return (
      <>
        <OptionRows label="Billing" options={billingsFor(d.model).map((each) => ({ id: each, label: BILLING_LABEL[each], meta: BILLING_META[each] }))} value={d.billing} onPick={(billing) => put({ billing })} testID="add-bot-billing" />
        <Note>{d.billing === "subscription" ? "Claude Code on your Claude Pro or Max plan. Its spend is estimated at API list prices." : "Paid per token with this bot's own key."}</Note>
      </>
    );
  }
  if (step === "connect") {
    return d.billing === "subscription" ? (
      <>
        <View style={styles.labelled}>
          <Text variant="treeMeta">Plan</Text>
          <Ways<Plan> label="Plan" options={PLANS.map((each) => ({ id: each, label: PLAN_SHORT[each] }))} value={d.plan} onPick={(plan) => put({ plan })} testID="add-bot-plan" />
        </View>
        <ClaudeConnect io={io} bot={mail} hold={setLogin} testID="add-bot-connect" />
        {login === null ? <Note>Or skip it and connect after Create.</Note> : null}
      </>
    ) : (
      <>
        <TextField label={BILLING_LABEL[d.billing]} labelHidden size="sm" value={d.secret} onChangeText={(secret) => put({ secret })} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="Paste the API key" testID="add-bot-key" />
        <Note>Kept sealed in the vault. Never shown again.</Note>
      </>
    );
  }
  if (step === "limit") {
    const amount = dollars(d.limit);
    return (
      <>
        <View style={styles.limit}>
          <Text variant="statValue">$</Text>
          <TextField label="Daily limit in dollars" labelHidden size="sm" containerStyle={styles.limitField} value={d.limit} onChangeText={(limit) => put({ limit })} inputMode="decimal" testID="add-bot-limit" />
          <Text variant="tree">a day</Text>
        </View>
        <Note>{amount === null ? "At the limit it pauses and mails you." : `About ${tokensPerDay(amount, d.model)} tokens a day on this model. At the limit it pauses and mails you.`}</Note>
      </>
    );
  }
  if (step === "host") {
    return (
      <>
        <Ways<RunsOn> label="Runs on" options={[{ id: "cloudflare", label: "Context managed", disabled: !cloudAllowed(d.harness) }, { id: "self-hosted", label: "Self-hosted" }, ...((lent && computerAllowed(d.harness)) || d.runsOn === "computer" ? [{ id: "computer" as const, label: "A computer" }] : [])]} value={d.runsOn} onPick={(runsOn) => put({ runsOn })} testID="add-bot-runs-on" />
        {!cloudAllowed(d.harness) ? <Note>{CLOUD_ONLY_WORDS}</Note> : null}
        <Note>{runsOnNote(d.runsOn, true)}</Note>
        {d.runsOn === "computer" ? <Note testID="add-bot-computer-note">{COMPUTER_NOTE}</Note> : null}
      </>
    );
  }
  return (
    <>
      <View testID="add-bot-summary">
        {ADD_STEPS.filter((each): each is Exclude<AddStep, "create"> => each !== "create").map((each) => (
          <View key={each} style={styles.summaryRow}>
            <Text variant="treeMeta" style={styles.summaryKey}>
              {SUMMARY_KEY[each]}
            </Text>
            <Text variant="tree" style={styles.summaryValue}>
              {summaryOf(each, d, login !== null)}
            </Text>
          </View>
        ))}
      </View>
      <Note>{d.runsOn === "self-hosted" ? "Nothing is created until its first check-in." : "Nothing runs until it has mail."}</Note>
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    labelled: { gap: 6 },
    limit: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    limitField: { width: 80 },
    summaryRow: { flexDirection: "row", alignItems: "baseline", gap: space.x3, paddingVertical: space.x2, borderBottomWidth: 1, borderBottomColor: colors.line },
    summaryKey: { width: 64, flexShrink: 0 },
    summaryValue: { flex: 1, color: colors.text },
  });

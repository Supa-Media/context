/**
 * How a bot runs, in its Setup (`projects/bot-runner`, "Editing setup and limits"): Harness, Model, Billing, Runs on,
 * Mail batch and Environment (on Cloudflare only: how long its mail waits so a burst is one run, and what its runs may
 * reach, `EnvironmentEditor.tsx`) and Keys, each a row its person clicks to edit in place, with "Applies on next wake", Cancel and Save under it. A
 * row writes its card line (`runSetup.ts` `runEdit`); a key or a Claude sign-in goes straight to the gateway, which
 * seals it in the vault and answers only its last four characters.
 *
 * v1 keeps one sealed credential per bot: the mock's shared subscriptions, Rename and fallbacks are left out.
 */

import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../../../../design/components/Icon";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { layout, radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { BILLINGS, BILLING_LABEL, HARNESSES, HARNESS_LABEL, PLANS, type Harness, type Plan, type RunSettings, type RunsOn } from "@context/shared/src/botRunner.cjs";
import type { PropertyChanges } from "../useFolderPage";
import { ClaudeConnect } from "./ClaudeConnect";
import { EnvironmentEditor } from "./EnvironmentEditor";
import { EditFoot, Note, OptionRows, Ways } from "./RunParts";
import { BATCH_RANGE_WORDS, CLOUD_ONLY_WORDS, BILLING_META, batchWords, PLAN_SHORT, billingWords, cloudAllowed, harnessWords, keyWords, modelWords, modelsFor, priceWords, runEdit, runsOnWords, type RunKey } from "./runSetup";
import type { BotRunIO } from "./useBotRunIO";

type RowId = "harness" | "model" | "billing" | "runs_on" | "batch" | "environment" | "keys";

export interface BotRunRowsProps {
  /** The bot's mail name, which the gateway keeps its run and key under. */
  slug: string;
  run: RunSettings;
  /** The environment its card names (`environment:`), or null. */
  environment: string | null;
  sealedKey: RunKey;
  io: BotRunIO;
  /** Writes the card's lines; answers why not, or null. */
  write: (changes: PropertyChanges) => Promise<string | null>;
  onSealed: (key: RunKey) => void;
}

export function BotRunRows({ slug, run, environment, sealedKey, io, write, onSealed }: BotRunRowsProps) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [open, setOpen] = useState<RowId | null>(null);
  const [reconnect, setReconnect] = useState(false);
  const toggle = (id: RowId) => {
    setReconnect(false);
    setOpen(open === id ? null : id);
  };
  const billing =
    run.billing === "subscription" && open !== "billing" ? (
      <Text variant="tree" style={styles.value} numberOfLines={1}>
        {`${billingWords(run)} · `}
        <TextLink
          label="Reconnect"
          onPress={() => {
            setReconnect(true);
            setOpen("billing");
          }}
          testID="bot-run-reconnect"
        />
      </Text>
    ) : (
      billingWords(run)
    );
  const rows: [RowId, string, React.ReactNode][] = [
    ["harness", "Harness", harnessWords(run)],
    ["model", "Model", modelWords(run)],
    ["billing", "Billing", billing],
    ["runs_on", "Runs on", runsOnWords(run.runsOn)],
    ...(run.runsOn === "cloudflare" ? ([["batch", "Mail batch", batchWords(run)], ["environment", "Environment", environment ?? "None"]] as [RowId, string, React.ReactNode][]) : []),
    ["keys", "Keys", keyWords(sealedKey)],
  ];
  const close = () => {
    setOpen(null);
    setReconnect(false);
  };
  return (
    <View testID="bot-run-rows">
      {rows.map(([id, label, value]) => {
        const on = open === id;
        return (
          <View key={id}>
            <Pressable
              role="button"
              aria-expanded={on}
              accessibilityLabel={`${label}, change`}
              onPress={() => toggle(id)}
              style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, (on || hovered) && styles.rowOn, on && styles.rowOpen]}
              testID={`bot-run-row-${id}`}
            >
              <Text variant="tree" style={styles.label}>
                {label}
              </Text>
              {typeof value === "string" ? (
                <Text variant="tree" style={styles.value} numberOfLines={1} testID={`bot-run-value-${id}`}>
                  {value}
                </Text>
              ) : (
                value
              )}
              <Icon name={on ? "chevronDown" : "chevronRight"} size={12} color={colors.muted} />
            </Pressable>
            {on ? (
              <View style={styles.editor} testID={`bot-run-editor-${id}`}>
                {id === "environment" ? <EnvironmentEditor slug={slug} environment={environment} io={io} write={write} close={close} /> : <Editor id={id} slug={slug} run={run} io={io} reconnect={reconnect} write={write} onSealed={onSealed} close={close} />}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function Editor({ id, slug, run, io, reconnect, write, onSealed, close }: { id: RowId; slug: string; run: RunSettings; io: BotRunIO; reconnect: boolean; write: BotRunRowsProps["write"]; onSealed: BotRunRowsProps["onSealed"]; close: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const [draft, setDraft] = useState<RunSettings>(run);
  const [secret, setSecret] = useState("");
  const [minutes, setMinutes] = useState(String(run.batchMinutes));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const put = (patch: Partial<RunSettings>) => setDraft({ ...draft, ...patch });
  const save = async () => {
    setBusy(true);
    let why: string | null;
    if (id === "keys") {
      if (secret.trim() === "") why = "Paste the new key first.";
      else {
        const answer = await io.key(slug, run.billing, secret.trim());
        why = "error" in answer ? answer.error : null;
        if (!("error" in answer)) onSealed({ saved: true, billing: run.billing, ends: answer.ends });
      }
    } else {
      const typed = id === "batch" ? Number(minutes.trim()) : draft.batchMinutes;
      const edit = id === "batch" && minutes.trim() === "" ? { error: BATCH_RANGE_WORDS } : runEdit(run, { ...draft, batchMinutes: typed });
      why = "error" in edit ? edit.error : edit.changes.length === 0 ? null : await write(edit.changes);
    }
    setBusy(false);
    setProblem(why);
    if (why === null) close();
  };
  const sub = run.billing === "subscription";
  return (
    <>
      {id === "harness" ? (
        <>
          <Ways<Harness> label="Harness" options={HARNESSES.map((each) => ({ id: each, label: HARNESS_LABEL[each] }))} value={draft.harness} onPick={(harness) => put({ harness })} testID="bot-run-harness" />
          {draft.runsOn === "cloudflare" && !cloudAllowed(draft.harness) ? <Note warn>{`${CLOUD_ONLY_WORDS}. Switch Runs on to Self-hosted first.`}</Note> : null}
        </>
      ) : null}
      {id === "model" ? (
        <>
          <OptionRows label="Model" options={modelsFor(run.billing).map((model) => ({ id: model.id, label: model.label, meta: priceWords(model.id) }))} value={draft.model} onPick={(model) => put({ model })} testID="bot-run-model" />
          <Note>Price per 1M tokens, in / out</Note>
        </>
      ) : null}
      {id === "billing" ? (
        <>
          <OptionRows label="Billing" options={BILLINGS.map((each) => ({ id: each, label: BILLING_LABEL[each], meta: BILLING_META[each] }))} value={draft.billing} onPick={(billing) => put({ billing, plan: billing === "subscription" ? (draft.plan ?? "max-20x") : null })} testID="bot-run-billing" />
          {draft.billing === "subscription" ? (
            <>
              <View style={styles.labelled}>
                <Text variant="treeMeta">Plan</Text>
                <Ways<Plan> label="Plan" options={PLANS.map((each) => ({ id: each, label: PLAN_SHORT[each] }))} value={draft.plan ?? "max-20x"} onPick={(plan) => put({ plan })} testID="bot-run-plan" />
              </View>
              <ClaudeConnect io={io} bot={slug} autoStart={reconnect} label={sub ? "Reconnect Claude account" : "Connect Claude account"} onDone={(ends) => onSealed({ saved: true, billing: "subscription", ends })} testID="bot-run-connect" />
            </>
          ) : (
            <Note>{`Paid per token with this bot's own key.${draft.billing !== run.billing ? " Paste it in Keys after saving." : ""}`}</Note>
          )}
        </>
      ) : null}
      {id === "runs_on" ? (
        <>
          <Ways<RunsOn> label="Runs on" options={[{ id: "cloudflare", label: "Cloudflare", disabled: !cloudAllowed(run.harness) }, { id: "self-hosted", label: "Self-hosted" }]} value={draft.runsOn} onPick={(runsOn) => put({ runsOn })} testID="bot-run-runs-on" />
          {!cloudAllowed(run.harness) ? <Note testID="bot-run-cloud-only">{CLOUD_ONLY_WORDS}</Note> : null}
          <Note>{draft.runsOn === "cloudflare" ? "1 instance, started when it has mail. No backup." : "Runs on your own machine with the runner. Setup below. No backup."}</Note>
        </>
      ) : null}
      {id === "batch" ? (
        <>
          <View style={styles.minutes}>
            <TextField label="Mail batch in minutes" labelHidden size="sm" style={styles.minutesBox} error={problem ?? undefined} value={minutes} onChangeText={setMinutes} onSubmitEditing={() => void save()} inputMode="numeric" autoFocus accessibilityLabel="Mail batch in minutes" testID="bot-run-batch-field" />
            <Text variant="treeMeta" style={styles.minutesUnit}>min</Text>
          </View>
          <Note>Mail waits up to this long, so several arrive as one run. A message from a person starts the run at once.</Note>
        </>
      ) : null}
      {id === "keys" ? (
        <>
          <TextField label={`New ${sub ? "token" : "key"}`} labelHidden size="sm" value={secret} onChangeText={setSecret} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder={`Paste a new ${sub ? "token" : "key"}`} accessibilityLabel={`New ${sub ? "token" : "key"}`} testID="bot-run-key-field" />
          <Note>Kept sealed in the vault. Never shown again.</Note>
        </>
      ) : null}
      {problem === null || id === "batch" ? null : (
        <Text variant="treeMeta" role="alert" style={styles.problem}>
          {problem}
        </Text>
      )}
      <EditFoot busy={busy} onCancel={close} onSave={() => void save()} testID={`bot-run-${id}`} />
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    labelled: { gap: space.x1 },
    // The unit sits beside the 72-wide box, not beside the field's error line under it.
    minutes: { position: "relative" },
    minutesBox: { width: 72 },
    minutesUnit: { position: "absolute", left: 72 + space.x2, top: 0, lineHeight: 28 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: layout.minTouchTarget, paddingHorizontal: space.x2, marginHorizontal: -space.x2, borderRadius: radii.sm },
    rowOn: { backgroundColor: colors.chipFill },
    rowOpen: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
    label: { flexGrow: 1, flexShrink: 0 },
    value: { color: colors.text, flexShrink: 1, maxWidth: "62%", textAlign: "right" },
    editor: { gap: space.x3, paddingTop: space.x1, paddingBottom: space.x3, paddingHorizontal: space.x2, marginHorizontal: -space.x2, marginBottom: space.x1, backgroundColor: colors.chipFill, borderBottomLeftRadius: radii.sm, borderBottomRightRadius: radii.sm },
    problem: { color: colors.critText },
  });

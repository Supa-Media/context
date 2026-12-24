/**
 * Add a bot, in the side panel under the bot runner flag (`projects/bot-runner`, mock 2; inline on a phone, where the
 * panel takes the page's place): name and role, harness, model, billing, its Claude account or key, the daily limit,
 * where it runs, then Create. Create writes the card the way "+ Add a bot" always has (`AreasView.tsx` `addBot`) with
 * the run lines added, then hands its key, or finishes its Claude sign-in, to the gateway for the new mail name.
 */

import { useState } from "react";
import type { AddDone } from "./addBotMemory";
import { Pressable, StyleSheet, View } from "react-native";
import { writeClipboard } from "../../../../design/clipboard";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { pointerType, radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { HARNESS_LABEL } from "@context/shared/src/botRunner.cjs";
import { StepBody } from "./AddBotSteps";
import { ClaudeConnect } from "./ClaudeConnect";
import { ADD_STEPS, START_DRAFT, fixDraft, stepProblem, stepTitle, type AddDraft } from "./runSetup";
import type { BotRunIO } from "./useBotRunIO";

export interface AddBotPanelProps {
  width: number;
  io: BotRunIO;
  /** The mail name a new bot of this name gets (`botFolders.cjs` `newBotMailName`). */
  mailFor: (name: string) => string;
  /** Writes its card; answers why not, or its mail name. */
  create: (d: AddDraft) => Promise<{ error: string } | { mail: string }>;
  /** Its setup prompt, for a self-hosted bot, once its card is read back. */
  promptFor: (mail: string) => string | null;
  onClose: () => void;
  /** The created step, kept above the page so a reload after Create keeps it (`addBotMemory.ts`). */
  remembered?: { draft: AddDraft; done: Done } | null;
  onCreated?: (draft: AddDraft, done: Done) => void;
  onAgain?: () => void;
}

type Done = AddDone;

import { GoogleSetup } from "./GoogleSetup";

export function AddBotPanel({ width, io, mailFor, create, promptFor, onClose, remembered = null, onCreated, onAgain }: AddBotPanelProps) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [d, setD] = useState<AddDraft>(remembered?.draft ?? START_DRAFT);
  const [at, setAt] = useState(0);
  const [login, setLogin] = useState<{ loginId: string; code: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(remembered?.done ?? null);
  const [copied, setCopied] = useState<string | null>(null);
  const google=d.harness==="antigravity";
  const steps=google?ADD_STEPS.filter(s=>["name","harness","limit","create"].includes(s)):ADD_STEPS;
  const step = steps[at]!;
  const put = (patch: Partial<AddDraft>) => setD(fixDraft({ ...d, ...patch }));
  const next = () => {
    const why = stepProblem(step, d);
    setProblem(why);
    if (why === null) setAt(at + 1);
  };
  const make = async () => {
    setBusy(true);
    const made = await create(d);
    if ("error" in made) {
      setBusy(false);
      return setProblem(made.error);
    }
    // The card is written; its credential goes to the gateway for the new mail name, sealed there.
    let after: string | null = null;
    let connected = false;
    if (!google && d.billing === "subscription" && login !== null) {
      const finished = await io.loginFinish(made.mail, login.loginId, login.code);
      connected = !("error" in finished);
      if ("error" in finished) after = `Its Claude account isn't connected yet: ${finished.error}`;
    } else if (d.billing !== "subscription" && d.secret.trim() !== "") {
      const sealed = await io.key(made.mail, d.billing, d.secret.trim());
      connected = !("error" in sealed);
      if ("error" in sealed) after = `Its key isn't saved yet: ${sealed.error} Add it in Setup, Keys.`;
    }
    setBusy(false);
    setProblem(null);
    const created = { mail: made.mail, connected, problem: after };
    setD({ ...d, secret: "" });
    setDone(created);
    onCreated?.({ ...d, secret: "" }, created);
  };
  const again = () => {
    onAgain?.();
    setD(START_DRAFT);
    setAt(0);
    setLogin(null);
    setDone(null);
    setProblem(null);
    setCopied(null);
  };
  // Only a bot its person runs themselves pastes a setup prompt: Context starts the others, in its cloud or on a lent computer.
  const prompt = done === null || d.runsOn !== "self-hosted" ? null : promptFor(done.mail);

  return (
    <View style={[styles.panel, { width: "100%", maxWidth: width }]} accessibilityLabel="Add a bot" testID="add-bot-panel">
      <View style={styles.head}>
        <View style={styles.ghost} aria-hidden>
          <Icon name="plus" size={16} />
        </View>
        <View style={styles.headText}>
          <Text variant="tree" style={styles.title} numberOfLines={1}>
            {done === null ? "Add a bot" : d.name.trim()}
          </Text>
          <Text variant="treeMeta" testID="add-bot-step-count">
            {done === null ? `Step ${at + 1} of ${steps.length}` : google ? "Direct mail" : d.runsOn === "cloudflare" ? "Starts on its first mail" : d.runsOn === "computer" ? "Starts when a computer has room" : "Not checking in yet"}
          </Text>
        </View>
        <Pressable onPress={onClose} accessibilityLabel="Close" style={styles.iconButton} testID="add-bot-close">
          <Icon name="close" size={16} />
        </Pressable>
      </View>

      {done !== null ? (
        <>
          <View style={styles.okLine}>
            <Icon name="check" size={16} color={colors.okText} />
            <Text variant="tree" style={styles.ok} testID="add-bot-created">{`${d.name.trim()} is added.`}</Text>
          </View>
          <Text variant="treeMeta">
            {google ? "Connect Google, test a model and resume when ready." : d.runsOn === "cloudflare" ? "Cloudflare starts it on its first mail or routine." : d.runsOn === "computer" ? "Its first mail or routine starts it on a computer that has room." : `Copy its setup prompt into ${HARNESS_LABEL[d.harness]} on your machine. It turns green here when it checks in.`}
          </Text>
          {done.problem === null ? null : (
            <Text variant="treeMeta" role="alert" style={styles.problem}>
              {done.problem}
            </Text>
          )}
          {google && io.managed ? <GoogleSetup bot={done.mail} request={io.managed} onSaved={()=>setDone({...done,connected:true})}/> : !google && d.billing === "subscription" && !done.connected ? <ClaudeConnect io={io} bot={done.mail} onDone={() => setDone({ ...done, connected: true, problem: null })} testID="add-bot-connect-after" /> : null}
          <View style={styles.actions}>
            {prompt === null ? null : <Button label={copied ?? "Copy setup prompt"} kind="primary" size="sm" onPress={() => void writeClipboard(prompt).then((ok) => setCopied(ok ? "Copied" : "Couldn't copy"))} testID="add-bot-copy-prompt" />}
            <TextLink label="Add another" onPress={again} testID="add-bot-again" />
          </View>
        </>
      ) : (
        <>
          <View style={styles.stepHead}>
            <View style={styles.progress} aria-hidden>
              {steps.map((each, index) => (
                <View key={each} style={[styles.bar, index <= at && styles.barDone]} />
              ))}
            </View>
            <Text variant="tree" style={styles.stepName} testID="add-bot-step-name">
              {stepTitle(step, d)}
            </Text>
          </View>
          <View style={styles.body}>
            <StepBody step={step} d={d} put={put} io={io} mail={mailFor(d.name.trim() || "bot")} login={login} setLogin={setLogin} />
          </View>
          {problem === null ? null : (
            <Text variant="treeMeta" role="alert" style={styles.problem}>
              {problem}
            </Text>
          )}
          <View style={styles.foot}>
            {at > 0 ? <Button label="Back" kind="quiet" size="sm" onPress={() => { setProblem(null); setAt(at - 1); }} testID="add-bot-back" /> : null}
            {step === "create" ? (
              <Button label={busy ? "Creating…" : "Create bot"} kind="primary" size="sm" disabled={busy} onPress={() => void make()} testID="add-bot-create" />
            ) : (
              <Button label="Next" kind="primary" size="sm" onPress={next} testID="add-bot-next" />
            )}
          </View>
        </>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { gap: space.x4 },
    head: { flexDirection: "row", alignItems: "center", gap: space.x3 },
    ghost: { width: 36, height: 36, borderRadius: radii.pill, borderWidth: 1, borderStyle: "dashed", borderColor: colors.lineStrong, alignItems: "center", justifyContent: "center" },
    headText: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    title: { fontSize: pointerType.lede, fontWeight: "600", color: colors.text },
    iconButton: { padding: space.x1, borderRadius: radii.sm },
    stepHead: { gap: space.x2 },
    progress: { flexDirection: "row", gap: space.x1 },
    bar: { flex: 1, height: 3, backgroundColor: colors.line },
    barDone: { backgroundColor: colors.text },
    stepName: { fontSize: pointerType.lede, fontWeight: "600", color: colors.text },
    body: { gap: space.x3 },
    foot: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: space.x2 },
    actions: { flexDirection: "row", alignItems: "center", gap: space.x3 },
    okLine: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    ok: { color: colors.okText },
    problem: { color: colors.critText },
  });

/**
 * How a bot runs, in its Setup (`projects/bot-runner`, "Editing setup and limits"): Harness, Model, Billing, Runs on,
 * Computer (on a computer only: which one, or any with room; `botComputers.ts`), Environment, Workspace and Mail batch (on Cloudflare only: what its runs may reach, `EnvironmentEditor.tsx`, whether
 * its files carry over, `WorkspaceRow.tsx`, and how long its mail waits so a burst is one run) and Keys, each a row its
 * person clicks to edit in place, with "Applies on next run", Cancel and Save under it. A
 * row writes its card line (`runSetup.ts` `runEdit`); a key or a Claude sign-in goes straight to the gateway, which
 * seals it in the vault and answers only its last four characters.
 *
 * Run order (`RunOrderRow.tsx`, SUPA-359) ranks the providers that back its main one up. v1
 * keeps one sealed credential per bot: the mock's shared subscriptions and Rename are left out.
 */

import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { TextField } from "../../../../design/components/Input";
import { StatusWords } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { densityFor } from "../../../../app/frame";
import { layout, radii, space, touchType } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { RowText, useRowVariant } from "./RowText";
import { BILLINGS, BILLING_LABEL, BOXES, BOX_SCALING, HARNESSES, HARNESS_LABEL, PLANS, boxFor, boxParts, type Harness, type Plan, type RunSettings, type RunsOn } from "@context/shared/src/botRunner.cjs";
import type { PropertyChanges } from "../useFolderPage";
import { ManagedHarness } from "./ManagedHarness";
import { ClaudeConnect } from "./ClaudeConnect";
import { EnvironmentEditor, environmentWords } from "./EnvironmentEditor";
import type { EnvironmentSummary } from "./environments";
import { workspaceWords, type KeptWorkspace } from "./runHealth";
import { WorkspaceEditor, type FreshControl } from "./WorkspaceRow";
import { RunOrderEditor, useRunOrder } from "./RunOrderRow";
import { orderValue } from "./runOrder";
import { OpenRouterPicker, useOpenRouterModels, type OpenRouterList } from "./OpenRouterPicker";
import { EditFoot, Note, OptionRows, Ways } from "./RunParts";
import { BotLoginsEditor, loginsWords, useBotLogins } from "./BotLogins";
import { COMPUTERS_ELSEWHERE_NOTE, COMPUTER_HELPER_NOTE, COMPUTER_NOTE, NO_COMPUTERS_NOTE, computerChoices, computerWords, noComputers, type RunComputer } from "./botComputers";
import { useOpenPanelApp } from "../../../aside/openPanelApp";
import { serverFlash, computerAllowed, computerOf, runsOnNote, HELPER_NOTE, helperEdit, BATCH_RANGE_WORDS, CLOUD_ONLY_WORDS, COMPUTER_ONLY_WORDS, BILLING_META, batchWords, PLAN_SHORT, billingWords, cloudAllowed, harnessWords, keyWords, modelWords, modelsFor, priceWords, runEdit, runsOnWords, type RunKey } from "./runSetup";
import type { BotRunIO } from "./useBotRunIO";

export type RowId = "harness" | "order" | "model" | "billing" | "runs_on" | "computer" | "logins" | "environment" | "workspace" | "batch" | "box" | "helpers" | "keys";

/** A row the panel asks to open, from its health line's fix; `n` changes on every ask, so the same row opens again. */
export interface RowAsk {
  readonly row: RowId;
  readonly reconnect?: boolean;
  readonly n: number;
}

export interface BotRunRowsProps {
  onSwitched?: (run: RunSettings) => void;
  /** The bot's mail name, which the gateway keeps its run and key under. */
  slug: string;
  /** What the page calls it; its mail name when absent. */
  name?: string;
  run: RunSettings;
  /** The environment its card names (`environment:`), or null. */
  environment: string | null;
  sealedKey: RunKey;
  io: BotRunIO;
  /** Writes the card's lines; answers why not, or null. */
  write: (changes: PropertyChanges) => Promise<string | null>;
  onSealed: (key: RunKey) => void;
  /** Its person's environments, for the Environment row's list. */
  environments: readonly EnvironmentSummary[];
  /** Reads the other people's, for the same list. */
  othersEnvironments?: () => Promise<readonly EnvironmentSummary[]>;
  /** Opens an environment in the Bots page's editor; absent where there is none. */
  onEditEnvironment?: (name: string | null) => void;
  /** Whether its workspace is kept, from the runner's status. */
  workspace: KeptWorkspace | undefined;
  fresh: FreshControl;
  ask?: RowAsk | null;
  /** The rows to draw, in their order: the panel splits them across its Setup groups. All of them when absent. */
  only?: readonly RowId[];
  /** What a row is called where its own word already means something else on the page. */
  names?: Partial<Record<RowId, string>>;
  /** Someone else's bot: each row reads its value and opens nothing. */
  readOnly?: boolean;
  /** The box-scaling flag the Box row reads: the runner's `BOX_SCALING` when absent; the e2e fixture turns it on. */
  boxScaling?: boolean;
  /** The bot is the reader's own, which a computer lent to "only mine" asks. True when absent: only its person edits these rows. */
  mine?: boolean;
  /** Opens its card and its environment's note, which the Logins row asks its person to read; absent where they can't be. */
  onOpenCard?: () => void;
  onOpenEnvironment?: () => void;
  /** Who is reading, for the Logins row alone. */
  reader?: string;
  /** It waits for its person to approve its logins, so there is a Logins row before the approval is read. */
  waitsForLogins?: boolean;
  /** Its logins were approved or taken back, so what it waits for may have changed. */
  onLogins?: () => void;
  /** Opens the Computers side panel from the Computer row's list; the rail's own way when absent. */
  onOpenComputers?: () => void;
  /** Opens the Environment row when a shared-login empty state asks for "Add one in Environment". */
  openEnvironmentRow?: () => void;
  /** `false` leaves the Run order row out (a bot the gateway keeps no order for). */
  runOrder?: boolean;
}

export function BotRunRows({ onSwitched, slug, name, run, environment, sealedKey, io, write, onSealed, environments, othersEnvironments, onEditEnvironment, workspace, fresh, ask = null, only, names = {}, readOnly = false, boxScaling = BOX_SCALING, mine = true, onOpenComputers, openEnvironmentRow, runOrder, onOpenCard, onOpenEnvironment, waitsForLogins = false, onLogins, reader }: BotRunRowsProps) {
  const styles = useThemedStyles(makeStyles);
  const onComputer = run.runsOn === "computer";
  const flash = serverFlash(run);
  // The workspace's computers, read once a computer is what it runs on: undefined while read, null when they couldn't be.
  const [computers, setComputers] = useState<readonly RunComputer[] | null | undefined>(undefined);
  const readComputers = io.computers;
  useEffect(() => {
    // Only the group that draws the Computer row asks, so a panel that splits the rows reads the list once.
    if (!onComputer || readComputers === undefined || (only !== undefined && !only.includes("computer"))) return;
    let live = true;
    void readComputers().then((next) => live && setComputers(next), () => live && setComputers(null));
    return () => {
      live = false;
    };
    // Which rows this group draws doesn't change while it is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onComputer, readComputers]);

  // Whether its person approved its logins there: theirs alone to read, and only the group that draws the row asks.
  const loginsHere = onComputer && mine && !readOnly && (only === undefined || only.includes("logins"));
  const logins = useBotLogins(io, { bot: slug, person: reader, active: loginsHere, about: JSON.stringify([run, environment]), waits: waitsForLogins });
  const loginsNow = loginsWords(logins);

  const compact = densityFor(useWindowDimensions().width) === "compact";
  // A bot Context runs on a plan's sign-in: any other has no order to set (`botOrder/order.js`).
  const ordered = (runOrder ?? true) && io.order !== undefined && run.runsOn === "cloudflare" && run.billing === "subscription";
  const order = useRunOrder(io, slug, ordered && (only === undefined || only.includes("order")), `${run.harness} ${run.billing} ${environment ?? ""}`);
  // OpenRouter's own names and prices, for the one group that draws the Model row of a bot on it.
  const openRouter = useOpenRouterModels(io, slug, run.billing === "openrouter-key" && (only === undefined || only.includes("model")));
  const [open, setOpen] = useState<RowId | null>(null);
  const [reconnect, setReconnect] = useState(false);
  useEffect(() => {
    if (ask === null || readOnly || (only !== undefined && !only.includes(ask.row))) return;
    setReconnect(ask.reconnect === true);
    setOpen(ask.row);
    // Only a new ask opens a row; which rows this group draws doesn't change while it is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask]);
  const toggle = (id: RowId) => {
    setReconnect(false);
    setOpen(open === id ? null : id);
  };
  // On a computer it runs on that computer's own sign-in, so there is none here to reconnect.
  const billing =
    !onComputer && run.harness === "claude-code" && run.billing === "subscription" && open !== "billing" && !readOnly ? (
      <View style={styles.linked}>
        <RowText style={styles.linkedWords}>{billingWords(run)}</RowText>
        <TextLink
          label="Reconnect"
          style={compact && { fontSize: touchType.ui }}
          onPress={() => {
            setReconnect(true);
            setOpen("billing");
          }}
          testID="bot-run-reconnect"
        />
      </View>
    ) : (
      billingWords(run)
    );
  const every: [RowId, string, React.ReactNode][] = [
    ["harness", "Harness", harnessWords(run)],
    ...(ordered ? ([["order", "Run order", orderValue(order.state)]] as [RowId, string, React.ReactNode][]) : []),
    ["model", "Model", flash ? "DeepSeek Flash" : openRouter.models?.find((each) => each.id === run.model)?.name ?? modelWords(run)],
    ["billing", "Billing", billing],
    ["runs_on", "Runs on", runsOnWords(run.runsOn)],
    ...(run.runsOn === "cloudflare"
      ? ([
          ["environment", "Environment", environmentWords(environment)],
          ["workspace", "Workspace", workspaceWords(workspace, fresh.fresh !== "no")],
          ["batch", "Mail batch", batchWords(run)],
          ["box", "Box", <BoxLine key="box" run={run} scaling={boxScaling} />],
          ["helpers", "Helper limit", String(run.helperLimit)],
        ] as [RowId, string, React.ReactNode][])
      : onComputer
        ? // On a computer: which one, and its helpers (its own subagents). No kept workspace, mail batch or box there; its environment and logins only where they reach a computer.
          ([
            ["computer", "Computer", computerWords(computerOf(run), computers)],
            ...(logins.row ? [["environment", "Environment", environmentWords(environment)], ["logins", "Logins", <LoginsLine key="logins" now={loginsNow} />]] : []),
            ["helpers", "Helper limit", String(run.helperLimit)],
          ] as [RowId, string, React.ReactNode][])
        : []),
    ["keys", ["antigravity","codex"].includes(run.harness) ? "Account" : flash && run.billing === "openrouter-key" ? "OpenRouter key" : "Keys", run.harness === "antigravity" ? "Google" : run.harness === "codex" ? "ChatGPT" : flash && sealedKey.saved && sealedKey.source !== "environment" ? `Saved · ${keyWords(sealedKey)}` : keyWords(sealedKey)],
  ];
  const rows = only === undefined ? every : only.flatMap((id) => every.filter(([each]) => each === id));
  const rowNodes = useRef<Partial<Record<RowId, View | null>>>({});
  // The editor goes with the button that closed it, so the keyboard goes back to its row (UI guide, section 11).
  const close = () => {
    if (open !== null) rowNodes.current[open]?.focus();
    setOpen(null);
    setReconnect(false);
  };
  return (
    <View testID="bot-run-rows">
      {rows.map(([id, own, value]) => {
        const label = names[id] ?? own;
        const on = open === id;
        // The box is read-only for everyone: it follows the card's helper_limit, edited on the Helper limit row.
        if (readOnly || id === "box" || (flash && id === "model")) {
          return (
            <View key={id} style={[styles.row, compact && styles.touchRow, id === "box" && styles.boxRow]} testID={`bot-run-row-${id}`}>
              <RowText label style={styles.label}>{label}</RowText>
              {typeof value === "string" ? <RowText style={styles.value} numberOfLines={1} testID={`bot-run-value-${id}`}>{value}</RowText> : value}
            </View>
          );
        }
        return (
          <View key={id}>
            <Pressable
              ref={(node) => void (rowNodes.current[id] = node)}
              role="button"
              aria-expanded={on}
              accessibilityLabel={`${label}, change`}
              onPress={() => toggle(id)}
              style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, compact && styles.touchRow, (on || hovered) && styles.rowOn, on && styles.rowOpen]}
              testID={`bot-run-row-${id}`}
            >
              <RowText label style={styles.label}>
                {label}
              </RowText>
              {typeof value === "string" ? (
                <RowText style={styles.value} numberOfLines={1} testID={`bot-run-value-${id}`}>
                  {value}
                </RowText>
              ) : (
                value
              )}
            </Pressable>
            {on ? (
              <View style={styles.editor} testID={`bot-run-editor-${id}`}>
                {io.managed && run.runsOn === "cloudflare" && (id === "harness" || (["antigravity","codex"].includes(run.harness) && ["billing","keys","model"].includes(id))) ? (
                  <ManagedHarness key={slug} bot={slug} run={run} request={io.managed} close={close} onSaved={value => onSwitched?.(value)} onOpenEnvironmentRow={openEnvironmentRow ?? (() => { if (open !== null) rowNodes.current[open]?.focus(); setOpen("environment"); setReconnect(false); })} />
                ) : id === "order" ? (
                  <RunOrderEditor control={order} />
                ) : id === "environment" ? (
                  <EnvironmentEditor ranked={ordered} environment={environment} environments={environments} {...(othersEnvironments === undefined ? {} : { others: othersEnvironments })} write={write} close={close} io={io} bot={slug} {...(onEditEnvironment === undefined ? {} : { onEdit: onEditEnvironment })} />
                ) : id === "logins" ? (
                  <BotLoginsEditor io={io} bot={slug} name={name ?? slug} control={logins} close={close} {...(onLogins === undefined ? {} : { onDone: onLogins })} {...(onOpenCard === undefined ? {} : { onCard: onOpenCard })} {...(onOpenEnvironment === undefined ? {} : { onEnvironment: onOpenEnvironment })} />
                ) : id === "workspace" ? (
                  <WorkspaceEditor workspace={workspace} control={fresh} />
                ) : (
                  <Editor id={id} openRouter={openRouter} slug={slug} run={run} io={io} reconnect={reconnect} write={write} onSealed={onSealed} close={close} computers={computers} mine={mine} {...(onOpenComputers === undefined ? {} : { onOpenComputers })} />
                )}
              </View>
            ) : null}
          </View>
        );
      })}
      {/* What a computer does not do yet, said once, under the group that names the computer. The Logins row says its own,
          so nothing is said here beside it, or until it is known which of the two is true. */}
      {onComputer && !logins.row && !logins.unknown && rows.some(([id]) => id === "computer") ? (
        <View style={styles.hint}>
          <Note testID="bot-run-computer-note">{flash ? "Context keeps the API key off the computer." : COMPUTER_NOTE}</Note>
        </View>
      ) : null}
    </View>
  );
}

const NBSP = "\u00a0";

/**
 * The box a run starts on and what it costs (SUPA-241; projects/bot-box-scaling/ui-spec.md): size, memory, vCPU, the
 * cost per running hour and the helper count, from the table and flag the runner reads. One Text, so a screen reader
 * reads the badge and the cost as one string; each item takes its own line, as the panel is too narrow for them all on one.
 */
function BoxLine({ run, scaling }: { run: RunSettings; scaling: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const box = boxFor(run.helperLimit, scaling);
  const [size, ...rest] = boxParts(box, run.helperLimit);
  const larger = box.instance !== BOXES[0]?.instance;
  return (
    <RowText style={[styles.value, styles.box]} testID="bot-run-value-box">
      {size}
      {larger ? " · " : null}
      {larger ? <RowText style={styles.badge} testID="bot-run-box-larger">Larger than default</RowText> : null}
      {/* No-break spaces inside each item, so a line never breaks as "10 / helpers". */}
      {rest.map((part) => "\n" + part.replace(/ /g, NBSP)).join("")}
    </RowText>
  );
}

/** The Logins row's value: words with their icon, on a second line where they need one. Nothing until it is known. */
function LoginsLine({ now }: { now: ReturnType<typeof loginsWords> }) {
  const styles = useThemedStyles(makeStyles);
  const variant = useRowVariant();
  if (now === null) return null;
  return (
    <View style={styles.logins}>
      <StatusWords tone={now.tone} variant={variant} testID="bot-run-value-logins">
        {now.words}
      </StatusWords>
    </View>
  );
}

function Editor({ id, openRouter, slug, run, io, reconnect, write, onSealed, close, computers, mine, onOpenComputers }: { id: RowId; openRouter: OpenRouterList; slug: string; run: RunSettings; io: BotRunIO; reconnect: boolean; write: BotRunRowsProps["write"]; onSealed: BotRunRowsProps["onSealed"]; close: () => void; computers: readonly RunComputer[] | null | undefined; mine: boolean; onOpenComputers?: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const compact = densityFor(useWindowDimensions().width) === "compact";
  const openPanel = useOpenPanelApp();
  // A phone has no side panel to open the computers in, so it says where they are instead.
  const openComputers = onOpenComputers ?? (compact ? undefined : () => openPanel("computers"));
  const [draft, setDraft] = useState<RunSettings>(run);
  const [secret, setSecret] = useState("");
  const [helpers, setHelpers] = useState(String(run.helperLimit));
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
    } else if (id === "helpers") {
      const edit = helperEdit(run, helpers);
      why = "error" in edit ? edit.error : edit.changes.length === 0 ? null : await write(edit.changes);
    } else {
      const typed = id === "batch" ? Number(minutes.trim()) : draft.batchMinutes;
      const edit = id === "batch" && minutes.trim() === "" ? { error: BATCH_RANGE_WORDS } : runEdit(run, { ...draft, batchMinutes: typed });
      why = "error" in edit ? edit.error : edit.changes.length === 0 ? null : await write(edit.changes);
    }
    setBusy(false);
    setProblem(why);
    if (why === null) close();
  };
  const preview = id === "billing" || id === "runs_on" || id === "harness" ? runEdit(run, draft) : null;
  const changed = preview && "changes" in preview ? preview.changes : [];
  const changedModel = changed.find(([field]) => field === "model")?.[1];
  const sub = run.billing === "subscription";
  const flash = id === "keys" && serverFlash(run);
  return (
    <>
      {id === "harness" ? (
        <>
          <Ways<Harness> label="Harness" options={HARNESSES.filter(each => each !== "codex" && each !== "antigravity").map((each) => ({ id: each, label: HARNESS_LABEL[each] }))} value={draft.harness} onPick={(harness) => put({ harness })} testID="bot-run-harness" />
          {draft.runsOn === "cloudflare" && !cloudAllowed(draft.harness) ? <Note warn>{`${CLOUD_ONLY_WORDS}. Switch Runs on to Self-hosted first.`}</Note> : null}
          {draft.runsOn === "computer" && !computerAllowed(draft.harness) ? <Note warn>{`${COMPUTER_ONLY_WORDS}. Switch Runs on first.`}</Note> : null}
        </>
      ) : null}
      {id === "model" && run.billing === "openrouter-key" ? (
        <OpenRouterPicker list={openRouter} own={run.model} value={draft.model} onPick={(model) => put({ model })} />
      ) : id === "model" ? (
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
            <Note>{draft.billing === "openrouter-key" ? "Uses the environment’s OpenRouter key unless this bot has its own." : `Paid per token with this bot's own key.${draft.billing !== run.billing ? " Paste it in Keys after saving." : ""}`}</Note>
          )}
        </>
      ) : null}
      {id === "runs_on" ? (
        <>
          {/* Three places, as rows like the Computer row's list: side by side they wrapped to a second line in the panel. */}
          <OptionRows<RunsOn> label="Runs on" options={[{ id: "cloudflare", label: "Context managed", disabled: !cloudAllowed(run.harness) }, { id: "self-hosted", label: "Self-hosted" }, ...(io.computers !== undefined || run.runsOn === "computer" ? [{ id: "computer" as const, label: "A computer", disabled: !computerAllowed(run.harness) }] : [])]} value={draft.runsOn} onPick={(runsOn) => put({ runsOn })} testID="bot-run-runs-on" />
          {!cloudAllowed(run.harness) ? <Note testID="bot-run-cloud-only">{CLOUD_ONLY_WORDS}</Note> : null}
          <Note>{runsOnNote(draft.runsOn)}</Note>
        </>
      ) : null}
      {id === "computer" ? (
        <>
          <OptionRows label="Computer" options={computerChoices(computers ?? [], mine)} value={computerOf(draft)} onPick={(computer) => put({ computer })} testID="bot-run-computer" />
          {computers === null ? <Note>The computers couldn’t be read. Any with room still works.</Note> : null}
          {noComputers(computers) ? <Note testID="bot-run-no-computers">{NO_COMPUTERS_NOTE}</Note> : null}
          {openComputers === undefined ? <Note testID="bot-run-computers-elsewhere">{COMPUTERS_ELSEWHERE_NOTE}</Note> : <TextLink label="Open Computers" onPress={openComputers} testID="bot-run-open-computers" />}
        </>
      ) : null}
      {id === "helpers" ? (
        <>
          <TextField label="Helper limit" labelHidden size="md" style={styles.minutesBox} error={problem ?? undefined} value={helpers} onChangeText={setHelpers} onSubmitEditing={() => void save()} inputMode="numeric" autoFocus accessibilityLabel="Helper limit" testID="bot-run-helpers-field" />
          <Note>{HELPER_NOTE}</Note>
          {run.runsOn === "computer" ? <Note testID="bot-run-helpers-computer">{COMPUTER_HELPER_NOTE}</Note> : null}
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
          {run.billing === "openrouter-key" ? <Note>A key saved here takes priority over the environment’s key.</Note> : null}
          <TextField label={`New ${sub ? "token" : "key"}`} labelHidden size={flash ? "lg" : "sm"} error={problem ?? undefined} value={secret} {...(flash && !busy ? { onSubmitEditing: () => void save() } : {})} onChangeText={setSecret} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder={`Paste a new ${sub ? "token" : "key"}`} accessibilityLabel={`New ${sub ? "token" : "key"}`} testID="bot-run-key-field" />
          <Note>Kept sealed in the vault. Never shown again.</Note>
        </>
      ) : null}
      {problem === null || id === "keys" || id === "batch" || id === "helpers" ? null : (
        <Text variant="treeMeta" role="alert" style={styles.problem}>
          {problem}
        </Text>
      )}
      {changedModel ? <Note warn>{`Saving also changes the model to ${changedModel}.`}</Note> : null}
      {changed.some(([field, value]) => field === "plan" && value === null) ? <Note warn>Saving clears the subscription plan.</Note> : null}
      <EditFoot touch={(id === "keys" || id === "helpers") && compact} busy={busy} onCancel={close} onSave={() => void save()} testID={`bot-run-${id}`} />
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
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 36, paddingHorizontal: space.x2, marginHorizontal: -space.x2, borderRadius: radii.sm },
    touchRow: { minHeight: layout.minTouchTarget },
    rowOn: { backgroundColor: colors.chipFill },
    rowOpen: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
    label: { flexGrow: 1, flexShrink: 0 },
    value: { color: colors.text, flexShrink: 1, maxWidth: "62%", textAlign: "right" },
    // Its value ends in a link, which goes to a second line in a narrow panel and is never cut.
    linked: { flexShrink: 1, flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center", columnGap: space.x2 },
    linkedWords: { color: colors.text },
    editor: { gap: space.x3, paddingTop: space.x1, paddingBottom: space.x3, paddingHorizontal: space.x2, marginHorizontal: -space.x2, marginBottom: space.x1, backgroundColor: colors.chipFill, borderBottomLeftRadius: radii.sm, borderBottomRightRadius: radii.sm },
    problem: { color: colors.critText },
    // Two lines of words keep the room above and below them that one line has.
    logins: { flexShrink: 1, maxWidth: "62%", alignItems: "flex-end", paddingVertical: space.x2 },
    box: { maxWidth: "100%" },
    // Its label sits on the first of its lines.
    boxRow: { alignItems: "flex-start", paddingVertical: space.x1 },
    badge: { color: colors.text, fontWeight: "600" },
    hint: { paddingTop: space.x1 },
  });

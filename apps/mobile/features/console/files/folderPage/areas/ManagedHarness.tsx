import { GoogleSetup } from "./GoogleSetup";
import { createElement, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Linking, Platform, View, useWindowDimensions } from "react-native";
import { HARNESS_LABEL, modelOf, type RunSettings } from "@context/shared/src/botRunner.cjs";
import { Button } from "../../../../design/components/Button";
import { SolidButton } from "../../../../design/components/SolidButton";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { densityFor } from "../../../../app/frame";
import { Note, OptionRows, Ways } from "./RunParts";
import type { ManagedSetup, SetupAnswer, TestedProvider } from "./useBotRunIO";

const choices = [
  { id: "claude-code", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "antigravity", label: "Antigravity" },
] as const;
type Target = (typeof choices)[number]["id"];
type ProviderId = "claude" | "codex" | "google";
const PROVIDER_OF: Record<Target, ProviderId> = { "claude-code": "claude", codex: "codex", antigravity: "google" };
const labelOf = (model: string) => modelOf(model)?.label ?? model;

/** One name per provider for the shared-login list and sentences (the picker keeps its own "Antigravity" button). */
function displayName(value: string | undefined): string {
  if (value === "claude" || value === "claude-code") return "Claude Code";
  if (value === "codex") return "Codex";
  if (value === "google" || value === "antigravity") return "Google";
  return (value !== undefined && HARNESS_LABEL[value as keyof typeof HARNESS_LABEL]) || value || "";
}
const planOf = (provider: ProviderId) => (provider === "codex" ? "ChatGPT" : provider === "claude" ? "Claude" : "Google");
const sharedNameOf = (provider: ProviderId) => (provider === "codex" ? "ChatGPT" : provider === "claude" ? "Claude" : "Google");

export function ManagedHarness({
  bot,
  run,
  request,
  close,
  onSaved,
  onOpenEnvironmentRow,
}: {
  bot: string;
  run: RunSettings;
  request: ManagedSetup;
  close: () => void;
  onSaved: (value: RunSettings) => void;
  /** Opens the bot's Environment row (the shared-login empty state's "Add one in Environment"). */
  onOpenEnvironmentRow?: () => void;
}) {
  const compact = densityFor(useWindowDimensions().width) === "compact";
  const [target, pick] = useState<"codex" | "claude-code" | "antigravity">(run.harness === "antigravity" ? "antigravity" : "codex");
  const [info, setInfo] = useState<SetupAnswer>({});
  const [login, setLogin] = useState<SetupAnswer>();
  const [models, setModels] = useState<string[]>([]);
  const [codexList, setCodexList] = useState<string[] | null>(null);
  const [model, select] = useState("");
  const [test, setTest] = useState<SetupAnswer>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [retryAt, setRetryAt] = useState<number | undefined>(undefined);
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState("");
  const generation = useRef(0);
  const root = useRef<View>(null);
  const sharedMode = info.shared !== undefined;
  const providerId = PROVIDER_OF[target];
  const ownHere = sharedMode ? info.own?.[providerId] === true : false;
  const codex = target === "codex";
  const current = info.current ?? run;
  const chosen = codex ? model : target === "claude-code" ? info.previous : sharedMode && !ownHere ? model : undefined;
  const size = compact ? "lg" : "sm";
  const errorWords =
    error !== "" && retryAt !== undefined
      ? `${error} Try again after ${new Date(retryAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
      : error;

  async function ask(op: string, data: Record<string, string>, title: string) {
    const id = ++generation.current;
    setBusy(title);
    setError("");
    setRetryAt(undefined);
    const answer = await request({ bot, op, ...data }).catch((): SetupAnswer => ({ error: "Couldn’t reach Setup. Try again." }));
    if (id !== generation.current) return;
    setBusy("");
    if (answer.error) {
      setError(answer.error);
      if (typeof answer.retryAt === "number" && Number.isFinite(answer.retryAt)) setRetryAt(answer.retryAt);
      return;
    }
    return answer;
  }

  function needsCodex(status: SetupAnswer): boolean {
    if (status.shared === undefined) return status.connected === true;
    if (status.own?.codex === true) return status.connected === true;
    return (status.shared.codex?.count ?? 0) > 0;
  }

  function modelFor(which: Target, status: SetupAnswer, list: string[] | null): string {
    const saved = status.current ?? run;
    if (which === "codex") {
      const rows = list ?? [];
      return rows.includes(saved.model) && saved.harness === "codex" ? saved.model : rows[0] ?? "";
    }
    if (which === "claude-code") return status.previous ?? (saved.harness === "claude-code" ? saved.model : "");
    const rows = status.shared?.google?.models ?? [];
    return rows.includes(saved.model) && saved.harness === "antigravity" ? saved.model : rows[0] ?? "";
  }

  async function fetchCodexModels(status: SetupAnswer) {
    const list = await ask("models", { harness: "codex" }, "Checking available models…");
    const rows = list?.models ?? [];
    setCodexList(rows);
    select(modelFor("codex", status, rows));
  }

  async function read(force = false) {
    const status = await ask("status", { harness: "codex" }, "Checking account…");
    if (!status) return;
    setInfo(status);
    const saved = status.current ?? run;
    if (saved.harness !== run.harness || saved.model !== run.model) onSaved(saved);
    if (status.shared === undefined) {
      if (!status.connected || (!force && target === "antigravity")) return;
      const list = await ask("models", { harness: "codex" }, "Checking available models…");
      if (list?.models) {
        setModels(list.models);
        select(list.models.includes(saved.model) ? saved.model : "");
      }
      return;
    }
    // Shared-login status answer (SUPA-361): prepare the picked provider's models and choice.
    if (target === "codex") {
      if (needsCodex(status)) await fetchCodexModels(status);
      else {
        setCodexList([]);
        select("");
      }
    } else if (target === "claude-code") {
      select(modelFor("claude-code", status, null));
    } else if (target === "antigravity" && !(status.own?.google === true)) {
      select(modelFor("antigravity", status, null));
    }
  }
  useEffect(() => {
    void read();
    return () => {
      generation.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot]);

  useEffect(() => {
    if (!test?.testId) return;
    if (Platform.OS === "web") {
      const box = root.current as unknown as HTMLElement | null;
      box?.querySelector<HTMLElement>('[data-testid="managed-apply"]')?.focus();
    } else {
      AccessibilityInfo.announceForAccessibility("Test passed");
    }
  }, [test]);

  async function start() {
    setTest(undefined);
    setRetryAt(undefined);
    const answer = await ask("login-start", { harness: "codex" }, "Starting sign-in…");
    if (answer?.loginId && answer.code) setLogin(answer);
  }
  async function check() {
    if (!login?.loginId) return;
    const answer = await ask("device-check", { loginId: login.loginId }, "Checking sign-in…");
    if (answer?.state === "pending") {
      setError("Finish signing in with OpenAI, then check again.");
      return;
    }
    setLogin(undefined);
    if (answer?.state === "connected") {
      setModels([]);
      setCodexList(null);
      await read();
    }
  }
  async function probe() {
    if (!chosen) return;
    setTest(undefined);
    setRetryAt(undefined);
    setTest(await ask("test", { harness: target, model: chosen }, "Testing in a fresh box…"));
  }
  async function apply() {
    if (!test?.testId || !test.revision) return;
    const id = ++generation.current;
    setBusy("Saving…");
    setError("");
    setRetryAt(undefined);
    const answer = await request({
      bot,
      op: "switch",
      ...(target === "antigravity" ? { harness: "antigravity" } : {}),
      testId: test.testId,
      revision: test.revision,
    }).catch((): SetupAnswer => ({ error: "Couldn’t reach Setup. Try again." }));
    if (id !== generation.current) return;
    setBusy("");
    if (answer.error) {
      setError(answer.error);
      setTest(undefined);
      const status = await request({ bot, op: "status", harness: "codex" }).catch(() => undefined);
      if (status && !status.error) setInfo((prev) => ({ ...prev, ...status, shared: status.shared ?? prev.shared, own: status.own ?? prev.own }));
      return;
    }
    setTest(undefined);
    if (answer.current) {
      onSaved(answer.current);
      setInfo({ ...info, current: answer.current });
      setDone(
        sharedMode
          ? displayName(answer.current.harness) + " · " + labelOf(answer.current.model) + " on the next run."
          : HARNESS_LABEL[answer.current.harness] + " · " + labelOf(answer.current.model) + " on the next run.",
      );
    }
  }
  async function disconnect() {
    if (!info.revision) return;
    const answer = await ask("disconnect", { harness: "codex", revision: info.revision }, "Disconnecting…");
    setConfirm(false);
    if (answer?.ok) {
      setModels([]);
      setCodexList(null);
      setTest(undefined);
      await read();
    }
  }
  function chooseTarget(id: Target) {
    if (!sharedMode) {
      if (id === "codex" && target === "antigravity" && info.connected) void read(true);
      pick(id);
      setError("");
      setRetryAt(undefined);
      setTest(undefined);
      return;
    }
    pick(id);
    setError("");
    setRetryAt(undefined);
    setTest(undefined);
    if (id === "codex") {
      if (needsCodex(info)) {
        if (codexList !== null) select(modelFor("codex", info, codexList));
        else void fetchCodexModels(info);
      } else {
        setCodexList([]);
        select("");
      }
    } else if (id === "claude-code") {
      select(modelFor("claude-code", info, codexList));
    } else {
      select(modelFor("antigravity", info, codexList));
    }
  }

  const action = (label: string, onPress: () => void, danger = false) => (
    <SolidButton
      testID="managed-apply"
      size={size}
      {...(danger ? { tone: "danger" as const } : {})}
      label={label}
      onPress={onPress}
    />
  );

  const header = (showCurrent: boolean) =>
    showCurrent ? (
      <Note>
        {info.active
          ? "Running now · " + labelOf(info.active.model)
          : "Current · " + displayName(current.harness) + " · " + labelOf(current.model)}
      </Note>
    ) : null;

  const sharedTargetBlock = () => {
    const env = info.environment ?? "its environment";
    const count = info.shared?.[providerId]?.count ?? 0;
    if (count === 0) {
      return (
        <>
          <Note>{`No shared ${sharedNameOf(providerId)} login in ${env} yet.`}</Note>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.x4 }}>
            <SolidButton testID="managed-add-environment" size={size} label="Add one in Environment" onPress={() => onOpenEnvironmentRow?.()} />
          </View>
          {providerId === "codex" ? <TextLink label="Sign in for this bot only" onPress={start} testID="managed-own-signin" /> : null}
        </>
      );
    }
    const rows =
      providerId === "codex"
        ? codexList ?? []
        : providerId === "google"
          ? info.shared?.google?.models ?? []
          : [];
    return (
      <>
        <Note>
          {providerId === "codex"
            ? `Uses the shared ChatGPT logins in ${env} (${count}).`
            : providerId === "claude"
              ? `Uses the shared Claude logins in ${env} (${count}), with ${labelOf(info.previous ?? chosen ?? "")}.`
              : `Uses the shared Google logins in ${env} (${count}). AI credit overages are off.`}
        </Note>
        {providerId === "google" ? null : rows.length === 0 && providerId === "codex" && codexList === null ? (
          <Note>Checking available models…</Note>
        ) : rows.length === 0 && providerId === "codex" ? (
          <TextLink label="Retry models" onPress={() => void fetchCodexModels(info)} testID="managed-retry-models" />
        ) : (
          <OptionRows
            options={rows.map((id) => ({ id, label: providerId === "google" ? id : labelOf(id) }))}
            label={providerId === "google" ? "Model" : "OpenAI model"}
            testID="managed-model"
            value={model}
            onPick={(id) => {
              select(id);
              setTest(undefined);
              setError("");
              setRetryAt(undefined);
            }}
          />
        )}
        {providerId === "google" ? null : (
          <Note>
            {providerId === "codex"
              ? "Testing uses a small amount of a shared ChatGPT plan."
              : "Testing uses a small amount of a shared Claude plan."}
          </Note>
        )}
      </>
    );
  };

  const ownTargetBlock = () =>
    target === "antigravity" ? (
      <GoogleSetup
        bot={bot}
        request={request}
        onSaved={(value) => {
          setInfo((prev) => ({ ...prev, current: value }));
          onSaved(value);
        }}
      />
    ) : codex ? (
      !info.connected ? (
        <>
          <Note>Use your ChatGPT plan. Enable device login in ChatGPT security settings first.</Note>
          {action("Sign in with ChatGPT", start)}
        </>
      ) : (
        <>
          <Note>ChatGPT connected</Note>
          {(codexList ?? models).length ? (
            <OptionRows
              options={(codexList ?? models).map((id) => ({ id, label: labelOf(id) }))}
              label="OpenAI model"
              testID="managed-model"
              value={model}
              onPick={(id) => {
                select(id);
                setTest(undefined);
                setError("");
              }}
            />
          ) : (
            <TextLink label="Retry models" onPress={read} />
          )}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.x4 }}>
            <TextLink label="Reconnect" onPress={start} />
            <TextLink label="Disconnect" onPress={() => setConfirm(true)} />
          </View>
        </>
      )
    ) : (
      <Note>
        {current.harness === "claude-code"
          ? "Already using Claude Code."
          : "Restore " + labelOf(info.previous ?? "Claude Code") + " with the previous account."}
      </Note>
    );

  const testBlock = () => {
    if (!sharedMode) {
      return chosen && (codex ? models.includes(chosen) : current.harness !== "claude-code") ? (
        test?.testId ? (
          <>
            <Note>Test passed. The next run uses your choice. Files, memory and mail stay with this bot.</Note>
            {action("Use " + labelOf(chosen), apply)}
          </>
        ) : (
          <>
            <Note>
              {codex ? "Testing uses a small amount of your ChatGPT allowance." : "Testing uses your previous plan or key."}
            </Note>
            {action("Test connection", probe)}
          </>
        )
      ) : null;
    }
    if (retryAt !== undefined) {
      return action("Try again", () => {
        if (chosen) void probe();
        else void read(true);
      });
    }
    if (target === "antigravity" && ownHere) return null;
    if (!ownHere && (info.shared?.[providerId]?.count ?? 0) === 0) return null;
    if (!chosen) return null;
    if (target === "claude-code" && current.harness === "claude-code") return null;
    return (
      <>
        {action(
          retryAt !== undefined ? "Try again" : target === "antigravity" ? "Test model" : "Test connection",
          probe,
        )}
      </>
    );
  };

  const sharedPassed = () => {
    const rows: readonly TestedProvider[] =
      test?.tries ?? [{ id: providerId, name: displayName(target), harness: target, model: chosen ?? model }];
    const usesSharedPlan = !ownHere;
    return (
      <>
        <Text variant="treeMeta" role="status" testID="managed-passed">
          Test passed. From the next run, this bot tries:
        </Text>
        {createElement(
          "ol",
          { role: "list", "data-testid": "managed-tries", style: { listStyle: "none", margin: 0, padding: 0 } },
          rows.map((row, index) =>
            createElement(
              "li",
              { key: row.id, "data-testid": `managed-try-${row.id}` },
              index === 0 && row.model ? `${row.name} · ${labelOf(row.model)}` : row.name,
            ),
          ),
        )}
        {test?.cardHadFallbacks === false && test?.sharedOnly === true ? (
          <Text variant="treeMeta" testID="managed-backup-note">
            {`${displayName(test.oldMain)} becomes the backup: if ${displayName(test.newMain)} can’t run, this bot tries it next.`}
          </Text>
        ) : null}
        {test?.cardHadFallbacks === false && test?.sharedOnly === false ? (
          <Text variant="treeMeta" testID="managed-backup-note">
            {`No backups. ${displayName(test.oldMain)} will no longer be one, so if ${displayName(test.newMain)} can’t run, this bot has nothing else to try.`}
          </Text>
        ) : null}
        {usesSharedPlan ? (
          <Text variant="treeMeta" testID="managed-plan-note">
            {`Its work will count against the shared ${planOf(providerId)} plans first.`}
          </Text>
        ) : null}
        {action("Use " + labelOf(chosen ?? model), apply)}
      </>
    );
  };

  const sharedBody = () => (
    <>
      {done ? (
        <Text variant="treeMeta" role="status" testID="managed-done">{done}</Text>
      ) : (
        <>
          {header(true)}
          {errorWords ? (
            <Text variant="tree" role="alert" testID="managed-error">
              {errorWords}
            </Text>
          ) : null}
          {busy ? (
            <Text variant="treeMeta" role="status" testID="managed-busy">{busy}</Text>
          ) : null}
          {confirm ? (
            <>
              <Note>Disconnect ChatGPT for this bot? Any current run can finish. Future Codex runs will wait.</Note>
              {action("Disconnect ChatGPT", disconnect, true)}
            </>
          ) : login ? (
            <>
              <Note>Enter this code on OpenAI’s device page. Keep it private.</Note>
              <Text variant="body" selectable>
                {login.code}
              </Text>
              <TextLink
                label="Open OpenAI"
                onPress={() =>
                  void Linking.openURL("https://auth.openai.com/codex/device").catch(() =>
                    setError("Open auth.openai.com/codex/device in your browser."),
                  )
                }
              />
              {action("Check sign-in", check)}
              <TextLink label="Start over" onPress={start} />
            </>
          ) : !info.revision ? (
            action("Try again", read)
          ) : (
            <>
              <Ways label="Use on next run" options={choices} value={target} onPick={chooseTarget} testID="managed-choice" />
              {test?.testId ? (
                sharedPassed()
              ) : (
                <>
                  {retryAt !== undefined ? null : ownHere ? ownTargetBlock() : sharedTargetBlock()}
                  {testBlock()}
                </>
              )}
            </>
          )}
        </>
      )}
    </>
  );

  const legacyBody = () => (
    <>
      {done ? (
        <Note>{done}</Note>
      ) : (
        <>
          {target !== "antigravity" ? (
            <Note>
              {info.active
                ? "Running now · " + labelOf(info.active.model)
                : "Current · " + HARNESS_LABEL[current.harness] + " · " + labelOf(current.model)}
            </Note>
          ) : null}
          {error ? (
            <Text variant="tree" role="alert">
              {error}
            </Text>
          ) : null}
          {busy ? (
            <Note>{busy}</Note>
          ) : confirm ? (
            <>
              <Note>Disconnect ChatGPT for this bot? Any current run can finish. Future Codex runs will wait.</Note>
              {action("Disconnect ChatGPT", disconnect, true)}
            </>
          ) : login ? (
            <>
              <Note>Enter this code on OpenAI’s device page. Keep it private.</Note>
              <Text variant="body" selectable>
                {login.code}
              </Text>
              <TextLink
                label="Open OpenAI"
                onPress={() =>
                  void Linking.openURL("https://auth.openai.com/codex/device").catch(() =>
                    setError("Open auth.openai.com/codex/device in your browser."),
                  )
                }
              />
              {action("Check sign-in", check)}
              <TextLink label="Start over" onPress={start} />
            </>
          ) : !info.revision ? (
            action("Try again", read)
          ) : (
            <>
              <Ways label="Use on next run" options={choices} value={target} onPick={chooseTarget} testID="managed-choice" />
              {ownTargetBlock()}
              {testBlock()}
            </>
          )}
        </>
      )}
    </>
  );

  const canClose = !busy || (sharedMode && busy.startsWith("Testing"));
  return (
    <View ref={root} style={{ gap: space.x3 }} testID="managed-harness">
      {sharedMode ? sharedBody() : legacyBody()}
      {canClose ? (
        <Button
          testID="managed-close"
          kind="quiet"
          size={size}
          label={done ? "Done" : "Cancel"}
          onPress={() => (confirm ? setConfirm(false) : close())}
        />
      ) : null}
    </View>
  );
}

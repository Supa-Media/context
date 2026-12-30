import { GoogleSetup } from "./GoogleSetup";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Linking, Platform, View, useWindowDimensions } from "react-native";
import { HARNESS_LABEL, type RunSettings } from "@context/shared/src/botRunner.cjs";
import { Button } from "../../../../design/components/Button";
import { SolidButton } from "../../../../design/components/SolidButton";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useColors } from "../../../../design/theme";
import { densityFor } from "../../../../app/frame";
import { Note, OptionRows, Ways } from "./RunParts";
import type { ManagedSetup, SetupAnswer, TestedProvider } from "./useBotRunIO";
import { PROVIDER_OF, choices, displayName, labelOf, planOf, sharedNameOf, type Target } from "./harnessWords";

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
  const colors = useColors();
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
  const targetRef = useRef<Target>(target);
  targetRef.current = target;
  const sharedMode = info.shared !== undefined;
  const providerId = PROVIDER_OF[target];
  const ownHere = sharedMode ? info.own?.[providerId] === true : false;
  const codex = target === "codex";
  const current = info.current ?? run;
  const chosen = codex
    ? model
    : target === "claude-code"
      ? (sharedMode ? (ownHere ? info.previous : model || info.claudeTarget || info.previous) : info.previous)
      : sharedMode && !ownHere ? model : undefined;
  const size = compact ? "lg" : "sm";
  // The approved mock draws every control at 44px or more, on desktop and phone alike.
  const controlSize = sharedMode ? "lg" : size;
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
    if (id !== generation.current) {
      // A target change or a newer action replaced this request; clear only our own waiting words.
      setBusy((was) => (was === title ? "" : was));
      return;
    }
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
    if (which === "claude-code") {
      // A bot with its own Claude credential returns to that credential and its previous model; only the shared
      // Claude path uses the plan's Anthropic target.
      if (status.own?.claude === true) return status.previous ?? (saved.harness === "claude-code" ? saved.model : "");
      const rows = status.shared?.claude?.models ?? [];
      const wanted = status.claudeTarget ?? status.previous ?? (saved.harness === "claude-code" ? saved.model : "");
      if (rows.length === 0) return wanted;
      if (rows.includes(wanted)) return wanted;
      const prev = status.previous ?? "";
      return rows.includes(prev) ? prev : rows[0] ?? wanted;
    }
    const rows = status.shared?.google?.models ?? [];
    return rows.includes(saved.model) && saved.harness === "antigravity" ? saved.model : rows[0] ?? "";
  }

  async function fetchCodexModels(status: SetupAnswer) {
    const list = await ask("models", { harness: "codex" }, "Checking available models…");
    if (!list || targetRef.current !== "codex") return;
    const rows = list.models ?? [];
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
      if (!status.connected || (!force && targetRef.current === "antigravity")) return;
      const list = await ask("models", { harness: "codex" }, "Checking available models…");
      if (list?.models) {
        setModels(list.models);
        select(list.models.includes(saved.model) ? saved.model : "");
      }
      return;
    }
    // Shared-login status answer (SUPA-361): prepare the picked provider's models and choice.
    const which = targetRef.current;
    if (which === "codex") {
      if (needsCodex(status)) await fetchCodexModels(status);
      else {
        setCodexList([]);
        select("");
      }
    } else if (which === "claude-code") {
      select(modelFor("claude-code", status, null));
    } else if (which === "antigravity" && !(status.own?.google === true)) {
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
    const which = target;
    const whichModel = chosen;
    setTest(undefined);
    setRetryAt(undefined);
    const answer = await ask("test", { harness: which, model: whichModel }, "Testing in a fresh box…");
    if (!answer || targetRef.current !== which) return;
    setTest(answer);
  }
  async function apply() {
    if (!test?.testId || !test.revision) return;
    const which = target;
    const id = ++generation.current;
    setBusy("Saving…");
    setError("");
    setRetryAt(undefined);
    const answer = await request({
      bot,
      op: "switch",
      ...(which === "antigravity" ? { harness: "antigravity" } : {}),
      testId: test.testId,
      revision: test.revision,
    }).catch((): SetupAnswer => ({ error: "Couldn’t reach Setup. Try again." }));
    if (id !== generation.current) {
      setBusy((was) => (was === "Saving…" ? "" : was));
      return;
    }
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
      setInfo((prev) => ({ ...prev, current: answer.current }));
      setDone(
        answer.warning ??
          (sharedMode
            ? displayName(answer.current.harness) + " · " + labelOf(answer.current.model) + " on the next run."
            : HARNESS_LABEL[answer.current.harness] + " · " + labelOf(answer.current.model) + " on the next run."),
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
    // A target change cancels any test or model request still in flight.
    generation.current++;
    targetRef.current = id;
    setBusy((was) => (was.startsWith("Testing") || was.startsWith("Checking available models") ? "" : was));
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
  const primaryButton = (label: string, onPress: () => void, danger = false, testID = "managed-apply") => (
    <SolidButton
      testID={testID}
      size={controlSize}
      {...(danger ? { tone: "danger" as const } : {})}
      label={label}
      onPress={onPress}
    />
  );
  const cancelButton = (onPress: () => void = () => (confirm ? setConfirm(false) : close())) => (
    <Button testID="managed-close" kind="quiet" size={controlSize} label="Cancel" onPress={onPress} />
  );
  const bar = (primary: ReactNode, extra?: ReactNode) => (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x2 }}>
      {primary}
      {extra}
    </View>
  );
  const sharedNote = (children: ReactNode, testID?: string) => (
    <Text variant="tree" {...(testID === undefined ? {} : { testID })}>
      {children}
    </Text>
  );
  const noteFor = (shared: boolean, children: ReactNode) => (shared ? sharedNote(children) : <Note>{children}</Note>);

  const header = (showCurrent: boolean) =>
    showCurrent ? (
      sharedNote(
        info.active
          ? "Running now · " + labelOf(info.active.model)
          : "Current · " + displayName(current.harness) + " · " + labelOf(current.model),
      )
    ) : null;

  const targetCount = info.shared?.[providerId]?.count ?? 0;
  const pickerRows =
    providerId === "codex"
      ? codexList ?? []
      : providerId === "google"
        ? info.shared?.google?.models ?? []
        : [];
  const pickerLabel = providerId === "google" ? "Model" : "OpenAI model";
  const pickerOptions = pickerRows.map((id) => ({ id, label: providerId === "google" ? id : labelOf(id) }));

  const sharedTargetBlock = (showNotes = true) => {
    const env = info.environment ?? "its environment";
    if (targetCount === 0) {
      return showNotes ? sharedNote(`No shared ${sharedNameOf(providerId)} login in ${env} yet.`) : null;
    }
    return (
      <>
        {showNotes ? (
          sharedNote(
            providerId === "codex"
              ? `Uses the shared ChatGPT logins in ${env} (${targetCount}).`
              : providerId === "claude"
                ? `Uses the shared Claude logins in ${env} (${targetCount}), with ${labelOf(chosen || info.claudeTarget || info.previous || "")}.`
                : `Uses the shared Google logins in ${env} (${targetCount}). AI credit overages are off.`,
          )
        ) : null}
        {providerId === "codex" && codexList === null ? (
          sharedNote("Checking available models…")
        ) : providerId === "codex" && pickerRows.length === 0 ? (
          <TextLink label="Retry models" onPress={() => void fetchCodexModels(info)} testID="managed-retry-models" />
        ) : providerId === "claude" ? null : pickerRows.length > 0 ? (
          <OptionRows
            options={pickerOptions}
            label={pickerLabel}
            testID="managed-model"
            value={model}
            onPick={(id) => {
              select(id);
              setTest(undefined);
              setError("");
              setRetryAt(undefined);
            }}
          />
        ) : providerId === "google" ? (
          sharedNote("No Google model to pick yet.")
        ) : null}
        {providerId === "google" || !showNotes ? null : (
          sharedNote(
            providerId === "codex"
              ? "Testing uses a small amount of a shared ChatGPT plan."
              : "Testing uses a small amount of a shared Claude plan.",
          )
        )}
      </>
    );
  };

  const ownTargetBlock = (shared: boolean) =>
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
          {noteFor(shared, "Use your ChatGPT plan. Enable device login in ChatGPT security settings first.")}
          {shared ? null : action("Sign in with ChatGPT", start)}
        </>
      ) : (
        <>
          {noteFor(shared, "ChatGPT connected")}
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
      noteFor(
        shared,
        current.harness === "claude-code"
          ? "Already using Claude Code."
          : "Restore " + labelOf(info.previous ?? "Claude Code") + " with the previous account.",
      )
    );

  const testBlock = () => {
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
  };

  const sharedPassed = () => {
    const rows: readonly TestedProvider[] | null = test?.tries ?? null;
    const differentMain =
      typeof test?.oldMain === "string" && typeof test?.newMain === "string" && test.oldMain !== test.newMain;
    const usesSharedPlan = !ownHere;
    return (
      <>
        {rows === null ? (
          <Text variant="tree" role="status" testID="managed-passed">
            Test passed.
          </Text>
        ) : (
          <>
            <Text variant="tree" role="status" testID="managed-passed">
              Test passed. From the next run, this bot tries:
            </Text>
            <View role="list" testID="managed-tries" style={{ gap: space.x1 }}>
              {rows.map((row, index) => (
                <View key={row.id} role="listitem" style={{ flexDirection: "row", alignItems: "baseline", gap: space.x2 }}>
                  <Text variant="tree">{`${index + 1}.`}</Text>
                  <Text variant="tree" testID={`managed-try-${row.id}`}>
                    {index === 0 && row.model ? `${row.name} · ${labelOf(row.model)}` : row.name}
                  </Text>
                </View>
              ))}
            </View>
          </>
        )}
        {rows !== null && differentMain && test?.cardHadFallbacks === false && test?.sharedOnly === true ? (
          <Text variant="tree" testID="managed-backup-note">
            {`${displayName(test.oldMain)} becomes the backup: if ${displayName(test.newMain)} can’t run, this bot tries it next.`}
          </Text>
        ) : null}
        {rows !== null && rows.length === 1 && differentMain && test?.cardHadFallbacks === false && test?.sharedOnly === false ? (
          <Text variant="tree" testID="managed-backup-note" style={{ color: colors.text }}>
            {`No backups. ${displayName(test.oldMain)} will no longer be one, so if ${displayName(test.newMain)} can’t run, this bot has nothing else to try.`}
          </Text>
        ) : null}
        {usesSharedPlan ? (
          <Text variant="tree" testID="managed-plan-note">
            {`Its work will count against the shared ${planOf(providerId)} plans first.`}
          </Text>
        ) : null}
      </>
    );
  };

  const sharedPrimary = (): { label: string; onPress: () => void; danger?: boolean; testID?: string } | null => {
    if (busy !== "") return null;
    if (!info.revision) return { label: "Try again", onPress: () => void read() };
    if (retryAt !== undefined)
      return {
        label: "Try again",
        onPress: () => {
          if (chosen) void probe();
          else void read(true);
        },
      };
    if (test?.testId) return { label: "Use " + labelOf(chosen ?? model), onPress: apply };
    if (ownHere && target === "antigravity") return null;
    if (ownHere && codex && !info.connected) return { label: "Sign in with ChatGPT", onPress: start };
    if (!ownHere && targetCount === 0)
      return { label: "Add one in Environment", onPress: () => onOpenEnvironmentRow?.(), testID: "managed-add-environment" };
    if (target === "claude-code" && current.harness === "claude-code") return null;
    if (!chosen) return null;
    return { label: target === "antigravity" ? "Test model" : "Test connection", onPress: probe };
  };

  const sharedBody = () => {
    if (done) {
      return (
        <>
          <Text variant="tree" role="status" testID="managed-done">
            {done}
          </Text>
          {bar(<SolidButton testID="managed-close" size={controlSize} label="Done" onPress={close} />)}
        </>
      );
    }
    // Saving shows only the current setup and what is happening (approved mock).
    if (busy.startsWith("Saving")) {
      return (
        <>
          {header(true)}
          <Text variant="tree" role="status" testID="managed-busy">
            {busy}
          </Text>
        </>
      );
    }
    // Testing keeps the choices above a fresh box, with Cancel, and nothing editable below.
    if (busy.startsWith("Testing")) {
      return (
        <>
          {header(true)}
          <Ways label="Use on next run" options={choices} value={target} onPick={chooseTarget} testID="managed-choice" />
          <Text variant="tree" role="status" testID="managed-busy">
            {busy}
          </Text>
          {bar(null, cancelButton())}
        </>
      );
    }
    if (confirm) {
      return (
        <>
          {header(true)}
          {sharedNote("Disconnect ChatGPT for this bot? Any current run can finish. Future Codex runs will wait.")}
          {bar(primaryButton("Disconnect ChatGPT", disconnect, true), cancelButton())}
        </>
      );
    }
    if (login) {
      return (
        <>
          {header(true)}
          {sharedNote("Enter this code on OpenAI’s device page. Keep it private.")}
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
          {bar(primaryButton("Check sign-in", check), cancelButton())}
          <TextLink label="Start over" onPress={start} />
        </>
      );
    }
    const primary = sharedPrimary();
    return (
      <>
        {header(true)}
        <Ways label="Use on next run" options={choices} value={target} onPick={chooseTarget} testID="managed-choice" />
        {errorWords ? (
          <Text variant="tree" role="alert" testID="managed-error" style={{ color: colors.text }}>
            {errorWords}
          </Text>
        ) : null}
        {busy ? (
          <Text variant="tree" role="status" testID="managed-busy">
            {busy}
          </Text>
        ) : null}
        {!info.revision ? (
          bar(primary ? primaryButton(primary.label, primary.onPress, primary.danger === true, primary.testID) : null, cancelButton())
        ) : test?.testId ? (
          <>
            {sharedPassed()}
            {bar(
              primary ? primaryButton(primary.label, primary.onPress, primary.danger === true, primary.testID) : null,
              cancelButton(),
            )}
          </>
        ) : (
          <>
            {retryAt !== undefined ? null : ownHere ? ownTargetBlock(true) : sharedTargetBlock(errorWords === "")}
            {bar(primary ? primaryButton(primary.label, primary.onPress, primary.danger === true, primary.testID) : null, cancelButton())}
            {retryAt === undefined && !ownHere && targetCount === 0 && providerId === "codex" ? (
              <TextLink label="Sign in for this bot only" onPress={start} testID="managed-own-signin" />
            ) : null}
          </>
        )}
      </>
    );
  };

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
              {ownTargetBlock(false)}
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
      {sharedMode ? (
        sharedBody()
      ) : (
        <>
          {legacyBody()}
          {canClose ? (
            <Button
              testID="managed-close"
              kind="quiet"
              size={size}
              label={done ? "Done" : "Cancel"}
              onPress={() => (confirm ? setConfirm(false) : close())}
            />
          ) : null}
        </>
      )}
    </View>
  );
}

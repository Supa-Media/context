import { FallbackOrder } from "./FallbackOrder";
import { GoogleSetup } from "./GoogleSetup";
import { useEffect, useRef, useState } from "react";
import { Linking, View, useWindowDimensions } from "react-native";
import { HARNESS_LABEL, modelOf, type RunSettings } from "@context/shared/src/botRunner.cjs";
import { Button } from "../../../../design/components/Button";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { densityFor } from "../../../../app/frame";
import { Note, OptionRows, Ways } from "./RunParts";
import type { ManagedSetup, SetupAnswer } from "./useBotRunIO";

const choices = [
  { id: "claude-code", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "antigravity", label: "Antigravity" },
] as const;
const labelOf = (model: string) => modelOf(model)?.label ?? model;

export function ManagedHarness({
  bot,
  run,
  request,
  close,
  onSaved,
}: {
  bot: string;
  run: RunSettings;
  request: ManagedSetup;
  close: () => void;
  onSaved: (value: RunSettings) => void;
}) {
  const compact = densityFor(useWindowDimensions().width) === "compact";
  const [target, pick] = useState<"codex" | "claude-code" | "antigravity">(run.harness==="antigravity"?"antigravity":"codex");
  const [info, setInfo] = useState<SetupAnswer>({});
  const [login, setLogin] = useState<SetupAnswer>();
  const [models, setModels] = useState<string[]>([]);
  const [model, select] = useState("");
  const [test, setTest] = useState<SetupAnswer>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState("");
  const generation = useRef(0);
  const codex = target === "codex";
  const current = info.current ?? run;
  const chosen = codex ? model : target==="claude-code"?info.previous:undefined;
  const size = compact ? "lg" : "sm";

  async function ask(op: string, data: Record<string, string>, title: string) {
    const id = ++generation.current;
    setBusy(title);
    setError("");
    const answer = await request({ bot, op, ...data }).catch((): SetupAnswer => ({ error: "Couldn’t reach Setup. Try again." }));
    if (id !== generation.current) return;
    setBusy("");
    if (answer.error) {
      setError(answer.error);
      return;
    }
    return answer;
  }

  async function read(force=false) {
    const status = await ask("status", { harness: "codex" }, "Checking account…");
    if (!status) return;
    setInfo(status);
    const saved = status.current ?? run;
    if (saved.harness !== run.harness || saved.model !== run.model) onSaved(saved);
    if (!status.connected || (!force && target==="antigravity")) return;
    const list = await ask("models", { harness: "codex" }, "Checking available models…");
    if (list?.models) {
      setModels(list.models);
      select(list.models.includes(saved.model) ? saved.model : "");
    }
  }
  useEffect(() => {
    void read();
    return () => {
      generation.current++;
    };
  }, [bot]);

  async function start() {
    setTest(undefined);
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
      await read();
    }
  }
  async function probe() {
    if (!chosen) return;
    setTest(await ask("test", { harness: target, model: chosen }, "Testing in a fresh box…"));
  }
  async function apply() {
    if (!test?.testId || !test.revision) return;
    const answer = await ask("switch", { testId: test.testId, revision: test.revision }, "Saving…");
    setTest(undefined);
    if (answer?.current) {
      onSaved(answer.current);
      setInfo({ ...info, current: answer.current });
      setDone(answer.warning ?? HARNESS_LABEL[answer.current.harness] + " · " + labelOf(answer.current.model) + " on the next run.");
    }
  }
  async function disconnect() {
    if (!info.revision) return;
    const answer = await ask("disconnect", { harness: "codex", revision: info.revision }, "Disconnecting…");
    setConfirm(false);
    if (answer?.ok) {
      setModels([]);
      setTest(undefined);
      await read();
    }
  }

  const action = (label: string, onPress: () => void, danger = false) => (
    <Button
      testID="managed-apply"
      size={size}
      kind="primary"
      {...(danger ? { tone: "danger" as const } : {})}
      label={label}
      onPress={onPress}
    />
  );
  return (
    <View style={{ gap: space.x3 }} testID="managed-harness">
      {done ? (
        <Note>{done}</Note>
      ) : (
        <>
          {target!=="antigravity"?<Note>
            {info.active
              ? "Running now · " + labelOf(info.active.model)
              : "Current · " + HARNESS_LABEL[current.harness] + " · " + labelOf(current.model)}
          </Note>:null}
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
              <Ways
                label="Use on next run"
                options={choices}
                value={target}
                onPick={(id) => {
                  if(id==="codex" && target==="antigravity" && info.connected) void read(true);
                  pick(id);
                  setError("");
                  setTest(undefined);
                }}
                testID="managed-choice"
              />
              {target==="antigravity"?<GoogleSetup bot={bot} request={request} onSaved={value=>{setInfo(prev=>({...prev,current:value}));onSaved(value);}}/>:codex ? (
                !info.connected ? (
                  <>
                    <Note>Use your ChatGPT plan. Enable device login in ChatGPT security settings first.</Note>
                    {action("Sign in with ChatGPT", start)}
                  </>
                ) : (
                  <>
                    <Note>ChatGPT connected</Note>
                    {models.length ? (
                      <OptionRows
                        options={models.map((id) => ({ id, label: labelOf(id) }))}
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
              )}
              {chosen && (codex ? models.includes(chosen) : current.harness !== "claude-code") ? (
                test?.testId ? (
                  <>
                    <Note>Test passed. Use this configuration as the primary or add it as a fallback.</Note>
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
              ) : null}
            </>
          )}
        </>
      )}
      {!busy && !login && !done && !confirm && target !== "antigravity" ?
        <FallbackOrder bot={bot} request={request} tested={test} clear={() => setTest(undefined)} /> : null}
      {!busy ? (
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

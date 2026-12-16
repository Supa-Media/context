import { FallbackOrder } from "./FallbackOrder";
import { useEffect, useRef, useState } from "react";
import { Linking, View, useWindowDimensions } from "react-native";
import type { RunSettings } from "@context/shared/src/botRunner.cjs";
import { Text } from "../../../../design/components/Text";
import { Button } from "../../../../design/components/Button";
import { TextField } from "../../../../design/components/Input";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { densityFor } from "../../../../app/frame";
import { Note, OptionRows } from "./RunParts";
import type { ManagedSetup, SetupAnswer } from "./useBotRunIO";

type GoogleAnswer = Omit<SetupAnswer, "models"> & {
  models?: { id: string; label: string }[];
  url?: string;
  accountRef?: string;
  accounts?: { accountRef: string; createdAt: number }[];
  configuredAccount?: string;
  paused?: boolean;
  canRestorePaused?: boolean;
  quota?: { buckets: { window: string; remaining: number }[] }[];
};
export function GoogleSetup({
  bot,
  request,
  onSaved,
}: {
  bot: string;
  request: ManagedSetup;
  onSaved: (run: RunSettings) => void;
}) {
  const [info, setInfo] = useState<GoogleAnswer>({});
  const [login, setLogin] = useState<GoogleAnswer>();
  const [code, setCode] = useState("");
  const [choosing, choose] = useState(false);
  const [model, select] = useState("");
  const [tested, setTest] = useState<GoogleAnswer>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const generation = useRef(0);
  const size =
    densityFor(useWindowDimensions().width) === "compact" ? "lg" : "sm";
  async function act(op: string, extra: Record<string, string> = {}) {
    const id = ++generation.current;
    choose(false);
    setBusy(true);
    setError("");
    setConfirm(false);
    setTest(undefined);
    setCode("");
    const answer = (await request({
      bot,
      op,
      harness: "antigravity",
      ...extra,
    }).catch(() => ({ error: "Couldn’t reach Setup." }))) as GoogleAnswer;
    if (id !== generation.current) return;
    setBusy(false);
    if (answer.error) {
      setError(answer.error);
      return;
    }
    if (answer.state === "pending") {
      setLogin((prev) => ({ ...prev, ...answer }));
      return;
    }
    setLogin(undefined);
    if (["expired", "denied"].includes(answer.state ?? "")) {
      setError(
        answer.state === "expired"
          ? "Sign-in expired. Start again."
          : "Google declined access.",
      );
      return;
    }
    if (op === "test") {
      setTest(answer);
      return;
    }
    if ((op === "switch" || op === "restore-paused") && answer.current)
      onSaved(answer.current);
    if (op === "status") {
      setInfo(answer);
      select(
        answer.current?.harness === "antigravity" &&
          answer.accountRef === answer.configuredAccount &&
          answer.models?.some((m) => m.id === answer.current?.model)
          ? answer.current.model
          : "",
      );
    } else if (
      op === "models" ||
      op === "restore-account" ||
      op === "refresh"
    ) {
      setInfo((prev) => ({ ...prev, ...answer }));
      select("");
    } else {
      void act("status");
    }
    if (answer.warning) setError(answer.warning);
  }
  useEffect(() => {
    void act("status");
    return () => {
      generation.current++;
    };
  }, [bot]);
  const primary = (label: string, onPress: () => void) => (
    <Button
      testID="google-action"
      kind="primary"
      size={size}
      label={label}
      onPress={onPress}
    />
  );
  const start = () => void act("login-start");
  const accountRef = info.accountRef ?? "";
  const revision = info.revision ?? "";
  return (
    <View style={{ gap: space.x3 }} testID="google-setup">
      <Text variant="body">Google Antigravity</Text>
      <Note>Uses your Google subscription. AI credit overages are off.</Note>
      {info.active ? (
        <Note>
          Running · {info.active.harness} · {info.active.model}
        </Note>
      ) : null}
      {info.current?.model ? (
        <Note>
          Next run · {info.current.harness} · {info.current.model}
        </Note>
      ) : null}
      {error ? <Note warn>{error}</Note> : null}
      {busy ? (
        <Note>Checking…</Note>
      ) : login?.loginId ? (
        <View style={{ gap: space.x3 }}>
          {login.url?.startsWith("https://accounts.google.com/") ? (
            <TextLink
              label="Open Google sign-in"
              onPress={() =>
                void Linking.openURL(login.url!).catch(() =>
                  setError("Couldn’t open Google."),
                )
              }
            />
          ) : null}
          <TextField
            label="One-time Google code"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            value={code}
            onChangeText={setCode}
            hint="Paste the code here only. Keep it out of chat."
          />
          {code.trim()
            ? primary(
                "Verify account",
                () =>
                  void act("login-finish", {
                    loginId: login.loginId!,
                    code: code.trim(),
                  }),
              )
            : null}
          <TextLink
            label="Cancel sign-in"
            onPress={() =>
              void act("login-cancel", { loginId: login.loginId! })
            }
          />
        </View>
      ) : !revision ? (
        primary("Try again", () => void act("status"))
      ) : !accountRef ? (
        primary("Sign in with Google", start)
      ) : confirm ? (
        <>
          <Note>
            Disconnect this saved Google account? You’ll need to sign in again
            to use it.
          </Note>
          {primary(
            "Disconnect account",
            () => void act("disconnect", { revision, accountRef }),
          )}
          <TextLink label="Keep account" onPress={() => setConfirm(false)} />
        </>
      ) : (
        <>
          <FallbackOrder bot={bot} request={request} tested={tested} clear={() => setTest(undefined)} />
          {info.quota?.map((group, index) => (
            <Note key={index}>
              Plan group {index + 1} ·{" "}
              {group.buckets
                .map(
                  (b) =>
                    b.window + " · " + Math.floor(b.remaining * 100) + "% left",
                )
                .join("   ")}
            </Note>
          ))}
          <TextLink
            label={model ? "Model · " + model : "Choose a model"}
            onPress={() => choose(!choosing)}
          />
          {choosing ? (
            <OptionRows
              label="Model"
              testID="google-model"
              value={model}
              options={(info.models ?? []).map((m) => ({
                id: m.id,
                label: m.id,
              }))}
              onPick={(value) => {
                choose(false);
                select(value);
                setTest(undefined);
                setError("");
              }}
            />
          ) : null}
          {choosing ? null : tested?.testId && tested.revision ? (
            <>
              <Note>{model} passed. The current run can finish.</Note>
              {primary(
                "Apply to next run",
                () =>
                  void act("switch", {
                    testId: tested.testId!,
                    revision: tested.revision!,
                  }),
              )}
            </>
          ) : model ? (
            primary("Test model", () => void act("test", { model, accountRef }))
          ) : null}
          <TextLink
            label="Refresh models and quota"
            onPress={() => void act("refresh", { revision, accountRef })}
          />
          <TextLink label="Connect another Google account" onPress={start} />
          {info.accounts
            ?.filter((a) => a.accountRef !== accountRef)
            .map((a) => (
              <TextLink
                key={a.accountRef}
                label={
                  "Verify account saved " +
                  new Date(a.createdAt).toLocaleString()
                }
                onPress={() =>
                  void act("restore-account", {
                    revision,
                    accountRef: a.accountRef,
                  })
                }
              />
            ))}
          {info.configuredAccount !== accountRef ||
          info.current?.harness !== "antigravity" ? (
            <TextLink label="Disconnect" onPress={() => setConfirm(true)} />
          ) : null}
          {info.paused && info.configuredAccount && info.canRestorePaused ? (
            <TextLink
              label="Restore original paused setup"
              onPress={() => void act("restore-paused", { revision })}
            />
          ) : null}
          {info.current?.harness === "antigravity" && info.configuredAccount ? (
            <TextLink
              label={info.paused ? "Resume" : "Pause"}
              onPress={() =>
                void act(info.paused ? "resume" : "pause", { revision })
              }
            />
          ) : null}
        </>
      )}
    </View>
  );
}

// Linked from MCP. Only the authenticated owner's private form can submit a code.
export function GoogleApproval({
  loginId,
  bot,
  request,
}: {
  loginId: string;
  bot: string;
  request: ManagedSetup;
}) {
  const [code, setCode] = useState("");
  const [message, say] = useState("");
  const [ended, end] = useState(false);
  const [busy, wait] = useState(false);
  const [ready, allow] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    say("Checking sign-in…");
    void request({bot, loginId, harness: "antigravity", op: "login-finish"})
      .then(reply => {
        if (!live) return;
        if (reply.state === "pending") { allow(true); say(""); return; }
        if (reply.error) { say(reply.error); return; }
        end(true);
        say(reply.state === "connected" ? "Google account verified. Return to your conversation." : "This link expired or was declined. Request a new sign-in.");
      })
      .catch(() => { if (live) say("Couldn’t check Google sign-in."); });
    return () => { live = false; };
  }, [attempt, bot, loginId, request]);
  async function submit(cancel: boolean) {
    if (busy) return;
    wait(true);
    setCode("");
    const reply: SetupAnswer = await request({
      bot,
      loginId,
      harness: "antigravity",
      op: cancel ? "login-cancel" : "login-finish",
      ...(cancel ? {} : { code: code.trim() }),
    }).catch(() => ({
      error: "Couldn’t verify sign-in. Check its status in your conversation.",
    }));
    wait(false);
    if (reply.error || reply.state === "pending") allow(false);
    else end(true);
    say(
      reply.error ??
        (reply.state === "connected"
          ? "Google account verified. Return to your conversation."
          : reply.state === "pending"
            ? "Checking Google. You can return to your conversation."
            : reply.state === "cancelled"
              ? "Sign-in cancelled."
              : "Sign-in expired or declined. Start again."),
    );
  }
  return (
    <View style={{ gap: space.x3 }}>
      <Note>Google Antigravity · {bot}</Note>
      {busy || ended || !ready ? (
        <>
          <Note>{busy ? "Verifying…" : message}</Note>
          {!busy && !ended && message !== "Checking sign-in…" ? (
            <TextLink label="Check status" onPress={() => retry(n => n + 1)} />
          ) : null}
        </>
      ) : (
        <>
          <TextField
            label="One-time Google code"
            hint="Use only the code from your own sign-in. Never share it in chat."
            secureTextEntry
            autoCorrect={false}
            autoCapitalize="none"
            value={code}
            onChangeText={setCode}
          />
          {code.trim() ? (
            <Button
              kind="primary"
              size="lg"
              label="Verify account"
              onPress={() => void submit(false)}
            />
          ) : null}
          <TextLink label="Cancel sign-in" onPress={() => void submit(true)} />
        </>
      )}
    </View>
  );
}

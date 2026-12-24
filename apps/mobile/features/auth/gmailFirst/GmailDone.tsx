import { useEffect, useRef, useState } from "react";
import { Linking, View } from "react-native";
import { Busy } from "../../design/components/Busy";
import { useRouter } from "expo-router";
import { useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { Icon } from "../../design/components/Icon";
import { FormError } from "../../design/components/Input";
import { Text } from "../../design/components/Text";
import { useColors } from "../../design/theme";
import { RowNote } from "../../console/settings/rows/SettingsRow";
import { FlowButton, FlowLead, FlowNote, FlowPage } from "../../flow/Flow";
import { FlowWait } from "../../flow/FlowEnd";
import { CONSOLE_ROUTE } from "../redirect";
import { useGoogleStart } from "../../console/google/useGoogleStart";
import { currentTextTexDevice } from "../../onboarding/TextTexHandoff";
import { textBackHref } from "../../texts/textsLink";
import { GmailAddedList } from "./GmailAddedList";
import { GMAIL_SERVICES, newGmail, readGmailFirstBefore, rememberGmailFirst, type GmailFirstMode } from "./gmailFirst";
import { cameFromTex, forgetFromTex, messagesHref, rememberFromTex } from "./fromTex";
import { openMessages } from "./openMessages";

/** How long to wait for the binding before saying "Connected" without the address. */
const LANDING_MS = 30_000;

/**
 * Google came back from a Gmail-first page (board 08, 09b). Says which
 * address is connected and what it is now, lists every Gmail added so far,
 * and offers the two ways on (Tex onboarding, req 5 and 6;
 * `gmail-list-artboards` in the project files): "I'm done", which tells Tex
 * (`texHome.gmailStep`) and opens the text thread, and "Add another Gmail".
 * Tex stays quiet while Gmails are being added and picks back up when they
 * are done (Tex's `worker/gmailWatch.ts`). The binding lands a moment after
 * Google returns, so the address is read live: `primary` waits for the first
 * Gmail, `another` for one not there when the page opened.
 *
 * Somebody a Tex link brought here goes back to Messages, and no way on from
 * here leads into Context. It waits for their "I'm done": opening Messages by
 * itself took away the chance to add their other Gmails (Dev, 2026-12-21).
 */
export function GmailDone({ mode }: { mode: GmailFirstMode }) {
  const router = useRouter();
  const home = useQuery(api.functions.texHome.mine, {});
  // The Gmails kept from before leaving for Google (`rememberGmailFirst`), read once, before the callback forgets them;
  // only without them, the first list this page reads.
  const kept = useRef<string[] | null | undefined>(undefined);
  if (kept.current === undefined) kept.current = readGmailFirstBefore();
  const before = useRef<string[] | null>(kept.current);
  if (before.current === null && home) before.current = home.gmails;
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), LANDING_MS);
    return () => clearTimeout(timer);
  }, []);

  const gmails = home?.gmails ?? [];
  const main = home?.mainEmail ?? null;
  const address =
    mode === "primary"
      ? main !== null && gmails.includes(main)
        ? main
        : (gmails[0] ?? null)
      : newGmail(before.current ?? gmails, gmails);
  const settled = address !== null || late;

  const line = home?.line ?? null;
  const backToTex = textBackHref(line, "");
  const openConsole = () => router.replace(CONSOLE_ROUTE);
  const google = useGoogleStart(home?.workspaceId ?? null);
  const step = useMutation(api.functions.texHome.gmailStep);
  const adding = google.state.kind === "starting";
  const [fromTex] = useState(() => cameFromTex());
  // Windows and Linux have no Messages to open: they are told where to go instead.
  const [hasMessages] = useState(() => currentTextTexDevice() !== "other");
  const [finished, setFinished] = useState(false);
  const addAnother = () => {
    if (adding) return;
    void step({ step: "adding" }).catch(() => undefined);
    rememberGmailFirst("another", gmails);
    if (fromTex) rememberFromTex();
    google.start(GMAIL_SERVICES);
  };
  const done = () => {
    void step({ step: "done" }).catch(() => undefined);
    if (fromTex) {
      forgetFromTex();
      setFinished(true);
      if (hasMessages) openMessages(messagesHref(line));
    } else if (backToTex !== null) void Linking.openURL(backToTex);
    else openConsole();
  };
  return (
    <GmailDoneView
      mode={mode}
      address={address}
      settled={settled}
      mainEmail={main}
      gmails={gmails}
      startedByText={home?.firstText === false}
      knowsLine={backToTex !== null}
      fromTex={fromTex}
      hasMessages={hasMessages}
      finished={finished}
      adding={adding}
      canAdd={google.redirectUri !== null}
      failed={google.state.kind === "failed" ? google.state : null}
      onDone={done}
      onAddAnother={addAnother}
    />
  );
}

/** The page itself, apart from its live answers so the visual fixture can draw every state. */
export function GmailDoneView({
  mode,
  address,
  settled,
  mainEmail: main,
  gmails,
  startedByText,
  knowsLine,
  fromTex,
  hasMessages,
  finished,
  adding,
  canAdd,
  failed,
  onDone,
  onAddAnother,
}: {
  mode: GmailFirstMode;
  /** The Gmail that was just connected, or null while (or if) it can't be named. */
  address: string | null;
  settled: boolean;
  mainEmail: string | null;
  gmails: readonly string[];
  /** Tex set them up by text, so he is waiting to hear they're done. */
  startedByText: boolean;
  knowsLine: boolean;
  fromTex: boolean;
  hasMessages: boolean;
  /** They pressed "I'm done". */
  finished: boolean;
  adding: boolean;
  canAdd: boolean;
  failed: { headline: string; message?: string } | null;
  onDone: () => void;
  onAddAnother: () => void;
}) {
  const colors = useColors();
  const strong = (text: string) => <Text style={{ fontWeight: "600", color: colors.text }}>{text}</Text>;

  // Somebody Tex set up by text hears from Tex once they're done (`gmailWatch.ts`); anybody else starts the thread.
  const addOthers = "Add any other Gmail you use, like one for work or a side project.";
  const next = fromTex || startedByText ? addOthers : "Text Tex to get started.";
  // Not seen in time: the page can't say it connected, so it doesn't.
  const stillLanding = fromTex && address === null;
  // Done, on a computer with no Messages to open.
  const phoneOnly = fromTex && finished && !hasMessages;
  let body: React.ReactNode;
  if (stillLanding) body = "Google is still connecting your Gmail.";
  else if (address === null) body = mode === "primary" ? next : "Tex can read it now.";
  else if (mode === "another")
    body = main === null || (fromTex && main === address) ? <>Tex can read {strong(address)} now.{fromTex && gmails.length === 1 ? ` ${addOthers}` : null}</> : <>Tex can read {strong(address)} now. Your main email is still {strong(main)}.</>;
  else if (main === address) body = <>{strong(address)} is your main email. {next}</>;
  else body = <>Tex can read {strong(address)} now. Another Context account already has this address, so it can't be your main email here. {next}</>;

  if (!settled) return <FlowWait words="Finishing up with Google…" testID="gmail-done" />;
  return (
    <FlowPage
      title={stillLanding ? "Almost done" : mode === "primary" ? "Connected" : "Added"}
      testID="gmail-done"
      foot={
        <>
          <FlowButton
            label="Add another Gmail"
            disabled={adding || !canAdd}
            leading={adding ? <Busy /> : <Icon name="plus" size={16} />}
            onPress={onAddAnother}
            testID="gmail-done-another"
          />
          {phoneOnly ? null : (
            <FlowButton
              kind="primary"
              label={fromTex && hasMessages ? "Back to Messages" : !fromTex && knowsLine ? "Back to Tex" : "I'm done"}
              accessibilityLabel={fromTex && hasMessages ? "I'm done, back to Messages" : !fromTex && knowsLine ? "I'm done, back to Tex" : "I'm done"}
              leading={(fromTex ? hasMessages : knowsLine) ? <Icon name="chat" size={18} color={colors.ink} /> : undefined}
              onPress={onDone}
              testID="gmail-done-finished"
            />
          )}
        </>
      }
    >
      <FlowLead>
        <View role="status">
          <RowNote>{body}</RowNote>
          {phoneOnly ? <RowNote>Go back to your texts with Tex on your phone.</RowNote> : null}
        </View>
      </FlowLead>
      <GmailAddedList gmails={gmails} mainEmail={main} />
      {failed !== null ? <FormError headline={failed.headline} next={failed.message} /> : null}
      {(fromTex ? !finished : knowsLine) && startedByText ? <FlowNote>Tex waits until you're done before he texts you.</FlowNote> : null}
      {!fromTex && mode === "primary" && address !== null && main === address ? <FlowNote>You can change your main email in Settings › Account.</FlowNote> : null}
    </FlowPage>
  );
}

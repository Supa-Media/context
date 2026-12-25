/**
 * The Logins row of a bot that runs on its person's own computer, opened
 * (docs/decisions/app-and-console/computer-logins.md): which logins its runs may use there, the two notes the approval
 * covers, what it does not cover, and Approve or Take back approval. The person approves the version they were shown; the
 * gateway refuses it if either note changed since, and this then shows the new one to approve.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { densityFor } from "../../../../app/frame";
import { Button } from "../../../../design/components/Button";
import { SolidButton } from "../../../../design/components/SolidButton";
import type { StatusTone } from "../../../../design/components/StatusWords";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { titleOf } from "./environments";
import { RowText, useRowLink } from "./RowText";
import type { BotLogins, BotRunIO } from "./useBotRunIO";

/** `status`: undefined while read, null where there is no such row, `problem` where it couldn't be read. */
export interface LoginsControl {
  readonly status: BotLogins | null | undefined;
  readonly problem: string | null;
  /** Read for the first time, with no answer yet: `row` is whether there is likely to be one. */
  readonly checking: { readonly row: boolean } | null;
  /** Reads it again; answers once it is read. */
  read(): Promise<void>;
}

/** Whether the last answer had the row, so the next bot's is drawn before its own answer. */
const last = { on: false };

/** The bot's approval, read when `active` and again whenever `about` (its card's lines) changes. `waits`: the bot waits for it. */
export function useBotLogins(io: BotRunIO, bot: string, active: boolean, about: string, waits = false): LoginsControl {
  const [status, setStatus] = useState<BotLogins | null | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  // Only the newest read is kept, so a slow one never puts back what it replaced.
  const turn = useRef(0);
  const ask = io.logins;
  const read = useCallback(async () => {
    if (ask === undefined) return;
    const mine = ++turn.current;
    const next = await ask(bot).catch(() => ({ error: "Check your connection, then try again." }));
    if (mine !== turn.current) return;
    if (next !== null && "error" in next) return setProblem(next.error);
    setProblem(null);
    last.on = next !== null;
    setStatus(next);
  }, [ask, bot]);
  useEffect(() => {
    if (!active) return;
    setStatus(undefined);
    void read();
    return () => {
      turn.current += 1;
    };
  }, [active, read, about]);
  // Once it is there, the row stays while it is read again, so an open one doesn't close under its reader.
  const held = useRef(false);
  const unknown = status === undefined && problem === null;
  if (!unknown) held.current = status !== null || problem !== null;
  return { status, problem, checking: active && ask !== undefined && unknown ? { row: waits || last.on || held.current } : null, read };
}

/** What the closed row says; null while it is read, when it says nothing. */
export function loginsWords({ status, problem }: Pick<LoginsControl, "status" | "problem">): { tone: StatusTone; words: string } | null {
  if (problem !== null) return { tone: "quiet", words: "Couldn't be checked" };
  if (status === undefined || status === null) return null;
  if (status.approved) return { tone: "ok", words: "Approved" };
  return { tone: "waiting", words: status.changed === null ? "Needs your approval" : "Changed, needs your approval" };
}

const NAMES: Readonly<Record<string, string>> = { "api.anthropic.com": "Claude", "api.openai.com": "OpenAI" };
const listed = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const CHANGED = { card: "Its card", environment: "Its environment", both: "Its card and environment" } as const;

/** "Dec 25 at 2:15 PM", on the reader's own clock. */
export const approvedOn = (at: number, zone?: string): string => {
  const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: zone }).format(at);
  return `${day} at ${new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone }).format(at).replace(/\u202f/g, " ")}`;
};

/** What the approval lets the bot do there. */
export const loginsLets = (bot: string, environment: string | null): string =>
  environment === null
    ? `Lets ${bot} run on your computer with its card as it is now.`
    : `Lets ${bot} run on your computer with its card and the ${titleOf(environment)} environment as they are now, setup script included.`;

/** Which logins its runs may use, every website by name. */
export const loginsGiven = ({ hosts }: Pick<BotLogins, "hosts">): string =>
  hosts.length === 0 ? "No logins are saved for it yet." : `It can use your saved logins for ${listed(hosts.map((host) => NAMES[host] ?? host))}, and do anything there that those logins allow. The logins stay in Context, never on the computer.`;

/** What isn't approved: other people write there too. */
export const LOGINS_NOT_COVERED = "Your approval doesn't cover its mail, its MEMORY.md or other notes beside its card. What somebody writes there can still steer it.";

/** Where the approval stands, and what comes next. */
export function loginsStand({ approved, changed, approvedAt, environment }: Pick<BotLogins, "approved" | "changed" | "approvedAt" | "environment">, zone?: string): string {
  const on = approvedAt === null ? "" : ` ${approvedOn(approvedAt, zone)}`;
  if (approved) return `Approved${on}. If you take it back, it can't start there, and a run going now loses its logins.`;
  if (changed !== null) return `${CHANGED[changed]} changed since you approved it${on === "" ? "" : ` on${on}`}. It won't start there until you approve it again.`;
  return `Any change to its card${environment === null ? "" : " or its environment"} needs your approval again.`;
}

/** The bot whose Logins row its person left to read a note, so the row is open when they come back. */
export const readingFor: { slug: string | null } = { slug: null };

export interface BotLoginsEditorProps {
  io: BotRunIO;
  bot: string;
  /** What the bot is called on the page. */
  name: string;
  control: LoginsControl;
  /** Opens the two notes that are approved; absent where notes can't be opened. */
  onCard?: () => void;
  onEnvironment?: () => void;
  /** Approved or taken back. */
  onDone?: () => void;
  close: () => void;
}

export function BotLoginsEditor({ io, bot, name, control, onCard, onEnvironment, onDone, close }: BotLoginsEditorProps) {
  const styles = useThemedStyles(makeStyles);
  const link = useRowLink();
  const size = densityFor(useWindowDimensions().width) === "compact" ? "lg" : "sm";
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { status } = control;
  const act = async (ask: Promise<{ ok: true } | { error: string }>) => {
    readingFor.slug = null;
    setBusy(true);
    const answer = await ask.catch(() => ({ error: "That didn't go through. Try again." }));
    // Read again either way: a refusal is usually a note that changed, and the new one is then what is shown.
    await control.read();
    setBusy(false);
    setProblem("error" in answer ? answer.error : null);
    if (!("error" in answer)) onDone?.();
  };
  const said = problem ?? control.problem;
  const shut = () => {
    readingFor.slug = null;
    close();
  };
  const reading = (show: () => void) => () => {
    readingFor.slug = bot;
    show();
  };
  return (
    <View style={styles.box} testID="bot-run-logins">
      {status === null || status === undefined || control.problem !== null ? null : (
        <>
          <RowText style={styles.words} testID="bot-run-logins-lets">{loginsLets(name, status.environment)}</RowText>
          <RowText style={styles.words} testID="bot-run-logins-given">{loginsGiven(status)}</RowText>
          <RowText style={styles.words} testID="bot-run-logins-not-covered">{LOGINS_NOT_COVERED}</RowText>
          <RowText style={styles.words} testID="bot-run-logins-stand">{loginsStand(status)}</RowText>
          <View style={styles.links}>
            {onCard === undefined ? null : <TextLink style={link} label="Read its card" onPress={reading(onCard)} testID="bot-run-logins-card" />}
            {onEnvironment === undefined || status.environment === null ? null : <TextLink style={link} label={`Read the ${titleOf(status.environment)} environment`} onPress={reading(onEnvironment)} testID="bot-run-logins-environment" />}
          </View>
        </>
      )}
      {control.checking === null ? null : <RowText testID="bot-run-logins-checking">Checking…</RowText>}
      {said === null ? null : (
        <RowText role="alert" style={styles.problem} testID="bot-run-logins-problem">
          {said}
        </RowText>
      )}
      <View style={styles.foot}>
        <Button label="Close" kind="quiet" size={size} onPress={shut} testID="bot-run-logins-close" />
        {status === null || status === undefined || control.problem !== null ? (
          control.problem === null ? null : <Button label="Try again" kind="quiet" size={size} onPress={() => void control.read()} testID="bot-run-logins-again" />
        ) : status.approved ? (
          <Button label={busy ? "Taking it back…" : "Take back approval"} kind="quiet" size={size} disabled={busy} onPress={() => void act(io.loginsWithdraw!(bot))} testID="bot-run-logins-withdraw" />
        ) : (
          <SolidButton label={busy ? "Approving…" : "Approve"} size={size} disabled={busy} onPress={() => void act(io.loginsApprove!(bot, status.version))} testID="bot-run-logins-approve" />
        )}
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: { gap: space.x2 },
    words: { color: colors.text },
    links: { flexDirection: "row", flexWrap: "wrap", columnGap: space.x3 },
    foot: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: space.x2 },
    problem: { color: colors.critText },
  });

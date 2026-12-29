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
import { theEnvironment } from "./environments";
import { RowText, useRowLink } from "./RowText";
import type { BotLogins, BotRunIO } from "./useBotRunIO";

/** `status`: undefined until it is read, null where there is no such row, `problem` where it couldn't be read. */
export interface LoginsControl {
  readonly status: BotLogins | null | undefined;
  readonly problem: string | null;
  /** Whether the row is drawn: it is there, or there is no answer yet and it is expected. */
  readonly row: boolean;
  /** Asked, and with no answer that says whether there is a row. */
  readonly unknown: boolean;
  /** Reads it again; answers once it is read. */
  read(): Promise<void>;
}

/**
 * Whether the last answer had the row, and for whom: it is on for a person, not for a bot, so their next bot's is drawn
 * before its own answer. Nobody else is ever told by it, and an answer that it is off clears it.
 */
const last: { person: string | null; on: boolean } = { person: null, on: false };

export interface LoginsAsk {
  readonly bot: string;
  /** Who is reading. */
  readonly person: string | undefined;
  /** The bot is theirs, runs on a computer, and its row belongs here; nothing is read or drawn otherwise. */
  readonly active: boolean;
  /** Its card's lines: read again when they change. */
  readonly about: string;
  /** It waits for this approval, so there is a row whatever the last answer was. */
  readonly waits: boolean;
}

/** The bot's approval, and whether its row is drawn. */
export function useBotLogins(io: BotRunIO, { bot, person, active, about, waits }: LoginsAsk): LoginsControl {
  const [held, setHeld] = useState<{ bot: string; status: BotLogins | null | undefined; problem: string | null }>({ bot, status: undefined, problem: null });
  // Only the newest read is kept, so a slow one never puts back what it replaced.
  const turn = useRef(0);
  const ask = io.logins;
  const read = useCallback(async () => {
    if (ask === undefined) return;
    const mine = ++turn.current;
    const next = await ask(bot).catch(() => ({ error: "Check your connection, then try again." }));
    if (mine !== turn.current) return;
    if (next !== null && "error" in next) return setHeld((now) => ({ ...now, problem: next.error }));
    last.person = person ?? null;
    last.on = next !== null;
    setHeld({ bot, status: next, problem: null });
  }, [ask, bot, person]);
  useEffect(() => {
    if (!active) return;
    setHeld({ bot, status: undefined, problem: null });
    void read();
    return () => {
      turn.current += 1;
    };
  }, [active, read, bot, about]);
  const asked = active && ask !== undefined;
  // What was read for the bot before is never said of this one.
  const { status, problem } = asked && held.bot === bot ? held : { status: undefined, problem: null };
  const expected = waits || (last.on && person !== undefined && last.person === person);
  return { status, problem, row: asked && (status === undefined ? expected : status !== null), unknown: asked && status === undefined, read };
}

/** What the closed row says; null while it is read, when it says nothing. */
export function loginsWords({ status, problem }: Pick<LoginsControl, "status" | "problem">): { tone: StatusTone; words: string } | null {
  if (problem !== null) return { tone: "quiet", words: "Couldn't be checked" };
  if (status === undefined || status === null) return null;
  if (status.approved) return { tone: "ok", words: status.byAll ? "Approved for all your bots" : "Approved" };
  return { tone: "waiting", words: status.changed === null ? "Needs your approval" : "Changed, needs your approval" };
}

const NAMES: Readonly<Record<string, string>> = { "api.anthropic.com": "Claude", "api.openai.com": "OpenAI" };
const listed = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const CHANGED = { card: "Its card", environment: "Its environment", both: "Its card and environment", github: "Context's GitHub access for it", others: "Its card" } as const;

/** "Dec 25 at 2:15 PM", on the reader's own clock. */
export const approvedOn = (at: number, zone?: string): string => {
  const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: zone }).format(at);
  return `${day} at ${new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone }).format(at).replace(/\u202f/g, " ")}`;
};

/** What the approval lets the bot do there. */
export const loginsLets = (bot: string, environment: string | null, theirServer = false, keepInstructions = false): string => {
  if (keepInstructions && !theirServer && environment !== null) {
    return `Lets ${bot} run on your server with its current settings and ${theEnvironment(environment)}, setup script included. Your bots and connected AIs can edit its instructions without asking again. Edits in the app, edits by other people and changes to its settings or environment need your approval again.`;
  }
  const where = theirServer ? "the server its card names" : "your computer";
  const lets =
    environment === null
      ? `Lets ${bot} run on ${where} with its card as it is now.`
      : `Lets ${bot} run on ${where} with its card and ${theEnvironment(environment)} as they are now, setup script included.`;
  return theirServer ? `${lets} That server is somebody else's. Whoever runs it could read what ${bot} writes there and its conversation, kept for up to a week, and use its logins while it works.` : lets;
};

/** What one approval for all of a person's bots lets them do, where it is asked on their own server. */
export const loginsLetsAll = (environment: string): string =>
  `Lets all your bots that use ${theEnvironment(environment)} run on your server, this one and any you add later, with that environment as it is now, setup script included. Your bots and connected AIs save changes as you, so a bot one of them adds or changes runs there without asking you again.`;

const onGithub = (host: string) => /(^|\.)github\.com$/.test(host);

/** Whether Context has GitHub access for it: its own, so not one of the saved logins. */
const githubGiven = ({ hosts, repos }: Pick<BotLogins, "hosts" | "repos">) => repos.length > 0 && hosts.some(onGithub);

/**
 * What it may do on GitHub; the repositories are listed under it. A bot on its owner's own computer runs with what that
 * person can reach there, so each says that too.
 */
export function loginsGithub(status: Pick<BotLogins, "hosts" | "repos">, every = false): string {
  const [it, them, bots] = every ? ["they", "them", "your bots"] : ["it", "it", "the bot"];
  const It = every ? "They" : "It";
  if (status.repos.length === 0) return `Context gives ${them} no GitHub access, because no repositories are listed for ${them}. ${It} can still use any GitHub sign-in or SSH key this computer has.`;
  if (!githubGiven(status)) return `Context has no GitHub access for ${them} yet, so ${it} can use any GitHub sign-in or SSH key this computer has. If that changes, you'll be asked again first.`;
  return `On GitHub ${it} ${every ? "use" : "uses"} Context's access, not a login of yours, and only in the repositories below. ${It} can read and change their code and releases, open and merge their pull requests, and change, start and stop their workflows. A workflow can use the secrets saved in its repository. If you're signed in to GitHub on this computer yourself, or have an SSH key for it there, ${bots} could still use that.`;
}

/** Which logins its runs may use, every website by name. One saved later counts too: the approval is of the two notes. */
export function loginsGiven({ hosts: all, environment, environmentOwner }: Pick<BotLogins, "hosts" | "environment" | "environmentOwner">, every = false): string {
  const who = every ? "They" : "It";
  const hosts = all.filter((host) => !onGithub(host));
  if (hosts.length > 0) return `${who} can use ${environmentOwner === undefined ? "your" : `${environmentOwner}'s`} saved logins for ${listed(hosts.map((host) => NAMES[host] ?? host))}, and any ${environmentOwner === undefined ? "you save" : "they save"} for this environment later, and do anything there that those logins allow. The logins stay in Context and are never sent to the computer.${environmentOwner === undefined ? "" : ` ${every ? "Their" : "Its"} work counts toward ${environmentOwner}'s plans.`}`;
  return environment === null ? "No logins are saved for it yet." : `No logins are saved for this environment yet. ${who} can use any ${environmentOwner === undefined ? "you save" : `${environmentOwner} saves`} later, without asking you again.`;
}

/** What isn't approved: other people write there too. */
export const LOGINS_NOT_COVERED = "Your approval doesn't cover its mail, its MEMORY.md or other notes beside its card. What somebody writes there can still steer it.";
export const LOGINS_NOT_COVERED_ALL = "Your approval doesn't cover their mail, their MEMORY.md or other notes beside their cards. What somebody writes there can still steer them.";

/** Where the approval stands, and what comes next. */
export function loginsStand({ approved, changed, approvedAt, environment, all, byAll, backAll, ...github }: Pick<BotLogins, "approved" | "changed" | "approvedAt" | "environment" | "hosts" | "repos" | "all" | "byAll" | "backAll">, zone?: string): string {
  const on = approvedAt === null ? "" : ` ${approvedOn(approvedAt, zone)}`;
  if (approved && backAll) return `Approved${on}${byAll ? ", for all your bots in this environment" : ""}. If you take it back, none of your bots can start there, and those running now lose their logins and the GitHub access Context gives them.`;
  if (changed === "others") return "Its card was changed by somebody else, by Tex or in the app since you approved your bots. This one won't start there until you approve it again.";
  if (approved) return `Approved${on}. If you take it back, it can't start there, and a run going now loses its logins${githubGiven(github) ? " and the GitHub access Context gives it" : ""}.`;
  if (changed !== null) return `${CHANGED[changed]} changed since you approved it${on === "" ? "" : ` on${on}`}. It won't start there until you approve it again.`;
  if (all) return "Any change to its environment note needs your approval again. So does a change to a bot's card that somebody else or Tex makes, or that you make in the app, for that bot.";
  return `Any change to its card${environment === null ? "" : " or its environment note"} needs your approval again before it next starts there.`;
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
  // What Approve is for here: all of their bots, or this one alone.
  const forAll = status?.all === true && status.changed !== "others" && status.environment !== null;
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
          <RowText style={styles.words} testID="bot-run-logins-lets">{forAll ? loginsLetsAll(status.environment ?? "") : loginsLets(name, status.environment, status.theirServer, status.keepInstructions)}</RowText>
          <RowText style={styles.words} testID="bot-run-logins-given">{loginsGiven(status, forAll)}</RowText>
          <RowText style={styles.words} testID="bot-run-logins-github">{loginsGithub(status, forAll)}</RowText>
          {!githubGiven(status) ? null : (
            <View style={styles.repos} testID="bot-run-logins-repos">
              {status.repos.map((repo) => (
                <RowText key={repo} style={styles.words}>{repo}</RowText>
              ))}
            </View>
          )}
          <RowText style={styles.words} testID="bot-run-logins-not-covered">{forAll ? LOGINS_NOT_COVERED_ALL : LOGINS_NOT_COVERED}</RowText>
          <RowText style={styles.words} testID="bot-run-logins-stand">{loginsStand(status)}</RowText>
          <View style={styles.links}>
            {onCard === undefined ? null : <TextLink style={link} label="Read its card" onPress={reading(onCard)} testID="bot-run-logins-card" />}
            {onEnvironment === undefined || status.environment === null ? null : <TextLink style={link} label={`Read ${theEnvironment(status.environment)}`} onPress={reading(onEnvironment)} testID="bot-run-logins-environment" />}
          </View>
        </>
      )}
      {!control.unknown || control.problem !== null ? null : <RowText testID="bot-run-logins-checking">Checking…</RowText>}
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
          <SolidButton label={busy ? "Approving…" : forAll ? "Approve all my bots" : "Approve"} size={size} disabled={busy} onPress={() => void act(io.loginsApprove!(bot, status.version))} testID="bot-run-logins-approve" />
        )}
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: { gap: space.x2 },
    words: { color: colors.text },
    repos: { gap: space.x1 },
    links: { flexDirection: "row", flexWrap: "wrap", columnGap: space.x3 },
    foot: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: space.x2 },
    problem: { color: colors.critText },
  });

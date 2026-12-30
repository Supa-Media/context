/**
 * A bot's panel from the Bots page, its own page and the office: the same panel Agent Mail opens beside its chat
 * (`agentMail/parts/BotDetails.tsx`; Seyi, 2026-12-24: "can we use the same bot panel as the /mail page?"). This file
 * says what the page knows of the bot as a `BotView`; the rows under More settings that both places share are
 * `BotMore.tsx`.
 *
 * Only its person changes where it works and its caps (the owner, 2026-11-25: "only they can assign their bots to
 * areas, adjust usage caps"); everyone else sees them. Refresh asks the bot, by mail, to send its name and logo again;
 * Context never fetches a picture itself.
 */

import { botSign, type BotSign } from "@context/shared/src/botSign.cjs";
import { HARNESS_LABEL, type RunSettings } from "@context/shared/src/botRunner.cjs";
import { useEffect, useMemo, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { BackButton } from "../../../../design/components/BackButton";
import { TextLink } from "../../../../design/components/TextLink";
import { ViewSwitch } from "../../../../design/components/ViewSwitch";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { OUTSIDE_HINT, POSITIONS, filesOf, outsideFacts, seatsOf, statusOf } from "../../../agentMail/live/botFiles";
import { CloseKey } from "../../../agentMail/parts/Bits";
import { BotDetails, type PanelLink } from "../../../agentMail/parts/BotDetails";
import { Section } from "../../../agentMail/parts/Section";
import type { BotView } from "../../../agentMail/ports";
import { MAIL_HOME } from "../../../mailPage/mailAddress";
import { useMailRoute } from "../../../mailPage/MailRouteContext";
import { projectsFolderNow } from "../../jobIcons/jobFoldersNow";
import { ControllerPanel } from "../projects/ControllerPanel";
import type { FolderListSource, ListNote } from "../../listBlock/model";
import type { PropertyChanges } from "../useFolderPage";
import { OwnerFace, type Face } from "../Glyphs";
import type { Thread } from "./areaMail";
import { botMailNote, mailOfBot, type Bot, type Conversation } from "./bots";
import { setupPromptOf } from "./BotSetup";
import { BotMore } from "./BotMore";
import { BotPanelStatus } from "./BotPanelStatus";
import { botKindLine } from "./botKindLine";
import { GoogleApproval } from "./GoogleSetup";
import { useGoogleLogin, useLinkedCodex } from "./linkedEnvironment";
import { cardPresence, useBotHealth, useBotHookRow, useBotMail } from "./botHealth";
import { helpersOf } from "./botHelpers";
import { runOfCard } from "./runSetup";
import { useBotPanelOrg, type BotPanelOrg } from "./botPanelOrg";
import { SeatMail } from "./SeatMail";
import { readingFor } from "./BotLogins";
import { BotRunRows, type BotRunRowsProps, type RowAsk } from "./BotRunRows";
import { lastRunNote, type HealthFix } from "./runHealth";
import { environmentFolderOf, environmentsIn } from "./environments";
import { othersEnvironments } from "./othersEnvironments";
import { useBotRun } from "./useBotRun";
import { environmentPathOf } from "@context/shared/src/botEnvironment.cjs";
import type { BotRunIO } from "./useBotRunIO";
import { useNotesIn } from "./useNotesIn";
import { startedMail } from "./refreshBot";
import { texBotView, useTexBot } from "./TexBotView";

export interface BotPanelProps {
  bot: Bot;
  root: string;
  notes: readonly ListNote[];
  conversations: readonly Conversation[];
  threads: ReadonlyMap<string, Thread>;
  width: number;
  canEdit: boolean;
  me?: string;
  faceOf: (owner: string | null) => Face;
  create?: (path: string, text: string) => Promise<unknown>;
  /** Reads a note and saves it back with the version read: how Refresh adds a line to mail already there. */
  io?: { read(path: string): Promise<{ text: string; etag?: string }>; write(path: string, text: string, expectedEtag?: string): Promise<unknown> };
  /** The workspace's `@handle`, named in what Refresh asks. */
  workspace?: string;
  /** The workspace's id, for its saved webhooks in Setup; absent in a fixture. */
  workspaceId?: string;
  chooseMany: (target: string, changes: PropertyChanges, creates: boolean) => Promise<string | null>;
  open: (path: string) => void;
  onClose: () => void;
  /** The bot runner's IO, only while its flag is on for the reader: its spend and how it runs (`BotSpend.tsx`). */
  run?: BotRunIO;
  /** Drawn as the page on a phone: a Back to the list in place of Close (the bot runner mocks, fix 6). */
  back?: string;
  /** Opens one of its person's environments in the Bots page's editor (null for a new one). */
  editEnvironment?: (name: string | null) => void;
  /** Opens a helper's thread, its chat, from Helpers (the Bots page); absent, it opens in Agent Mail. */
  openHelper?: (path: string) => void;
  /** Opens the reader's chat with it in this panel's place (the Bots page's side panel); absent, their mail with it opens in Agent Mail. */
  openChat?: () => void;
  /** Opens its own page; absent there. */
  openPage?: () => void;
  /** Drawn as its own page, whose title already says its name: no Close and no name of its own. */
  page?: boolean;
  /** The page draws its Back above it, where it stays put as the panel scrolls (a phone). */
  barAbove?: boolean;
  /** Reads the folders the page's notes don't hold: its memory, and the positions it holds. */
  source?: FolderListSource;
}

const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

export function BotPanel({ bot, root, notes, conversations, threads, width, canEdit, me, faceOf, create, io, workspace, workspaceId, chooseMany, open, onClose, run, back, editEnvironment, openHelper, openChat, openPage, page: onPage = false, barAbove = false, source }: BotPanelProps) {
  const styles = useThemedStyles(makeStyles);
  const linkedCodex = useLinkedCodex();
  const loginId = useGoogleLogin();
  const org = useBotPanelOrg();
  // The office draws a bot's page inside its side panel, where nothing else says its name or closes it.
  const page = onPage && org === null;
  const mail = mailOfBot(bot, conversations);
  // Its health, from its webhook's last call or its last check-in, and its routines' answers (`botHealth.tsx`).
  const health = useBotHealth(bot.slug, bot.card.reach, cardPresence(bot.card));
  const waiting = useBotMail(bot.slug);
  const beyond = useNotesIn(source, [folderOf(bot.card.path), POSITIONS]);
  const seats = useMemo(() => seatsOf(bot, beyond ?? []), [bot, beyond]);
  const files = useMemo(() => filesOf(bot, seats, [...notes, ...(beyond ?? [])]), [bot, seats, notes, beyond]);
  const mine = me === undefined ? null : botMailNote(bot, me);
  const hasMine = mine !== null && (notes.some((note) => note.path === mine) || startedMail(mine));
  const canWrite = canEdit && create !== undefined && me !== undefined && mine !== null;
  const editsCaps = canEdit && bot.mine;
  const hookRow = useBotHookRow(bot.slug);
  const hooked = hookRow !== null && hookRow !== undefined;
  const mayChange = canEdit && (bot.mine || hookRow?.canReplace === true);
  // The runner's status; nothing new is drawn until it answers `on` (`useBotRun.ts`).
  const runner = useBotRun(run, bot.slug);
  const live = run !== undefined && runner.status?.on === true ? runner.status : null;
  const [saved, setSaved] = useState<{ slug: string; run: RunSettings } | null>(null);
  const settings = saved?.slug === bot.slug ? saved.run : (bot.run ?? runOfCard({}, bot.card.bot));
  useEffect(() => {
    if (saved && (saved.slug !== bot.slug || (saved.run.harness === bot.run?.harness && saved.run.model === bot.run.model))) setSaved(null);
  }, [bot.run, bot.slug, saved]);
  // What its card says, before and whatever the runner answers: a Context managed bot is never drawn as a webhook bot
  // while the runner is asked or can't be reached (Dev, 2026-12-13, of Urkel's panel showing its old Cursor webhook).
  const card = notes.find((note) => note.path === bot.card.path)?.properties ?? {};
  // A bot on Tex's system, for a reader with the flag: no runner or webhook speaks for it (`TexBotView.tsx`).
  const tex = useTexBot(bot, card, run);
  // A bot on a lent computer (`runs_on: computer`) is Context's to start too, so its status is the gateway's
  // (docs/decisions/app-and-console/computers.md).
  const computerCard = settings.runsOn === "computer";
  const managedCard = settings.runsOn === "cloudflare" || computerCard;
  const managed = live !== null && managedCard;
  // The numbered steps show under More settings only once the status line's fix asks for them (Set it up again, Show it).
  const [stepsShown, setStepsShown] = useState(false);
  // Once it is working again, the next problem asks for them again.
  useEffect(() => {
    if (health?.bad !== true) setStepsShown(false);
  }, [health?.bad]);
  const [askMore, setAskMore] = useState(0);
  const showMore = () => setAskMore((n) => n + 1);
  const showSteps = () => {
    setStepsShown(true);
    showMore();
  };
  const writeRun = (changes: PropertyChanges) => chooseMany(bot.card.path, changes, false);
  // The status line's fix for its cause: a run row opened, the newest run's transcript, or a fresh workspace.
  const [ask, setAsk] = useState<RowAsk | null>(linkedCodex ? { row: "harness", n: 1 } : null);
  const fix = (how: HealthFix) => {
    if (how === "fresh") return runner.startFresh();
    if (how === "last-run") return open(lastRunNote(bot.card.path, notes.map((note) => note.path)) ?? bot.card.path);
    showMore();
    setAsk({ row: how === "reconnect" ? "billing" : "keys", reconnect: how === "reconnect", n: (ask?.n ?? 0) + 1 });
  };
  // A conversation opens in Agent Mail where the console has it, else as its note (Dev2, 2026-11-26).
  const mailRoute = useMailRoute();
  const openMail = (path: string) => (mailRoute === undefined ? open(path) : mailRoute.openThread(path));
  const openTheirMail = () => {
    if (hasMine) return openMail(mine!);
    mailRoute?.go?.({ ...MAIL_HOME, to: bot.slug }, "push");
  };
  const lastRun = managed ? lastRunNote(bot.card.path, notes.map((note) => note.path)) : null;

  // Pause stops the runner starting it (`botRunner/gate.js` reads the card's `paused`); Resume clears it.
  const paused = card.paused === "true";
  const asking = run !== undefined && runner.status === undefined;
  const prompt = setupPromptOf(bot, hooked ? "webhook" : bot.card.reach === "mail" || (bot.card.reach !== "webhook" && health?.via === "check") ? "check" : "webhook", workspace, bot.card.path);
  const unset = tex === null && !managedCard && (health?.state === "not set up" || health?.state === "not checking");
  // Healthy or paused, its status is the panel's one line; anything to wait for or put right is drawn with its fix.
  const wrong =
    asking ||
    (managed
      ? live.run.unread === true || !live.run.health.ok || (!paused && (live.place?.waiting ?? null) !== null) || (live.run.state === "paused" && !paused) || (health?.bad === true && !paused && live.run.state !== "running")
      : managedCard && run !== undefined
        ? true
        : health !== undefined && !paused && (health.bad || health.state === "not set up" || health.state === "not checking"));
  const environmentPath = bot.environment ? environmentPathOf(bot.card.path, bot.environment) : null;
  const showLogins = () => {
    showMore();
    setAsk({ row: "logins", n: (ask?.n ?? 0) + 1 });
  };
  // Back from reading a note its Logins row asks about: the row is open as it was left.
  useEffect(() => {
    if (readingFor.slug !== bot.slug) return;
    readingFor.slug = null;
    showLogins();
    // Only on arriving at this bot; what the row was left for doesn't change while its panel is up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot.slug]);
  const rows: Omit<BotRunRowsProps, "only"> | null =
    live === null || run === undefined
      ? null
      : { onSwitched: (value) => setSaved({ slug: bot.slug, run: value }), slug: bot.slug, name: bot.name, mine: bot.mine, run: settings, environment: bot.environment ?? null, sealedKey: live.key, io: run, write: writeRun, onSealed: runner.sealed, environments: environmentsIn(environmentFolderOf(bot.card.path), notes), ...(source === undefined ? {} : { othersEnvironments: () => othersEnvironments(source, bot.card.path, notes) }), ...(editEnvironment === undefined ? {} : { onEditEnvironment: editEnvironment }), workspace: live.run.workspace, fresh: runner, ask, readOnly: !editsCaps, onOpenCard: () => open(bot.card.path), onLogins: runner.refresh, openEnvironmentRow: () => setAsk({ row: "environment", n: (ask?.n ?? 0) + 1 }), ...(me === undefined ? {} : { reader: me }), waitsForLogins: live.place?.waiting?.reason === "loginApproval", ...(environmentPath === null ? {} : { onOpenEnvironment: () => open(environmentPath) }) };
  const manual = managed && editsCaps && live.manual === true && live.run.state !== "paused" && live.run.state !== "off" ? run : undefined;

  const base: BotView = {
    status: statusOf(managed ? live.run : null, managedCard ? null : (health ?? null), paused, computerCard ? (live?.place ?? null) : null),
    ...(wrong
      ? { trouble: <BotPanelStatus bot={bot} health={health} live={managed ? live : null} asking={asking} fresh={runner} onFix={fix} mayChange={mayChange} prompt={prompt} showSetup={showMore} showSteps={showSteps} lastCallAt={hookRow?.lastCallAt ?? null} managedCard={managedCard && run !== undefined} {...(editsCaps ? { onLogins: showLogins } : {})} /> }
      : {}),
    paused,
    // Nothing reaches a bot that isn't set up, so it has no Chat until it is.
    ...(openChat === undefined || unset ? {} : { onChat: openChat }),
    ...(manual === undefined
      ? {}
      : {
          onWake: async () => {
            const answer = await manual.wake(bot.slug);
            return "error" in answer ? answer.error : null;
          },
        }),
    ...(editsCaps ? { onPause: () => writeRun([["paused", paused ? null : "true"]]) } : {}),
    helpers: helpersOf(bot, notes),
    files,
    ...(managed && rows !== null ? { run: { rows, now: live.run, editable: editsCaps, onLimit: (dollars: number) => writeRun([["daily_limit", String(dollars)]]), onRaise: runner.raise } } : {}),
    facts: managed ? [] : outsideFacts(bot, settings, hooked),
    ...(bot.mine ? (managedCard ? {} : { hint: OUTSIDE_HINT }) : { hint: `Only ${bot.whose || "its person"} changes its setup.` }),
    askMore,
    more: (
      <BotMore
        bot={bot} root={root} notes={notes} mail={mail} threads={threads} canEdit={canEdit} chooseMany={chooseMany} open={open} openMail={openMail} managed={managedCard || tex !== null} steps={stepsShown}
        {...(rows === null || managedCard || tex !== null ? {} : { runRows: <BotRunRows {...rows} only={["harness", "model", "billing", "runs_on"]} /> })}
        {...(me === undefined ? {} : { me })} {...(create === undefined ? {} : { create })} {...(io === undefined ? {} : { io })}
        {...(workspace === undefined ? {} : { workspace })} {...(workspaceId === undefined ? {} : { workspaceId })}
      />
    ),
  };

  const view = tex === null ? base : texBotView(tex, base, { editable: editsCaps, write: writeRun, rows, onRaise: runner.raise, now: live?.run ?? null });

  const unreplied = waiting?.unreplied ?? 0;
  const links: PanelLink[] = [
    ...(openChat !== undefined
      ? []
      : hasMine || (canWrite && mailRoute?.go !== undefined)
        ? [{ label: unreplied > 0 ? `Mail with ${bot.name}, ${unreplied} unanswered` : `Mail with ${bot.name}`, onPress: openTheirMail, testID: "bot-panel-mail" }]
        : []),
    ...(openPage === undefined ? [] : [{ label: `${bot.name}’s full page`, onPress: openPage, testID: "bot-panel-page" }]),
    ...(lastRun === null ? [] : [{ label: "Last run", onPress: () => open(lastRun), testID: "bot-panel-last-run" }]),
  ];
  const kind = tex !== null ? (bot.mine ? "Your bot" : bot.whose ? `${bot.whose}’s bot` : "Bot") : botKindLine({ bot: bot.card.bot, reach: bot.card.reach, checksEvery: bot.card.checksEvery ?? null, managed: managedCard ? HARNESS_LABEL[settings.harness] : null, ...(computerCard ? { computer: true } : {}), hooked, whose: bot.mine ? null : bot.whose || null });

  return (
    <View style={[styles.panel, { width: "100%", maxWidth: width }]} testID="bot-panel">
      {page || barAbove ? null : (
        <View style={[styles.bar, back === undefined && styles.barEnd, org === null && styles.pinned]}>
          {back === undefined ? <CloseKey label={`Close ${bot.name}`} onPress={onClose} testID="bot-panel-close" /> : <BackButton alone to={back} onPress={onClose} touch testID="bot-panel-back" />}
        </View>
      )}
      {loginId && editsCaps && run?.managed ? <GoogleApproval key={loginId} loginId={loginId} bot={bot.slug} request={run.managed} /> : null}
      <View style={[styles.full, page && styles.flush]}>
        <BotDetails
          face={<OwnerFace face={faceOf(bot.name)} size={72} />}
          name={page ? null : bot.name}
          seat={seats.length > 0 ? seats.map((seat) => seat.title).join(", ") : source !== undefined && beyond === null ? "" : kind}
          sign={signOf(card, settings, bot.mine, managed ? live : null)}
          // Drawn once its positions are read, so nothing moves down under a finger. `/mail` waits the same way.
          bot={source !== undefined && beyond === null ? undefined : view}
          file={null}
          onFile={(file) => open(file.path)}
          onHelper={openHelper ?? openMail}
          links={links}
        >
          {source?.queryNotes === undefined || !bot.slug.trim() ? null : (
            <ControllerPanel key={JSON.stringify([workspaceId, bot.slug])} source={source} folder={projectsFolderNow()} holder={bot.slug} />
          )}
          {org === null ? null : <OrgSections org={org} holder={bot.name} open={openMail} />}
        </BotDetails>
      </View>
    </View>
  );
}

/** What Agent Mail is told of a bot (`data/botState.ts`), from its card and its runner's answer here. */
function signOf(card: Record<string, unknown>, settings: RunSettings, mine: boolean, live: { active?: { harness: string; model: string }; run: { state: string } } | null): BotSign {
  const now = Date.now();
  const running = live?.run.state === "running" ? { model: live.active?.model ?? null, backup: live.active !== undefined && live.active.model !== settings.model, until: now + 60_000 } : null;
  const sign = botSign({ props: { ...card, harness: settings.harness, model: settings.model }, health: { running, problem: null, backup: null, spend: null }, tellWhy: mine, now });
  if (live !== null && live.run.state !== "off") return sign;
  // Nothing answers for it here, so only its models are said.
  const { model, backup, first } = sign;
  return { here: false, running: false, ...(model === undefined ? {} : { model }), ...(backup === undefined ? {} : { backup }), ...(first === undefined ? {} : { first }) };
}

/** What the office adds: mail to a seat it holds (Dev2, 2026-12-16: "position first"), and its seats and powers. */
function OrgSections({ org, holder, open }: { org: BotPanelOrg; holder: string; open: (path: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const [to, setTo] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const seat = org.mailSeats.find((each) => each.id === to) ?? org.mailSeats[0];
  return (
    <>
      {seat === undefined ? null : (
        <Section head="Mail its position">
          <View style={styles.inset}>
            {org.mailSeats.length < 2 ? null : (
              <ViewSwitch options={org.mailSeats.map((each) => ({ value: each.id, label: each.title }))} value={seat.id} onChange={setTo} label="Mail to" optionTestID={(value) => `bot-panel-mail-to-${value}`} />
            )}
            <SeatMail key={seat.id} seat={seat} holder={holder} send={org.mailSeat} open={open} />
          </View>
        </Section>
      )}
      {org.seats === null ? null : (
        <Section head="Seats and powers">
          <View style={styles.inset}>
            <TextLink label={shown ? "Hide them" : "Change them"} onPress={() => setShown(!shown)} testID="bot-panel-seats" />
          </View>
          {shown ? <View style={styles.seats}>{org.seats}</View> : null}
        </Section>
      )}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { gap: space.x1 },
    bar: { flexDirection: "row", alignItems: "center" },
    barEnd: { justifyContent: "flex-end" },
    // Close stays in view as the panel scrolls, as it does in Agent Mail. The side panel is the web's; a phone has `barAbove`.
    pinned: Platform.OS === "web" ? ({ position: "sticky", top: 0, zIndex: 1, marginHorizontal: -space.x4, paddingHorizontal: space.x4, backgroundColor: colors.chromeSurface } as never) : {},
    // Every place this panel sits in pads its sides; its rows carry their own, so a pressed one reaches the edges.
    full: { marginHorizontal: -space.x4 },
    // On its own page the rows line up with the title above them.
    flush: { marginHorizontal: -space.x5 },
    inset: { gap: space.x2, paddingHorizontal: space.x5 },
    seats: { minHeight: 0 },
  });

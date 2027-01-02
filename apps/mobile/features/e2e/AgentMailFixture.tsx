import { useEffect, useMemo } from "react";
import { LoadingGroup } from "../design/components/LoadingGroup";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { densityFor } from "../app/frame";
import { AsideStrip } from "../console/aside/AsideStrip";
import { BUSY_CARDS, BUSY_DIRECTS, BUSY_PEOPLE, BUSY_THREADS, BUSY_TITLES } from "../../../../packages/mail/screens/app/fake/busy";
import { fakeReviewAuthority, reviewAskRow } from "../../../../packages/mail/screens/app/fake/reviews";
import { fakeMail, type FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { fakeBots, learnFakeBots } from "../../../../packages/mail/screens/app/fake/bots";
import { FAKE_PICTURE, FAKE_SHEET, fakeFiles } from "../../../../packages/mail/screens/app/fake/files";
import { FAKE_THREADS, type FakeThread } from "../../../../packages/mail/screens/app/fake/mail";
import { FAKE_SIGNS, progressThreads, signClock, signThread } from "../../../../packages/mail/screens/app/fake/signs";
import { learnBot } from "../../../../packages/mail/screens/app/data/botState";
import { fakeOutbox, fakePorts, fakeSaved } from "../../../../packages/mail/screens/app/fake/ports";
import { ANSWER_THREADS, FINISHED_PROJECTS } from "../../../../packages/mail/screens/app/fake/answers";
import { FAKE_GROUPS, GROUP_DIRECTS, GROUP_PEOPLE, GROUP_THREADS } from "../../../../packages/mail/screens/app/fake/groups";
import { ME, PEOPLE } from "../../../../packages/mail/screens/app/fake/people";
import { FILED, peopleMail } from "../../../../packages/mail/screens/app/fake/pinned";
import { clearBots, setBots } from "../console/faces/botIdentity";
import { MailRouteProvider, type MailRoute } from "../../../../packages/mail/screens/page/MailRouteContext";
import { TexChatView } from "../tex/chat/TexChatTab";
import { useFakePrompts } from "../../../../packages/mail/screens/app/fake/prompts";
import { AppFrameVisualFixture } from "./AppFrameVisualFixture";
import { LOGOS } from "./BotsPageFixture";
import { fakeTurn, useFakeTexChat } from "./TexChatFixture";

/**
 * `/e2e-fixture?screen=agent-mail`: Agent Mail over made-up mail, with no account and no network, for the screenshots
 * and for trying it by hand. `at`: `clear` leaves nothing waiting, `offline` is a device with no network, `updating`
 * draws the saved copy before the current one lands, `waiting` has nothing saved and no answer yet, and `arrive` sends one new message five seconds in,
 * `slow` never hears back about what is sent, `full` holds two only this tab has, one refused, `unheard` sends with no answer and nothing kept, `refused` holds an answer the server would not take, `first` is someone's first opening, with nothing kept and nothing marked new, `nobody` is somebody with no bot, teammate or mail yet, and `long` gives the first thread 120 messages, to scroll and load. `pages` adds asks made in comments on pages, and `prompts` adds what AIs wait for a yes on. `problems` has a bot with each kind of problem, and one with a long position. `groups` is that window with a group chat in it, to start another from.
 * `answers` has asks answered and waiting to be accepted, one the reader owes and one they can take back.
 * `progress` has two asks whose bots have sent an update and no answer yet.
 * `sign-` and a name in `FAKE_SIGNS` is a message to a bot that is at work on it, or is not.
 * `tex-` and `5`, `90` or `done` is Tex's chat that many seconds into a turn, or once it is answered.
 * `review` puts a formal review in Needs you, with a vote kept only in the fixture.
 * `busy` is the whole app window over mail in the
 * shape a busy workspace has: long lists of sides named by id, bots writing to each other, and 208 closed threads. `pins1` to `pins12` is that window with that many chats pinned, over bosses, peers and directs. `sections` is it with two sections of the reader's own.
 */
export function AgentMailFixture({ at }: { at?: string }) {
  if (at === "busy") return <InWindow mail={busyMail} cards={BUSY_CARDS} />;
  if (at === "groups") return <InWindow mail={groupsMail} cards={[]} />;
  if (at === "sections") return <InWindow mail={() => peopleMail(1, FILED)} cards={[]} />;
  const pins = /^pins(\d+)$/.exec(at ?? "");
  return pins === null ? <OnePage at={at} /> : <InWindow mail={() => peopleMail(Number(pins[1]))} cards={[]} />;
}

/** `&slow=1` with `at=files`: a file never finishes going up. */
const SLOW = typeof location !== "undefined" && new URLSearchParams(location.search).get("slow") === "1";
const ROUTE = { open: true, workspaceId: "ws-fixture", slug: "harbor", me: "@ada", openMail: () => {}, openHome: () => {}, openThread: () => {}, closeMail: () => {}, toggle: () => {} } as MailRoute;

const groupsMail = () => fakeMail({ threads: GROUP_THREADS, named: GROUP_PEOPLE, directs: GROUP_DIRECTS, groups: FAKE_GROUPS });
const busyMail = () => fakeMail({ threads: BUSY_THREADS, named: BUSY_PEOPLE, directs: BUSY_DIRECTS, titles: BUSY_TITLES });

function InWindow({ mail, cards }: { mail: () => FakeMail; cards: typeof BUSY_CARDS }) {
  const phone = densityFor(useWindowDimensions().width) === "compact";
  const ports = useMemo(() => fakePorts(mail(), { Tex: FakeTex }), []); // eslint-disable-line react-hooks/exhaustive-deps -- made once
  useEffect(() => {
    const { bram, juniper, quill, tansy } = fakeBots();
    learnFakeBots({ "tide-keeper": quill!, "log-keeper": tansy!, "buoy-bot": juniper!, ledger: juniper!, tansy: tansy!, bram: bram!, "knot-checker": bram!, deckhand: quill!, "sail-worker": juniper! });
    setBots(cards.map((card) => ({ ...card, src: card.name === "Buoy" ? LOGOS["grok-bot"]! : card.name === "Ledger" ? LOGOS.finance! : null })));
    return clearBots;
  }, [cards]);
  const page = <MailApp ports={ports} onBack={() => {}} />;
  if (phone) return <View style={styles.page}>{page}</View>;
  return (
    <MailRouteProvider value={ROUTE}>
      <AppFrameVisualFixture wholePage main={page} aside={<AsideStrip tabs={["meetings", "tex", "vault"]} showing="meetings" recording={false} onUnfold={() => {}} onSearch={() => {}} />} />
    </MailRouteProvider>
  );
}

function OnePage({ at }: { at?: string }) {
  const prompts = useFakePrompts();
  const sign = at?.startsWith("sign-") ? FAKE_SIGNS[at.slice(5)] : undefined;
  const ports = useMemo(() => {
    learnFakeBots(fakeBots({ every: at === "problems" }));
    if (at === "review") {
      const review = {
        id: "rv-0123456789abcdef0123456789abcdef", topic: "Release checklist", revision: 4,
        position: { id: "pos-2", title: "Operations lead" }, owed: ["pos-2"], note: "projects/slipway/plan.md",
      };
      const authority = fakeReviewAuthority({ reviews: [review], positions: ["pos-2"] });
      return fakePorts(fakeMail({ pages: [reviewAskRow(review)] }), { Tex: FakeTex, authority: authority.ask });
    }
    if (sign !== undefined) learnBot(["marlow"], sign.bot());
    const threads = at === "clear" ? FAKE_THREADS.map((each) => ({ ...each, waiting_on: null })) : at === "long" ? [longer(FAKE_THREADS[0]!), ...FAKE_THREADS.slice(1)] : sign !== undefined ? [signThread(sign), ...FAKE_THREADS.slice(1)] : at === "answers" ? [...ANSWER_THREADS, ...FAKE_THREADS.slice(1, 5)] : at === "progress" ? progressThreads() : at === "files" ? [carrying(FAKE_THREADS[0]!), ...FAKE_THREADS.slice(1)] : FAKE_THREADS;
    const drawn = at === "first" ? threads.map((each) => ({ ...each, unread: false })) : threads;
    const named = at === "problems" ? { ...PEOPLE, quill: { ...PEOPLE.quill!, seat: "Lead of the harbor logbook, tide tables and weather notes" } } : PEOPLE;
    const mail = at === "nobody" ? nobodyMail() : fakeMail({ threads: drawn, named, ...(at === "answers" ? { pages: FINISHED_PROJECTS } : {}), wait: at === "updating" || at === "waiting" ? 60_000 : 0, ...(sign === undefined ? {} : { now: signClock() }) });
    if (at === "arrive" || at === "long") setTimeout(() => mail.arrive(threads[0]!.thread, "One more thing: the oak edge comes from the same yard."), 5_000);
    if (at === "slow") mail.api.reply = () => new Promise(() => {});
    if (at === "unheard") mail.api.reply = () => Promise.reject(new Error("no answer"));
    if (at === "pages") askOnPages(mail);
    const saved = fakeSaved();
    if (at === "updating") saved.keep(mail.saved());
    return fakePorts(mail, { Tex: at?.startsWith("tex-") ? TURNS[at.slice(4)] ?? FakeTex : FakeTex, offline: at === "offline", ...(at === "nobody" ? { addBot: () => {}, invite: () => {} } : {}), ...(at === "refused" ? { outbox: refused(mail) } : at === "full" ? { outbox: full(mail) } : at === "unheard" ? { outbox: null } : {}), tex: { working: false, waiting: at === "tex" }, saved, ...(at === "files" ? { files: fakeFiles({ wait: SLOW ? 600_000 : 2_000 }) } : {}) });
  }, [at, sign]);
  return (
    <View style={styles.page}>
      <LoadingGroup>
        <MailApp ports={at === "prompts" ? { ...ports, prompts } : ports} onBack={() => {}} />
      </LoadingGroup>
    </View>
  );
}

/** Somebody new, with no bot, no teammate and no mail. */
const nobodyMail = () => fakeMail({ threads: [], directs: [], bosses: [], peers: [], closed: [] });

const refused = (mail: FakeMail) => {
  const { thread, chat } = FAKE_THREADS[0]!;
  return fakeOutbox(mail.api, mail.now, [{ id: "no", at: new Date(mail.now()).toISOString(), chat, thread, topic: "", text: "Larch with an oak edge. Order it.", problem: "They aren't in this conversation any more." }]);
};

/** A device with no room: what waits is held by this tab alone. */
const full = (mail: FakeMail) => {
  const { thread, chat } = FAKE_THREADS[0]!;
  const one = { at: new Date(mail.now()).toISOString(), chat, thread, topic: "", tabOnly: true as const };
  return fakeOutbox(mail.api, mail.now, [
    { ...one, id: "no", text: "Larch with an oak edge.", problem: "They aren't in this conversation any more." },
    { ...one, id: "going", text: "Order it today.", problem: null },
  ]);
};

/** Two asks made in comments on pages: one says who wrote it, one does not. */
function askOnPages(mail: FakeMail) {
  const read = mail.api.asks;
  mail.api.asks = async (next) => {
    const had = await read(next);
    const on = (ask: string, note: string, from: string, comment: string | null) => ({ ...had.you[0]!, ask, note, from, comment, thread: null, chat: null, topic: "", source: "comment" as const, excerpt: undefined, due_at: null, overdue: false });
    const made = [on("page-1", "team/tide-logbook/about.md", "juniper", "q7r2"), { ...on("page-2", "team/summer-plan.md", "", null), by: "assignee" as const }];
    return { ...had, you: [...made, ...had.you], counts: { ...had.counts, you: had.counts.you + made.length } };
  };
}

/** 118 more lines before the ones it has. */
const longer = (thread: FakeThread): FakeThread => ({
  ...thread,
  messages: [
    ...Array.from({ length: 118 }, (_, i) => ({ ...thread.messages[0]!, message: `old-${i}`, at: new Date(2026, 4, 1 + Math.floor(i / 4), 9, i % 60).toISOString(), from: i % 2 ? thread.messages[0]!.from : thread.messages[1]!.from, to: thread.messages[0]!.to, text: `Line ${i + 1} of the slipway talk.` })),
    ...thread.messages,
  ],
});

/** Its first messages again, one quoting and one carrying files. */
function carrying(thread: FakeThread): FakeThread {
  const [first, second] = [thread.messages[0]!, thread.messages[1]!];
  const later = (minutes: number) => new Date(Date.parse(first.at) + minutes * 60_000).toISOString();
  return {
    ...thread,
    messages: [
      ...thread.messages.slice(0, -1),
      { ...first, message: "carries", at: later(60), kind: "reply", from: "marlow", to: ME, text: `Here it is on the ramp, with the parts we still need.\n\n![[${FAKE_PICTURE}|Ramp at low tide.png]]\n![[${FAKE_SHEET}|Winch parts.csv]]` },
      { ...second, message: "quotes", at: later(95), kind: "reply", from: ME, to: "marlow", text: "> the parts we still need\n\nAre any of these on the chandler’s shelf?\n\nOrder whatever isn’t today." },
      thread.messages[thread.messages.length - 1]!,
    ],
  };
}

const TURNS = Object.fromEntries(
  ["5", "90", "done"].map((word) => [
    word,
    function FakeTexTurn() {
      return <TexChatView view={useFakeTexChat(false, fakeTurn(word))} />;
    },
  ]),
);

export function FakeTex() {
  return <TexChatView view={useFakeTexChat(false)} />;
}

const styles = StyleSheet.create({ page: { flex: 1 } });

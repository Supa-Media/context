import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { MailApp } from "../console/agentMail/MailApp";
import { fakeMail, type FakeMail } from "../console/agentMail/fake/api";
import { FAKE_THREADS, type FakeThread } from "../console/agentMail/fake/mail";
import { fakeOutbox, fakePorts, fakeSaved } from "../console/agentMail/fake/ports";
import { TexChatView } from "../tex/chat/TexChatTab";
import { useFakeTexChat } from "./TexChatFixture";

/**
 * `/e2e-fixture?screen=agent-mail`: Agent Mail over made-up mail, with no account and no network, for the screenshots
 * and for trying it by hand. `at`: `clear` leaves nothing waiting, `offline` is a device with no network, `updating`
 * draws the saved copy before the current one lands, and `arrive` sends one new message five seconds in,
 * `refused` holds an answer the server would not take, `first` is someone's first opening, with nothing kept and nothing marked new, and `long` gives the first thread 120 messages, to scroll and load.
 */
export function AgentMailFixture({ at }: { at?: string }) {
  const ports = useMemo(() => {
    const threads = at === "clear" ? FAKE_THREADS.map((each) => ({ ...each, waiting_on: null })) : at === "long" ? [longer(FAKE_THREADS[0]!), ...FAKE_THREADS.slice(1)] : FAKE_THREADS;
    const drawn = at === "first" ? threads.map((each) => ({ ...each, unread: false })) : threads;
    const mail = fakeMail({ threads: drawn, wait: at === "updating" ? 60_000 : 0 });
    if (at === "arrive" || at === "long") setTimeout(() => mail.arrive(threads[0]!.thread, "One more thing: the oak edge comes from the same yard."), 5_000);
    const saved = fakeSaved();
    if (at === "updating") saved.keep(mail.saved());
    return fakePorts(mail, { Tex: FakeTex, offline: at === "offline", ...(at === "refused" ? { outbox: refused(mail) } : {}), tex: { working: false, waiting: at === "tex" }, saved });
  }, [at]);
  return (
    <View style={styles.page}>
      <MailApp ports={ports} onBack={() => {}} />
    </View>
  );
}

const refused = (mail: FakeMail) => {
  const { thread, chat } = FAKE_THREADS[0]!;
  return fakeOutbox(mail.api, mail.now, [{ id: "no", at: new Date(mail.now()).toISOString(), chat, thread, topic: "", text: "Larch with an oak edge. Order it.", problem: "They aren't in this conversation any more." }]);
};

/** 118 more lines before the ones it has. */
const longer = (thread: FakeThread): FakeThread => ({
  ...thread,
  messages: [
    ...Array.from({ length: 118 }, (_, i) => ({ ...thread.messages[0]!, message: `old-${i}`, at: new Date(2026, 4, 1 + Math.floor(i / 4), 9, i % 60).toISOString(), from: i % 2 ? thread.messages[0]!.from : thread.messages[1]!.from, to: thread.messages[0]!.to, text: `Line ${i + 1} of the slipway talk.` })),
    ...thread.messages,
  ],
});

function FakeTex() {
  return <TexChatView view={useFakeTexChat(false)} />;
}

const styles = StyleSheet.create({ page: { flex: 1 } });

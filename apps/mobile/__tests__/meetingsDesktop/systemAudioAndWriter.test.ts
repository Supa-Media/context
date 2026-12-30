/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

import {
  DESKTOP_MESSAGES,
  DESKTOP_WRITE_SENTENCES,
  CALL_AUDIO_PICKER_SENTENCE,
  MIC_ONLY_SENTENCE,
  MeetingGatewayError,
  MeetingsController,
  createDesktopGateway,
  desktopState,
  fakeGateway,
  fakeRecorder,
  installShell,
  meetingsWriterFor,
  memoryStore,
  resetDesktop,
  setTranscriptionConsent,
  resolveRecorder,
  teardownDesktop,
} from "./fixtures";

/**
 * System audio offered only where it exists, the whole-call switch with no
 * sheet to put it on, the meeting's own id going to the shell, and the shell
 * writing what it records. See `fixtures.ts` for the fake shell, fake browser
 * and the sabotage record that proves it.
 */

beforeEach(() => {
  resetDesktop();
});

afterEach(() => {
  teardownDesktop();
});

test("a local Mac starts without a machine grant or cloud consent", async () => {
  setTranscriptionConsent(null);
  const shell = fakeDesktopBridge({
    capabilities: { mic: true, localSpeech: true, connection: false },
  });
  installShell(shell);
  const recorder = await resolveRecorder("web");
  expect(recorder.capability.transcribesAt).toBe("device");
  await recorder.start({ sessionId: "mtg_desktop", systemAudio: false });
  expect(shell.lastStart?.localSpeech).toBe(true);
  await recorder.stop();
});

describe("system audio is offered only where it exists", () => {
  test("a shell without it reports it, and the capability says so", async () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    installShell(shell);
    const recorder = await resolveRecorder("web");
    expect(recorder.capability.systemAudio).toBe(false);
  });

  test("a shell with it asks for it, and only when the person did", async () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true, systemAudio: true } });
    installShell(shell);
    const recorder = await resolveRecorder("web");
    expect(recorder.capability.systemAudio).toBe(true);

    await recorder.start({ sessionId: "mtg_desktop", systemAudio: false });
    expect(shell.lastStart?.systemAudio).toBe(false);

    await recorder.stop();
    await recorder.start({ sessionId: "mtg_desktop_2", systemAudio: true });
    expect(shell.lastStart?.systemAudio).toBe(true);
  });

  /**
   * Asked for the whole call, given half of it — an unsigned build, or one
   * macOS has stopped trusting. The recording is fine and the *claim* would not
   * have been, so it is reported rather than rendered silently.
   */
  test("a shell that grants less than was asked says so", async () => {
    const shell = fakeDesktopBridge({
      capabilities: { mic: true, systemAudio: true },
      started: { systemAudio: false },
    });
    installShell(shell);
    const recorder = await resolveRecorder("web");
    const errors: string[] = [];
    recorder.onError((error) => errors.push(error.message));

    await recorder.start({ sessionId: "mtg_desktop", systemAudio: true });
    expect(errors).toContain(DESKTOP_MESSAGES.micOnly);
  });

  /**
   * A shell that can hear nothing is a typed session with a sentence about
   * *this machine* — not about "this browser", which would send somebody to the
   * wrong settings screen entirely.
   */
  test("a shell that can hear nothing is honest about it", async () => {
    const shell = fakeDesktopBridge();
    installShell(shell);
    const recorder = await resolveRecorder("web");

    expect(recorder.capability.audio).toBe(false);
    expect(recorder.capability.transcribesAt).toBe("nowhere");
    expect(recorder.capability.unavailableReason).toBe(DESKTOP_MESSAGES.noAudio);

    await recorder.start({ sessionId: "mtg_desktop", systemAudio: false });
    expect(shell.calls).not.toContain("startCapture");
    // The clock still runs and the notepad still works: a refused microphone
    // must not cost somebody their notes.
    expect(recorder.state).toBe("recording");
  });

  /*
    These two replace the probe rather than configuring the fake, so they build
    a bridge of their own: the reference fake is **frozen**, exactly as the
    preload's object is, and assigning over one of its methods does nothing at
    all. The first version of both tests did that and passed while asserting
    nothing.
  */
  const shellAnswering = (capabilities: () => Promise<unknown>) =>
    Object.freeze({ ...fakeDesktopBridge().bridge, capabilities }) as never;

  /** A shell answering rubbish is a shell that can do nothing. */
  test("a capability that is not `true` is not a capability", async () => {
    (globalThis as Record<string, unknown>).desktop = shellAnswering(async () => ({
      mic: "yes",
      systemAudio: 1,
    }));
    const recorder = await resolveRecorder("web");
    expect(recorder.capability.audio).toBe(false);
    expect(recorder.capability.systemAudio).toBe(false);
  });

  test("a shell that will not answer at all is not believed either", async () => {
    (globalThis as Record<string, unknown>).desktop = shellAnswering(async () => {
      throw new Error("no channel");
    });
    const recorder = await resolveRecorder("web");
    expect(recorder.capability.audio).toBe(false);
    /*
      ...and the sentence is still the shell's rather than the browser's. This
      page is inside a shell; telling somebody their browser cannot record would
      send them to the wrong settings screen entirely.
    */
    expect(recorder.capability.unavailableReason).toBe(DESKTOP_MESSAGES.noAudio);
  });
});

describe("the whole call is always taken, and there is no switch for it", () => {
  /**
   * There was a switch in the meetings pane, kept so somebody who never wanted
   * a browser's picker could turn it off. People turned it off and recorded one
   * side of their calls, so it is gone (Dev2, 2026-10-01): every build that can
   * take the machine's own audio takes it. Starting a meeting with it is
   * `meetingsFlow.test.ts`'s and the controller's; this is what is left to say
   * where a build cannot.
   */
  test("the sentence a mic-only build shows is still about the far side of a call", () => {
    expect(MIC_ONLY_SENTENCE).toMatch(/far side of a call/i);
  });

  test("the settings pane says it is always on, and never offers to turn it off", () => {
    expect(CALL_AUDIO_PICKER_SENTENCE).toMatch(/both sides of a call/i);
    expect(CALL_AUDIO_PICKER_SENTENCE).not.toMatch(/turn (this|it) off/i);
  });

  test("in a browser it names the picker's own choices, not a tab to find", () => {
    expect(CALL_AUDIO_PICKER_SENTENCE).toMatch(/Entire screen/);
    expect(CALL_AUDIO_PICKER_SENTENCE).toMatch(/system audio/i);
    expect(CALL_AUDIO_PICKER_SENTENCE).not.toMatch(/\btab\b/i);
  });
});

describe("the meeting's own id goes to the shell", () => {
  /**
   * The desktop shell queues writes in another process, keyed by session. A
   * capture started under any other name would be a second meeting in
   * somebody's bucket that nothing on this device ever reconciles.
   */
  test("the controller hands the recorder the id it minted", async () => {
    const recorder = fakeRecorder({ systemAudio: true });
    const controller = new MeetingsController();
    await controller.configure({
      workspaceId: "ws_1",
      store: memoryStore(),
      gateway: fakeGateway(),
      recorder,
      device: { platform: "web" },
    });

    const id = await controller.start({ title: "Standup", systemAudio: true });

    expect(recorder.startedWith?.sessionId).toBe(id);
    expect(recorder.startedWith?.systemAudio).toBe(true);
  });

  test("...and where nobody was asked, the build's own answer is used", async () => {
    const recorder = fakeRecorder();
    const controller = new MeetingsController();
    await controller.configure({
      workspaceId: "ws_1",
      store: memoryStore(),
      gateway: fakeGateway(),
      recorder,
      device: { platform: "web" },
    });

    await controller.start({ title: "Standup" });
    expect(recorder.startedWith?.systemAudio).toBe(false);
  });
});

describe("the shell records it, and the shell writes it", () => {
  /**
   * ONE MEETING IS ONE CREDENTIAL, AND ON A MAC IT IS THE MACHINE'S.
   *
   * Step 3 replaced the *recorder* and nothing else, so a meeting in the shell
   * took two: the shell's machine grant for the audio it captured and
   * transcribed, and the **page's** control-plane session for the note. What
   * that cost is what `convexGateway.ts` already lists — no enhancement pass, no
   * `.meetings/` session record, no `list_meetings` — plus one thing that was
   * only true here: the shell's window-less outbox was not on the path, so a
   * meeting was written by the page that happened to be open rather than by the
   * queue that survives it.
   *
   * `desktopGateway.ts` is that half. The page composes and the **shell**
   * writes, through the same outbox the tray-only recording uses, so a meeting
   * recorded with the window closed and one recorded from the console take the
   * same path with the same credential.
   *
   * The test the decision names is `the page does not write directly in desktop
   * mode`: it fails the moment `useMeetingsSetup` stops swapping the writer, or
   * a screen starts calling the control-plane one behind its back.
   */
  const segment = (id: string, text: string) => ({
    id,
    startMs: 0,
    endMs: 2_000,
    text,
    speaker: null,
    channel: "mic" as const,
    confidence: null,
  });

  /** A shell whose queue drains: every finalize comes back with a note path. */
  function writingShell(notePath = "5-meetings/2026-09-07-standup.md") {
    return fakeDesktopBridge({
      capabilities: { mic: true },
      write: (write) =>
        write.kind === "finalize"
          ? { sessionId: write.sessionId, queued: false, notePath, rejected: null }
          : { sessionId: write.sessionId, queued: true, notePath: null, rejected: null },
    });
  }

  test("A MEETING RECORDED FROM THE CONSOLE IS WRITTEN BY THE MACHINE'S OWN GRANT", async () => {
    const shell = writingShell();
    installShell(shell);

    const recorder = await resolveRecorder("web");
    const page = fakeGateway();
    const controller = new MeetingsController();
    await controller.configure({
      workspaceId: "ws_1",
      store: memoryStore(),
      // The one line `useMeetingsSetup` runs, with the browser's writer as the
      // fallback it would have used outside a shell.
      gateway: meetingsWriterFor(page),
      recorder,
      device: { platform: "web" },
    });

    const id = await controller.start({ title: "Standup" });
    shell.emitSegment(segment("seg-1", "we should ship it"));
    await controller.end();

    // The shell held the input, and this page never asked for one.
    expect(shell.lastStart?.sessionId).toBe(id);
    expect(shell.calls).toContain("stopCapture");
    expect(desktopState.getUserMediaCalls).toBe(0);
    expect(desktopState.recorderInstances).toBe(0);

    // THE PAGE DID NOT WRITE. Every write went to the machine's queue.
    expect(page.calls).toEqual([]);
    expect(page.notesWritten()).toBe(0);

    const kinds = shell.writes.map((write) => write.kind);
    expect(kinds).toContain("session");
    expect(kinds).toContain("segments");
    expect(kinds).toContain("finalize");
    expect(shell.writes.every((write) => write.sessionId === id)).toBe(true);
    // ...and the transcript the shell produced went back to the shell to be
    // filed, under the id the page minted, so one meeting is one note.
    const segments = shell.writes.find((write) => write.kind === "segments");
    expect((segments?.body.segments as { text: string }[])[0].text).toBe("we should ship it");
  });

  /**
   * THE EMPTY-NOTES RACE, AS CLOSE TO END-TO-END AS THIS SIDE OF THE IPC GOES.
   *
   * This is what `BeginInput.queueWrites: false` exists to prevent, seen from
   * the page: with two writers on one meeting, the shell's `end()` queues an
   * **empty** `notes` and a finalize and drains them, and the gateway writes the
   * note before the person's typed Markdown has left this process. The note
   * somebody opens afterwards has the transcript and none of their notes in it.
   *
   * The shell half is checked in `apps/desktop`'s controller suite — a
   * console-started meeting queues nothing there. This is the other half: one
   * meeting, one session id, and the writes that reach the machine carry the
   * transcript *and* the typed notes, with exactly one finalize behind them.
   */
  test("ONE MEETING, ONE SESSION, AND BOTH THE TRANSCRIPT AND THE TYPED NOTES REACH IT", async () => {
    const shell = writingShell();
    installShell(shell);

    const controller = new MeetingsController();
    await controller.configure({
      workspaceId: "ws_1",
      store: memoryStore(),
      gateway: meetingsWriterFor(fakeGateway()),
      recorder: await resolveRecorder("web"),
      device: { platform: "web" },
    });

    const id = await controller.start({ title: "Standup" });
    shell.emitSegment(segment("seg-1", "we should ship it"));
    controller.setNotes(id, "- ship it\n- tell everyone");
    await controller.end();

    const sessions = new Set(shell.writes.map((write) => write.sessionId));
    expect([...sessions]).toEqual([id]);

    const segments = shell.writes.filter((write) => write.kind === "segments");
    const notes = shell.writes.filter((write) => write.kind === "notes");
    const finalizes = shell.writes.filter((write) => write.kind === "finalize");

    expect(
      segments.flatMap((write) => (write.body.segments as { text: string }[]) ?? []).map((one) => one.text),
    ).toContain("we should ship it");
    expect(notes.map((write) => write.body.markdown)).toContain("- ship it\n- tell everyone");
    // Not an empty one before them, which is the race written as an assertion.
    expect(notes.every((write) => write.body.markdown !== "")).toBe(true);
    expect(finalizes).toHaveLength(1);
  });

  test("...and the note path the gateway chose is what the record ends up holding", async () => {
    const shell = writingShell("5-meetings/2026-09-07-standup.md");
    installShell(shell);

    const controller = new MeetingsController();
    await controller.configure({
      workspaceId: "ws_1",
      store: memoryStore(),
      gateway: meetingsWriterFor(fakeGateway()),
      recorder: await resolveRecorder("web"),
      device: { platform: "web" },
    });
    const id = await controller.start({ title: "Standup" });
    controller.setNotes(id, "- daily standup notes");
    await controller.end();

    const record = controller.getSnapshot().records.find((one) => one.session.id === id);
    expect(record?.session.notePath).toBe("5-meetings/2026-09-07-standup.md");
  });

  /**
   * The parity the decision asks for, stated as one assertion rather than as
   * prose: the writes a console-recorded meeting produces are the meetings
   * protocol's four, addressed the same way the tray's own recording addresses
   * them — same routes, same credential, same queue.
   */
  test("a meeting from the console reaches the queue as the protocol's own four writes", async () => {
    const shell = writingShell();
    installShell(shell);

    const gateway = createDesktopGateway(shell.bridge.meetings!);
    const session = {
      id: "mtg_abcdefghjkmnpqrstvwx",
      state: "finalizing",
      transcript: [segment("seg-1", "hello")],
      startedAt: "2026-09-07T10:00:00.000Z",
      endedAt: "2026-09-07T10:01:00.000Z",
      recordedMs: 55_000,
    } as never;

    await gateway.putSession(null, session);
    await gateway.putSegments(null, "mtg_abcdefghjkmnpqrstvwx", [segment("seg-1", "hello")]);
    await gateway.putNotes(null, "mtg_abcdefghjkmnpqrstvwx", "my notes");
    await gateway.finalize(null, session);

    expect(shell.writes.map((write) => write.kind)).toEqual([
      "session",
      "segments",
      "notes",
      "finalize",
    ]);
    // The bodies are `createHttpGateway`'s, because this is the same request
    // made with the same credential — the shell is transport, not a protocol.
    expect(shell.writes[1].body).toEqual({ segments: [segment("seg-1", "hello")] });
    expect(shell.writes[2].body).toEqual({ markdown: "my notes" });
    // When it ended and how long it recorded are this device's to say: the
    // queue may send this hours later. Never as `endedAt`, which shells up to
    // 0.2.14 read as their own meeting and give up on.
    expect(shell.writes[3].body).toEqual({
      events: [{ type: "end", at: "2026-09-07T10:01:00.000Z" }],
      recordedMs: 55_000,
    });
    expect(shell.writes.every((write) => write.context === null)).toBe(true);
  });

  test("a queued personal recording keeps its workspace and overrides the old folder", async () => {
    const shell = writingShell();
    const gateway = createDesktopGateway(shell.bridge.meetings!);
    await gateway.putNotes({ kind: "personalInbox" as const, contextSlug: "acme", folder: "5-meetings" }, "mtg_1", "notes");
    expect(shell.writes[0].context).toBe("acme");

    await gateway.finalize(
      { kind: "personalInbox" as const, contextSlug: "acme", folder: "5-meetings" },
      { id: "mtg_1", transcript: [] } as never,
    );
    expect(shell.writes[1].body).toEqual({ folder: "meetings" });
  });

  /**
   * A slug the gateway's own selector would not read falls off the front of the
   * path and the request is served by whatever context the credential defaults
   * to — a meeting written into the wrong tenant, in silence. Refusing to send
   * is the only answer that is not that.
   */
  test("A DESTINATION THE GATEWAY WOULD IGNORE IS REFUSED RATHER THAN SENT", async () => {
    const shell = writingShell();
    const gateway = createDesktopGateway(shell.bridge.meetings!);
    await expect(
      gateway.putNotes({ kind: "personalInbox" as const, contextSlug: "Acme Corp", folder: "5-meetings" }, "mtg_1", "notes"),
    ).rejects.toBeInstanceOf(MeetingGatewayError);
    expect(shell.writes).toEqual([]);
  });

  /**
   * The rule `docs/decisions/app-and-console.md` states: the UI must never claim
   * a write it has not seen acknowledged. A queued finalize is the shell holding
   * a meeting, not a note in a bucket, so it is a transient refusal — the record
   * keeps asking, and re-finalizing is answered with the note that already
   * exists once it lands.
   */
  test("a finalize the shell has only queued is not an acknowledgement", async () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    const gateway = createDesktopGateway(shell.bridge.meetings!);
    await expect(
      gateway.finalize(null, { id: "mtg_1", transcript: [] } as never),
    ).rejects.toMatchObject({ message: DESKTOP_WRITE_SENTENCES.queued });
  });

  test("...and a finalize that landed carries the path the gateway chose", async () => {
    const shell = writingShell("5-meetings/x.md");
    const gateway = createDesktopGateway(shell.bridge.meetings!);
    const ack = await gateway.finalize(null, { id: "mtg_1", transcript: [] } as never);
    expect(ack.notePath).toBe("5-meetings/x.md");
    expect(ack.state).toBe("complete");
    // Nothing was written conditionally, and this ack does not claim it was.
    expect(ack.conflictSafe).toBe(false);
  });

  /*
    HELD TOO LONG, AND THE WINDOW SAVES IT.

    The owner's two meetings of 2026-10-27 sat "queued on this machine" for
    hours: the shell kept answering queued, the page kept asking, and nothing
    else would ever have saved them. Past `SHELL_HOLD_LIMIT_MS` the window files
    the meeting through the page's own writer.

    Sabotage, run: drop the `heldPastLimit` branch in `desktopGateway.finalize`
    and the first, third and fourth checks fail (the meeting stays held); drop
    the `fallback` from `meetingsWriterFor` and the fourth fails.
  */
  const ENDED = "2026-10-27T23:14:00.000Z";
  const held = { id: "mtg_1", state: "finalizing", transcript: [segment("seg-1", "hello")], endedAt: ENDED } as never;
  const minutesAfterEnd = (minutes: number) => () => Date.parse(ENDED) + minutes * 60_000;

  test("a finalize the shell has held past the limit is filed by the window instead", async () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    const page = fakeGateway();
    const gateway = createDesktopGateway(shell.bridge.meetings!, { fallback: page, now: minutesAfterEnd(11) });
    const ack = await gateway.finalize(null, held);
    expect(ack.state).toBe("complete");
    expect(typeof ack.notePath).toBe("string");
    expect(page.notesWritten()).toBe(1);
    // The shell was asked first: if its queue gets through, it is the one that files it.
    expect(shell.writes.map((write) => write.kind)).toEqual(["finalize"]);
  });

  /*
    AUDIO THE SHELL KEPT WHILE OFFLINE. Sabotage, run: drop the `audioWaiting`
    branch in `desktopGateway.finalize` and the first fails (the window files a
    note without those words); drop `heldPieces` from `stopAndFold`'s empty check
    and the second fails.
  */
  test("...but never while the shell is still writing down audio it kept", async () => {
    const shell = fakeDesktopBridge({
      capabilities: { mic: true },
      write: (write) => ({ sessionId: write.sessionId, queued: true, notePath: null, rejected: null, audioWaiting: 2 }),
    });
    const page = fakeGateway();
    const gateway = createDesktopGateway(shell.bridge.meetings!, { fallback: page, now: minutesAfterEnd(300) });
    await expect(gateway.finalize(null, held)).rejects.toMatchObject({
      name: "MeetingHeldByDevice",
      message: DESKTOP_WRITE_SENTENCES.audioWaiting,
    });
    expect(page.notesWritten()).toBe(0);
  });

  test.each([
    [3, "finalizing"],
    [0, "empty"],
  ])("a meeting with no words on screen and %i pieces of kept audio ends as %s", async (audioWaiting, state) => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true }, summary: { audioWaiting } });
    installShell(shell);
    const controller = new MeetingsController();
    await controller.configure({
      workspaceId: "ws_1",
      store: memoryStore(),
      gateway: meetingsWriterFor(fakeGateway()),
      recorder: await resolveRecorder("web"),
      device: { platform: "web" },
    });
    await controller.start({ title: "Recorded on a train" });
    await controller.end();
    expect(controller.getSnapshot().records[0].session.state).toBe(state);
    expect(shell.writes.some((write) => write.kind === "finalize")).toBe(state === "finalizing");
  });

  test("...but not before the limit: a meeting that ended minutes ago is still the shell's", async () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    const page = fakeGateway();
    const gateway = createDesktopGateway(shell.bridge.meetings!, { fallback: page, now: minutesAfterEnd(2) });
    await expect(gateway.finalize(null, held)).rejects.toMatchObject({ message: DESKTOP_WRITE_SENTENCES.queued });
    expect(page.notesWritten()).toBe(0);
  });

  test("...and a window that cannot file it either says why, and keeps it held", async () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    const page = {
      ...fakeGateway(),
      finalize: async () => {
        throw new MeetingGatewayError("meeting_unavailable", "the bucket did not answer");
      },
    };
    const gateway = createDesktopGateway(shell.bridge.meetings!, { fallback: page, now: minutesAfterEnd(30) });
    const refused = gateway.finalize(null, held);
    await expect(refused).rejects.toMatchObject({ name: "MeetingHeldByDevice" });
    await expect(refused).rejects.toMatchObject({
      message: `${DESKTOP_WRITE_SENTENCES.queued} ${DESKTOP_WRITE_SENTENCES.windowFailed} the bucket did not answer`,
    });
  });

  /*
    A SHELL THAT THROWS ON THE FINALIZE, PAST THE LIMIT, IS RESCUED THE SAME WAY.

    The owner's meetings of 2026-10-28 got `ENOENT ... outbox.json.tmp ->
    outbox.json` back from the shell on every try, so "held" never happened and
    the branch above never ran. Sabotage, run: drop the catch in
    `desktopGateway.finalize` and the first of these fails.
  */
  const throwingShell = () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    return {
      ...shell.bridge.meetings!,
      write: async () => {
        throw new Error("ENOENT: no such file or directory, rename 'outbox.json.tmp' -> 'outbox.json'");
      },
    };
  };

  test("a finalize the shell throws on, past the limit, is filed by the window", async () => {
    const page = fakeGateway();
    const gateway = createDesktopGateway(throwingShell(), { fallback: page, now: minutesAfterEnd(11) });
    const ack = await gateway.finalize(null, held);
    expect(ack.state).toBe("complete");
    expect(page.notesWritten()).toBe(1);
  });

  test("...but before the limit the throw stands, and is asked again", async () => {
    const page = fakeGateway();
    const gateway = createDesktopGateway(throwingShell(), { fallback: page, now: minutesAfterEnd(2) });
    await expect(gateway.finalize(null, held)).rejects.toMatchObject({ code: "meeting_unavailable" });
    expect(page.notesWritten()).toBe(0);
  });

  test("...and a refusal from the shell is never rescued, however late", async () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    const refusing = {
      ...shell.bridge.meetings!,
      write: async () => ({ notePath: null, rejected: { code: "meeting_forbidden", message: "no" } }),
    };
    const page = fakeGateway();
    const gateway = createDesktopGateway(refusing as never, { fallback: page, now: minutesAfterEnd(60) });
    await expect(gateway.finalize(null, held)).rejects.toMatchObject({ code: "meeting_forbidden" });
    expect(page.notesWritten()).toBe(0);
  });

  test("A MEETING THE MACHINE NEVER SENDS IS SAVED: the page's writer is the shell's fallback", async () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    installShell(shell);
    const recorder = await resolveRecorder("web");
    const page = fakeGateway();
    const controller = new MeetingsController();
    await controller.configure({
      workspaceId: "ws_1",
      store: memoryStore(),
      gateway: meetingsWriterFor(page),
      recorder,
      device: { platform: "web" },
    });

    const id = await controller.start({ title: "V2L Sync" });
    shell.emitSegment(segment(`${id}-mic-0-s000`, "the weekly numbers"));
    await controller.end();
    const stranded = controller.getSnapshot().records.find((one) => one.session.id === id);
    expect(stranded?.session.notePath).toBeNull();
    expect(stranded?.handedOver).toBe(true);

    const later = Date.now() + 11 * 60_000;
    const clock = jest.spyOn(Date, "now").mockImplementation(() => later);
    try {
      await controller.sync();
    } finally {
      clock.mockRestore();
    }
    const saved = controller.getSnapshot().records.find((one) => one.session.id === id);
    expect(saved?.session.notePath).not.toBeNull();
    expect(page.notesWritten()).toBe(1);
  });

  test("a meeting the shell's queue parked is parked here too, with the shell's sentence", async () => {
    const shell = fakeDesktopBridge({
      capabilities: { mic: true },
      write: (write) => ({
        sessionId: write.sessionId,
        queued: false,
        notePath: null,
        rejected: { code: "meeting_forbidden", message: "your context would not take it" },
      }),
    });
    const gateway = createDesktopGateway(shell.bridge.meetings!);
    await expect(gateway.putSession(null, { id: "mtg_1", transcript: [] } as never)).rejects.toMatchObject({
      code: "meeting_forbidden",
      message: "your context would not take it",
    });
  });

  test("...and a code this build does not know parks rather than retrying forever", async () => {
    const shell = fakeDesktopBridge({
      capabilities: { mic: true },
      write: (write) => ({
        sessionId: write.sessionId,
        queued: false,
        notePath: null,
        rejected: { code: "meeting_teapot", message: "no" },
      }),
    });
    const gateway = createDesktopGateway(shell.bridge.meetings!);
    await expect(gateway.putSession(null, { id: "mtg_1", transcript: [] } as never)).rejects.toMatchObject({
      code: "meeting_invalid",
    });
  });

  /* --- which writer, and when it is not this one ------------------------- */

  test("a browser keeps the writer it had", () => {
    const page = fakeGateway();
    expect(meetingsWriterFor(page, null)).toBe(page);
  });

  test("A SHELL OLDER THAN THIS BUNDLE KEEPS IT TOO — version 1 has no `meetings`", () => {
    const page = fakeGateway();
    const old = fakeDesktopBridge({ noMeetings: true, capabilities: { mic: true } });
    expect(old.bridge.version).toBe(1);
    expect(meetingsWriterFor(page, old.bridge)).toBe(page);
  });

  test("...and a shell that offers one does not", () => {
    const page = fakeGateway();
    const shell = writingShell();
    expect(meetingsWriterFor(page, shell.bridge)).not.toBe(page);
  });
});


/**
 * Audio recorded with no connection: kept, sent later, and deleted only when
 * its words are written down.
 *
 * ## Sabotage record
 *
 * Each run as a temporary local edit and reverted:
 *
 *   the piece removed before its words are in the outbox                       2
 *   an uncoded 403 read as the account saying no                               2
 *   the account believed on its first refusal                                  2
 *   the meeting id not checked before it names a folder                        1
 *   the audio written without a keychain                                       1
 *   a finalize sent while audio waits                                          1
 */

import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ERRORS } from "@context/meetings/protocol";
import { CAPTURE_NOTICES, TranscribeRefused, gatewayTranscriber } from "../src/core/capture/gatewayTranscriber.ts";
import { ACCOUNT_GRACE_MS, HeldAudio } from "../src/core/capture/heldAudio.ts";
import { emptyOutbox, nextDrain, queueWrite } from "../src/core/sync/outbox.ts";
import { fileAudioStore } from "../src/main/audioStore.ts";
import { transcribeChunk } from "../src/main/transcribe.ts";
import { fakeFetch } from "./fakes.mjs";

const SESSION = "mtg_abcdefghjkmnpqrstvwx";
const OTHER = "mtg_bcdefghjkmnpqrstvwxy";
const WORDS = "the part said on the train";

const keychain = (available = true) => ({
  isEncryptionAvailable: () => available,
  encryptString: (text) => Buffer.from(`sealed:${Buffer.from(text).toString("base64")}`),
  decryptString: (buffer) => Buffer.from(buffer.toString().slice(7), "base64").toString(),
});

const answer = (text = WORDS) => ({
  segments: [{ id: "theirs", startMs: 0, endMs: 900, text, speaker: null, channel: "mixed", confidence: null }],
  refusedSegments: 0,
});

const frame = (atMs) => ({ channel: "mic", atMs, durationMs: 20_000, mimeType: "audio/webm", data: new Uint8Array([1, 2, 3]) });
const piece = (index, sessionId = SESSION) => ({ sessionId, channel: "mic", index, atMs: index * 20_000, durationMs: 20_000 });
const body = { audioBase64: "AQID", mimeType: "audio/webm" };

/** A machine: a real folder, a gateway that answers from `send`, and a list of what happened. */
async function machine(send, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "context-held-"));
  const state = { now: 0, sent: [], delivered: [], settled: [], queued: false, waitingAtDelivery: null, context: null };
  const store = fileAudioStore(directory, options.keychain ?? keychain());
  const held = new HeldAudio({
    store,
    send: async (request) => {
      state.sent.push(request);
      return send(request);
    },
    deliver: async (one, segments) => {
      if (options.failDelivery) throw new Error("the disk is full");
      await Promise.resolve();
      state.waitingAtDelivery = store.waiting().length;
      state.delivered.push({ one, segments });
    },
    sessionQueued: () => state.queued,
    contextOf: () => state.context,
    onSettled: (id) => state.settled.push(id),
    now: () => state.now,
  });
  return { directory, store, held, state, done: () => rm(directory, { recursive: true, force: true }) };
}

const offline = () => {
  throw new Error("the network is unreachable");
};
const account = () => {
  throw new TranscribeRefused("off", true, false, "account");
};

export async function runHeldAudioChecks(check) {
  // -- recorded offline, sent when the connection is back ---------------------
  {
    let online = false;
    const notices = [];
    const shown = [];
    const m = await machine(() => (online ? answer() : offline()));
    const stream = await gatewayTranscriber({
      send: () => (online ? Promise.resolve(answer()) : Promise.reject(new Error("the network is unreachable"))),
      held: m.held,
    }).start({ sessionId: SESSION, onSegment: (one) => shown.push(one), onNotice: (one) => notices.push(one.message) });
    for (let i = 0; i < 12; i += 1) stream.push(frame(i * 20_000));
    await stream.finish();
    check("EVERY PIECE RECORDED OFFLINE IS KEPT, past the in-flight limit too", m.held.waitingFor(SESSION) === 12);
    check("the person is told it is kept, not that it is lost", notices.includes(CAPTURE_NOTICES.kept) && !notices.includes(CAPTURE_NOTICES.dropped));

    await m.held.sendWaiting();
    check("still offline, nothing is deleted and one failure ends the pass", m.held.waitingFor(SESSION) === 12 && m.state.sent.length === 1);

    online = true;
    await m.held.sendWaiting();
    check("back online, all of it becomes words", m.state.delivered.length === 12 && m.state.delivered[0].segments[0].text === WORDS);
    check("in the order it was said", m.state.delivered.every((one, i) => one.one.atMs === i * 20_000));
    check("under ids this machine made, for this meeting", m.state.delivered.every(({ segments }) => segments[0].id.startsWith(SESSION) && segments[0].channel === "mic"));
    check("THE AUDIO IS STILL HERE WHILE ITS WORDS ARE BEING STORED", m.state.waitingAtDelivery === 1);
    check("and gone once they are", m.held.waitingFor(SESSION) === 0 && (await readdir(join(m.directory, "meeting-audio"))).length === 0);
    check("the meeting is told its audio is done", m.state.settled.at(-1) === SESSION);
    check("words the page never saw still say the meeting is not empty", shown.length === 0 && m.held.unseenBy(SESSION) === 12);
    await m.done();
  }

  // -- what never deletes ------------------------------------------------------
  {
    const m = await machine(() => answer(), { failDelivery: true });
    m.store.keep(piece(0), { ...body, context: null });
    await m.held.sendWaiting();
    check("words that could not be stored leave the audio where it is", m.held.waitingFor(SESSION) === 1);
    await m.done();
  }
  const connection = (token = "fake-token") => ({ token: async () => token, baseUrl: () => "https://gateway.example.test" });
  for (const [name, call] of [
    ["a sign-in page's 403", (r) => transcribeChunk(connection(), r, fakeFetch([{ status: 403, body: {} }]))],
    ["a proxy's 501", (r) => transcribeChunk(connection(), r, fakeFetch([{ status: 501, body: {} }]))],
    ["a gateway that fell over", (r) => transcribeChunk(connection(), r, fakeFetch([{ status: 503, body: {} }]))],
    ["a missing sign-in", (r) => transcribeChunk(connection(null), r, fakeFetch([]))],
  ]) {
    const m = await machine(call);
    m.store.keep(piece(0), { ...body, context: null });
    for (const at of [0, ACCOUNT_GRACE_MS * 10]) {
      m.state.now = at;
      await m.held.sendWaiting();
    }
    check(`${name} never deletes a recording`, m.held.waitingFor(SESSION) === 1 && m.state.sent.length === 2);
    await m.done();
  }

  // -- transcription switched off ----------------------------------------------
  {
    const refuse = (r) => transcribeChunk(connection(), r, fakeFetch([{ status: 403, body: { error: ERRORS.forbidden } }]));
    const m = await machine(refuse);
    m.store.keep(piece(0), { ...body, context: null });
    m.store.keep(piece(1), { ...body, context: null });
    m.store.keep(piece(0, OTHER), { ...body, context: null });
    await m.held.sendWaiting();
    check("ONE REFUSAL FROM THE GATEWAY DELETES NOTHING", m.held.waitingFor(SESSION) === 2);
    check("and the rest of that meeting is not sent in the same pass", m.state.sent.filter((r) => r.sessionId === SESSION).length === 1);
    m.state.now = ACCOUNT_GRACE_MS;
    await m.held.sendWaiting();
    check("ten minutes of nothing else, and it is gone", m.held.waitingFor(SESSION) === 0 && m.state.settled.includes(SESSION));
    await m.done();
  }
  {
    let refuses = true;
    const m = await machine(() => (refuses ? account() : answer()));
    m.store.keep(piece(0), { ...body, context: null });
    m.store.keep(piece(1), { ...body, context: null });
    await m.held.sendWaiting();
    m.held.refuse(piece(1), new TranscribeRefused("off", true, false, "account"));
    refuses = false;
    await m.held.settle(piece(0), [], null);
    m.state.now = ACCOUNT_GRACE_MS;
    m.held.refuse(piece(1), new TranscribeRefused("off", true, false, "account"));
    check("one success starts the ten minutes again", m.held.waitingFor(SESSION) === 1);
    await m.done();
  }

  // -- one bad piece, and a meeting the gateway does not know yet --------------
  {
    const m = await machine((r) => {
      if (r.offsetMs === 0) throw new TranscribeRefused("not audio", false, false, "piece");
      return answer();
    });
    m.store.keep(piece(0), { ...body, context: null });
    m.store.keep(piece(1), { ...body, context: null });
    await m.held.sendWaiting();
    const left = await readdir(join(m.directory, "meeting-audio", SESSION));
    check("a piece refused for itself is set aside, not deleted, and the next one goes", left.length === 1 && left[0].endsWith(".aside") && m.state.delivered.length === 1);
    check("and it does not hold the note", m.held.waitingFor(SESSION) === 0);
    await m.done();
  }
  {
    const m = await machine(() => answer());
    m.state.queued = true;
    m.store.keep(piece(0), { ...body, context: null });
    await m.held.sendWaiting();
    check("nothing is sent before the gateway has the meeting", m.state.sent.length === 0 && m.held.waitingFor(SESSION) === 1);
    await m.done();
  }

  // -- the right workspace -----------------------------------------------------
  {
    const impl = fakeFetch([{ status: 200, body: { segments: [] } }]);
    const m = await machine((r) => transcribeChunk(connection(), r, impl));
    m.state.context = "acme";
    m.held.keep(piece(0), body);
    m.held.release(piece(0));
    m.state.context = null; // The app was restarted, so only the file knows.
    await m.held.sendWaiting();
    check("audio goes to the workspace its meeting is in, after a restart too", impl.calls[0]?.url.startsWith("https://gateway.example.test/@acme/"));
    await m.done();
  }

  // -- the note waits ----------------------------------------------------------
  {
    let outbox = queueWrite(emptyOutbox(), { sessionId: SESSION, kind: "finalize", body: {}, now: 0 });
    outbox = queueWrite(outbox, { sessionId: OTHER, kind: "finalize", body: {}, now: 1 });
    check("A FINALIZE WAITS FOR ITS OWN MEETING'S AUDIO, and no other's", nextDrain(outbox, 2, (id) => id === SESSION)?.sessionId === OTHER);
    outbox = queueWrite(outbox, { sessionId: SESSION, kind: "segments", body: { segments: [] }, now: 2 });
    check("words sent late go before the finalize", nextDrain(outbox, 3)?.kind !== undefined && nextDrain({ ...outbox, entries: outbox.entries.filter((e) => e.sessionId === SESSION) }, 3)?.kind === "segments");
  }

  // -- the files ---------------------------------------------------------------
  {
    const m = await machine(() => answer());
    m.store.keep(piece(0), { ...body, context: "acme" });
    const folder = join(m.directory, "meeting-audio", SESSION);
    const file = join(folder, (await readdir(folder))[0]);
    check("the audio is not on disk in the clear", !(await readFile(file, "utf8")).includes(body.audioBase64));
    check("and only this user can read it", ((await stat(file)).mode & 0o777) === 0o600 && ((await stat(folder)).mode & 0o777) === 0o700);
    check("AN ID THAT IS A PATH WRITES NOTHING", !m.store.keep(piece(0, "../../escape"), { ...body, context: null }));

    await writeFile(join(folder, "mic_000009_0_1.audio.tmp"), "half");
    const again = fileAudioStore(m.directory, keychain());
    check("a relaunch finds the piece and clears a half-written one", again.waiting().length === 1 && (await readdir(folder)).length === 1);
    check("and reads it back", again.read(piece(0))?.audioBase64 === body.audioBase64 && again.read(piece(0))?.context === "acme");
    m.held.forgetAll();
    check("disconnecting this machine deletes it all", (await readdir(m.directory)).length === 0);
    await m.done();
  }
  {
    const m = await machine(() => answer(), { keychain: keychain(false) });
    check("with no keychain nothing is written", !m.held.keep(piece(0), body) && (await readdir(m.directory)).length === 0);
    await m.done();
  }
}

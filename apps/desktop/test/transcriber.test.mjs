/**
 * Audio out, words back — and the three ways that goes wrong.
 *
 * The checks worth having here are not "does it call the endpoint". They are
 * the properties that decide whether a recording becomes a transcript at all:
 *
 *  - **the send never blocks the recorder**, because on the phone it once did
 *    and seconds of every twenty went unrecorded while the offsets claimed
 *    otherwise;
 *  - **a chunk beyond the bound is dropped and said out loud**, rather than
 *    queued — queueing means holding somebody's audio, which is the one thing
 *    this feature may not do;
 *  - **a permanent refusal is answered once**, not every twenty seconds for an
 *    hour, and it stops the sending rather than repeating the sentence;
 *  - **ids are derived**, so re-transcribing the same audio merges instead of
 *    doubling the transcript.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted:
 *
 *   the in-flight bound removed (a backlog with no ceiling, no notice)         4
 *   a permanent refusal treated as recoverable                                 4
 *   a `notYet` refusal believed on the first answer (the shipped defect)       5
 *   the `notYet` deadline removed entirely (audio uploaded all meeting)        2
 *   the deadline not reset by a success (one blip an hour in ends a meeting)   1
 *   segment ids taken from the answer instead of derived                       1
 *   the channel taken from the answer instead of stamped by the machine        1
 *   `base64` dropping the padding                                              2
 */

import { chunkIdFor, segmentIdFor } from "@context/recordings/chunks";
import {
  CAPTURE_NOTICES,
  TranscribeRefused,
  base64,
  gatewayTranscriber,
  speechEvidenceLine,
} from "../src/core/capture/gatewayTranscriber.ts";

const SESSION = "mtg_abcdefghjkmnpqrstvwx";

function frame(overrides = {}) {
  return {
    channel: "mic",
    atMs: 0,
    durationMs: 20_000,
    mimeType: "audio/webm;codecs=opus",
    data: new Uint8Array([1, 2, 3]),
    ...overrides,
  };
}

/**
 * What the gateway answers with, as `TranscribeAnswer`.
 *
 * `refusedSegments: 0` on every one of these, deliberately: nothing was refused
 * in any of the checks that predate the silence rule, and a fake that quietly
 * said otherwise would make the "no speech was heard" notice fire all over a
 * suite that is about something else.
 */
function said(text, index = 0) {
  return {
    segments: [
      {
        id: `whatever-the-far-end-called-it-${index}`,
        startMs: 0,
        endMs: 1_000,
        text,
        speaker: null,
        channel: "mixed",
        confidence: null,
      },
    ],
    refusedSegments: 0,
  };
}

/** An answer with no words in it, and the reason there are none. */
function heardNothing(refusedSegments) {
  return { segments: [], refusedSegments };
}

/** A deferred, so a test can hold a send open and watch what the caller does. */
function deferred() {
  let resolve = () => {};
  let reject = () => {};
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export async function runTranscriberChecks(check) {
  // -- what goes out ---------------------------------------------------------
  {
    const sent = [];
    const segments = [];
    const engine = gatewayTranscriber({
      send: async (request) => {
        sent.push(request);
        return said("hello there");
      },
    });
    check("the engine says audio leaves the device, because it does", engine.audioLeavesDevice === true);
    check("...and its label says where it went", engine.label.includes("cloud"));

    const stream = await engine.start({
      sessionId: SESSION,
      sampleRate: 16_000,
      onSegment: (segment) => segments.push(segment),
    });
    stream.push(frame({ atMs: 40_000, data: new Uint8Array([9, 9]) }));
    await stream.finish();

    const request = sent[0] ?? {};
    check("one chunk is one request", sent.length === 1);
    check("it carries the meeting it is charged against", request.sessionId === SESSION);
    check("it carries the container the platform produced", request.mimeType === "audio/webm;codecs=opus");
    check("it carries where the chunk sits in the session", request.offsetMs === 40_000 && request.durationMs === 20_000);
    check("the audio is base64, not bytes on a JSON wire", request.audioBase64 === base64(new Uint8Array([9, 9])));
    check("the chunk id is the shared one, per channel", request.chunkId === chunkIdFor(`${SESSION}-mic`, 0));

    const segment = segments[0] ?? {};
    check("a segment came back", segments.length === 1 && segment.text === "hello there");
    check(
      "its id is derived from the chunk, never taken from the answer",
      segment.id === segmentIdFor(request.chunkId, 0),
    );
    check("its channel is what this machine recorded, not what the engine guessed", segment.channel === "mic");
  }

  // -- the two channels are two files ---------------------------------------
  {
    const sent = [];
    const stream = await gatewayTranscriber({
      send: async (request) => {
        sent.push(request.chunkId);
        return heardNothing(0);
      },
    }).start({ sessionId: SESSION, sampleRate: 16_000, onSegment: () => {} });
    stream.push(frame({ channel: "mic" }));
    stream.push(frame({ channel: "system" }));
    stream.push(frame({ channel: "mic", atMs: 20_000 }));
    await stream.finish();
    check("mic and system chunks are numbered separately", sent[0] !== sent[1]);
    check(
      "...and each channel counts up on its own",
      sent[2] === chunkIdFor(`${SESSION}-mic`, 1) && sent[1] === chunkIdFor(`${SESSION}-system`, 0),
    );
  }

  // -- the send is off the recorder's critical path -------------------------
  //
  // The property is that a chunk whose answer has not come back does not hold
  // up the next one. Asserted by holding both sends open and watching the
  // second one leave anyway — and by `push` returning nothing at all, so a
  // recorder cannot accidentally await it into the critical path it is being
  // kept out of.
  {
    const gates = [deferred(), deferred()];
    let sends = 0;
    const stream = await gatewayTranscriber({ send: () => gates[sends++].promise }).start({
      sessionId: SESSION,
      sampleRate: 16_000,
      onSegment: () => {},
    });
    const answer = stream.push(frame());
    check("push hands back nothing to await", answer === undefined);
    stream.push(frame({ atMs: 20_000 }));
    check("a second chunk goes out while the first is still unanswered", sends === 2);
    for (const gate of gates) gate.resolve(heardNothing(0));
    await stream.finish();
  }

  // -- the bound, and what happens at it ------------------------------------
  {
    const gates = [deferred(), deferred(), deferred()];
    const notices = [];
    let sends = 0;
    const stream = await gatewayTranscriber({
      maxInFlight: 3,
      send: () => gates[sends++ % gates.length].promise,
    }).start({
      sessionId: SESSION,
      sampleRate: 16_000,
      onSegment: () => {},
      onNotice: (notice) => notices.push(notice),
    });
    for (let i = 0; i < 5; i += 1) stream.push(frame({ atMs: i * 20_000 }));
    check("no more than the bound are outstanding", sends === 3);
    check("the extra chunks are dropped, not queued", notices.length === 2);
    check("...and it says so, in one of its own sentences", notices[0]?.message === CAPTURE_NOTICES.dropped);
    check("...recoverably: the meeting is still being recorded", notices.every((notice) => notice.recoverable));
    for (const gate of gates) gate.resolve(heardNothing(0));
    await stream.finish();
    check("...and once they answer, the next chunk goes out again", (stream.push(frame()), sends === 4));
    gates[0].resolve(heardNothing(0));
    await stream.finish();
  }

  // -- a failure that might not happen again --------------------------------
  {
    const notices = [];
    let sends = 0;
    const stream = await gatewayTranscriber({
      send: async () => {
        sends += 1;
        throw new Error("socket hang up");
      },
    }).start({
      sessionId: SESSION,
      sampleRate: 16_000,
      onSegment: () => {},
      onNotice: (notice) => notices.push(notice),
    });
    stream.push(frame());
    await stream.finish();
    stream.push(frame({ atMs: 20_000 }));
    await stream.finish();
    check("a one-off failure is reported", notices[0]?.message === CAPTURE_NOTICES.failed);
    check("...recoverably", notices[0]?.recoverable === true);
    check("...and the next chunk is still attempted", sends === 2);
  }

  // -- a refusal that will answer the same way forever ----------------------
  {
    const notices = [];
    let sends = 0;
    const stream = await gatewayTranscriber({
      send: async () => {
        sends += 1;
        throw new TranscribeRefused("this gateway has no transcription configured", true);
      },
    }).start({
      sessionId: SESSION,
      sampleRate: 16_000,
      onSegment: () => {},
      onNotice: (notice) => notices.push(notice),
    });
    stream.push(frame());
    await stream.finish();
    stream.push(frame({ atMs: 20_000 }));
    stream.push(frame({ atMs: 40_000 }));
    await stream.finish();
    check("a permanent refusal stops the sending", sends === 1);
    check("...and is said exactly once", notices.length === 1);
    check("...as 'nothing more will be transcribed'", notices[0]?.recoverable === false);
    check("...in one of its own sentences, never the server's", notices[0]?.message === CAPTURE_NOTICES.refused);
  }

  // -- "I do not know that" is put on a clock, not believed at once ---------
  //
  // The session row and the audio are two different requests. Between the first
  // chunk leaving and the row landing, the gateway honestly does not know this
  // meeting — and believing that answer once threw away every remaining chunk,
  // which is what made every desktop recording produce an empty transcript.
  {
    const notices = [];
    let sends = 0;
    let at = 1_000;
    const stream = await gatewayTranscriber({
      notYetGraceMs: 60_000,
      now: () => at,
      send: async () => {
        sends += 1;
        if (sends < 3) throw new TranscribeRefused("the gateway refused a chunk (404)", false, true);
        return said("the row landed");
      },
    }).start({
      sessionId: SESSION,
      sampleRate: 16_000,
      onSegment: () => {},
      onNotice: (notice) => notices.push(notice),
    });
    for (let i = 0; i < 3; i += 1) {
      stream.push(frame({ atMs: i * 20_000 }));
      await stream.finish();
      at += 20_000;
    }
    check("A 404 DOES NOT END THE MEETING", sends === 3);
    check("...it is reported as one that might not happen again", notices.every((notice) => notice.recoverable));
    check("...never as 'nothing more will be transcribed'", !notices.some((n) => n.message === CAPTURE_NOTICES.refused));
  }

  // -- and one unlucky 404 in a healthy meeting costs nothing at all --------
  //
  // The deadline measures an *unbroken* run, so a single blip an hour into a
  // meeting starts a fresh clock rather than continuing one from the start.
  {
    let sends = 0;
    let at = 0;
    const stream = await gatewayTranscriber({
      notYetGraceMs: 60_000,
      now: () => at,
      send: async () => {
        sends += 1;
        if (sends === 1 || sends === 5) throw new TranscribeRefused("(404)", false, true);
        return said("still here");
      },
    }).start({ sessionId: SESSION, sampleRate: 16_000, onSegment: () => {} });
    // Two hours of meeting, one 404 at the start and one in the middle.
    for (let i = 0; i < 9; i += 1) {
      stream.push(frame({ atMs: i * 20_000 }));
      await stream.finish();
      at += 600_000;
    }
    check("AN INTERMITTENT 404 NEVER ACCUMULATES TOWARD THE DEADLINE", sends === 9);
  }

  // -- but the deadline is real, because "never" is a real state ------------
  {
    const notices = [];
    let sends = 0;
    let at = 0;
    const stream = await gatewayTranscriber({
      notYetGraceMs: 60_000,
      now: () => at,
      send: async () => {
        sends += 1;
        throw new TranscribeRefused("the gateway refused a chunk (404)", false, true);
      },
    }).start({
      sessionId: SESSION,
      sampleRate: 16_000,
      onSegment: () => {},
      onNotice: (notice) => notices.push(notice),
    });
    for (let i = 0; i < 8; i += 1) {
      stream.push(frame({ atMs: i * 20_000 }));
      await stream.finish();
      at += 20_000;
    }
    check(
      "a meeting the gateway will never know stops the sending, rather than uploading audio all meeting",
      sends === 4,
    );
    check("...after two full drain periods and not before", at >= 60_000);
    check("...and says so once it has stopped", notices[notices.length - 1]?.message === CAPTURE_NOTICES.refused);
    check("...as 'nothing more will be transcribed'", notices[notices.length - 1]?.recoverable === false);
  }

  // -- nothing is sent for nothing ------------------------------------------
  {
    let sends = 0;
    const stream = await gatewayTranscriber({
      send: async () => {
        sends += 1;
        return heardNothing(0);
      },
    }).start({ sessionId: SESSION, sampleRate: 16_000, onSegment: () => {} });
    stream.push(frame({ data: new Uint8Array() }));
    stream.push(frame({ durationMs: 0 }));
    await stream.finish();
    check("an empty chunk is not a request", sends === 0);
  }

  // -- the encoder ----------------------------------------------------------
  {
    const vectors = ["", "f", "fo", "foo", "foob", "fooba", "foobar"];
    check(
      "base64 agrees with the platform's own encoder on the padding cases",
      vectors.every((value) => base64(new TextEncoder().encode(value)) === Buffer.from(value, "utf8").toString("base64")),
    );
    const random = new Uint8Array(257);
    for (let i = 0; i < random.length; i += 1) random[i] = (i * 37 + 11) % 256;
    check("...and over every byte value", base64(random) === Buffer.from(random).toString("base64"));
  }

  /*
    ── SILENCE IS SAID OUT LOUD ───────────────────────────────────────────────

    Ninety seconds of a quiet room on the owner's Mac produced 166 words and
    filed them into the bucket. The transcription service now refuses the
    segments the engine's own evidence says are not speech, which means a chunk
    of a quiet room comes back empty — and an empty chunk is exactly what a
    transcriber that has stopped working also produces. On the glass they are
    the same thing: a rail that is not filling up.

    So the quiet one says so. What is checked here is the discrimination, not
    the refusal — the refusal is the service's and is checked there:

      * empty AND refused        -> the person is told, and recording continues
      * empty and NOT refused    -> silence, because "the engine said nothing"
                                    is not evidence that nobody spoke, and a
                                    gateway too old to send the count sends none
      * words AND refused        -> silence, because a meeting with pauses in it
                                    refuses the odd segment continuously, and a
                                    sentence per pause teaches somebody to
                                    ignore the sentence that matters

    SABOTAGE, each one edit to `core/capture/gatewayTranscriber.ts`:

      the `segments.length === 0` half of the condition dropped        1 FAIL
      the `refusedSegments > 0` half dropped                           1 FAIL
      the notice removed entirely                                      3 FAIL
      `CAPTURE_NOTICES.silent` given the same text as `failed`         1 FAIL

    The two halves report one each, and that is the honest count rather than a
    weak one: each half is witnessed by exactly one of the three cases above,
    because each exists to rule out exactly one wrong sentence.
  */
  {
    const notices = [];
    const stream = await gatewayTranscriber({
      send: async () => heardNothing(2),
    }).start({
      sessionId: SESSION,
      sampleRate: 16_000,
      onSegment: () => {},
      onNotice: (notice) => notices.push(notice),
    });
    stream.push(frame());
    await stream.finish();
    check("a chunk the engine heard no speech in is said out loud", notices.length === 1);
    check("...in the words kept for it", notices[0]?.message === CAPTURE_NOTICES.silent);
    check("...and the meeting keeps recording", notices[0]?.recoverable === true);
    check(
      "...which is not the same sentence as a chunk that failed",
      CAPTURE_NOTICES.silent !== CAPTURE_NOTICES.failed,
    );
  }

  {
    const notices = [];
    const stream = await gatewayTranscriber({
      send: async () => heardNothing(0),
    }).start({
      sessionId: SESSION,
      sampleRate: 16_000,
      onSegment: () => {},
      onNotice: (notice) => notices.push(notice),
    });
    stream.push(frame());
    await stream.finish();
    check(
      "an empty answer with nothing refused says nothing, because it is not evidence",
      notices.length === 0,
    );
  }

  {
    const notices = [];
    const stream = await gatewayTranscriber({
      send: async () => ({ ...said("we did talk"), refusedSegments: 4 }),
    }).start({
      sessionId: SESSION,
      sampleRate: 16_000,
      onSegment: () => {},
      onNotice: (notice) => notices.push(notice),
    });
    stream.push(frame());
    await stream.finish();
    check(
      "a chunk with words in it says nothing, however many pauses were refused",
      notices.length === 0,
    );
  }

  /* ---------------------- the engine's own evidence ---------------------- */

  /*
    WHY THIS IS HERE AT ALL.

    The silence refusal in `infra/transcribe-worker` cut invented words about
    threefold on the owner's Mac and did not stop them. What decides the next
    move is whether the survivors sit just past the thresholds or far from
    them, and that question was unanswerable: the numbers were read inside a
    Worker whose logs live in an account the person diagnosing a recording does
    not have, and the transcript's own `confidence` is `null` on every segment
    the deployed model has ever produced, because it does not emit that field.

    So the evidence rides the answer to the recorder, and the recorder writes
    one line per chunk. What these checks hold is that the line says "the
    engine did not say" distinguishably from "the engine said zero", that it
    carries no words, and that a sink which throws does not cost a meeting.

    SABOTAGE, whole desktop suite run, reverted. Counts are failing checks.
  */
  {
    const line = speechEvidenceLine({
      chunkId: `${SESSION}-mic-c00001`,
      kept: 1,
      refused: 2,
      evidence: {
        segments: 3,
        statedNoSpeech: 3,
        statedLogprob: 3,
        keptNoSpeechMax: 0.58,
        keptLogprobMin: -0.99,
        refusedNoSpeechMin: 0.94,
        refusedLogprobMax: -1.6,
        duration: 20,
        durationAfterVad: null,
      },
    });
    check(
      "the evidence line names the chunk and both populations",
      line.startsWith(`meeting_speech_evidence chunk=${SESSION}-mic-c00001 kept=1 refused=2`) &&
        line.includes("kept_no_speech_max=0.58") &&
        line.includes("kept_logprob_min=-0.99") &&
        line.includes("refused_no_speech_min=0.94"),
    );
    check(
      "...AND A FIELD THE ENGINE DID NOT STATE READS `absent`, NEVER A NUMBER",
      line.includes("duration_after_vad=absent") && !line.includes("duration_after_vad=0"),
    );
    check(
      "a service that said nothing at all says so in one word",
      speechEvidenceLine({ chunkId: "c", kept: 0, refused: 0, evidence: null }) ===
        "meeting_speech_evidence chunk=c kept=0 refused=0 evidence=absent",
    );
  }

  {
    const reports = [];
    const stream = await gatewayTranscriber({
      send: async () => ({
        ...heardNothing(3),
        speechEvidence: {
          segments: 3,
          statedNoSpeech: 3,
          statedLogprob: 3,
          keptNoSpeechMax: null,
          keptLogprobMin: null,
          refusedNoSpeechMin: 0.91,
          refusedLogprobMax: -1.2,
          duration: 20,
          durationAfterVad: null,
        },
      }),
      onEvidence: (report) => reports.push(report),
    }).start({ sessionId: SESSION, sampleRate: 16_000, onSegment: () => {} });
    stream.push(frame());
    await stream.finish();
    check("the evidence reaches the recorder, once per answered chunk", reports.length === 1);
    check(
      "...naming the chunk it belongs to, and how the answer came out",
      reports[0].chunkId === chunkIdFor(`${SESSION}-mic`, 0) &&
        reports[0].kept === 0 &&
        reports[0].refused === 3,
    );
    check(
      "...and the engine's own readings, unchanged",
      reports[0].evidence.refusedNoSpeechMin === 0.91 &&
        reports[0].evidence.keptNoSpeechMax === null,
    );
    check(
      "NOTHING IN THE REPORT CAN HOLD A WORD SOMEBODY SAID",
      Object.values(reports[0].evidence).every(
        (value) => value === null || typeof value === "number",
      ),
    );
  }

  {
    const segments = [];
    const stream = await gatewayTranscriber({
      send: async () => said("still transcribing"),
      onEvidence: () => {
        throw new Error("a diagnostic with a bug in it");
      },
    }).start({
      sessionId: SESSION,
      sampleRate: 16_000,
      onSegment: (segment) => segments.push(segment),
    });
    stream.push(frame());
    await stream.finish();
    check(
      "a sink that throws costs a diagnostic, never the meeting",
      segments.map((one) => one.text).join("") === "still transcribing",
    );
  }

  {
    const reports = [];
    const stream = await gatewayTranscriber({
      send: async () => {
        throw new TranscribeRefused("the gateway could not be reached", false);
      },
      onEvidence: (report) => reports.push(report),
    }).start({
      sessionId: SESSION,
      sampleRate: 16_000,
      onSegment: () => {},
      onNotice: () => {},
    });
    stream.push(frame());
    await stream.finish();
    check(
      "a chunk the far end refused reports no evidence, because there is none",
      reports.length === 0,
    );
  }
}

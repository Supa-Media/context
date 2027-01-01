import { ConvexError } from "convex/values";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION } from "@context/shared";
import { setCaptureOffline } from "../../features/recordings/connectivity";
import { fakeRecorder, fakeSegment } from "../../features/meetings/capture/fake";
import { memorySpool, setAudioSpool } from "../../features/recordings/spool";
import { resetSpoolDrain } from "../../features/recordings/spoolDrain";
import { fakeTranscriber, setTranscriber, setTranscriptionConsent } from "../../features/recordings/transcriber";
import { MeetingsController } from "../../features/meetings/controller";
import { createConvexGateway } from "../../features/meetings/convexGateway";
import { FINALIZE_TIMEOUT_MS } from "../../features/meetings/recovery";
import type { MeetingRecord } from "../../features/meetings/record";
import type { KeyValueStore } from "../../features/offline/memory";

/**
 * A device, a workspace and a transcriber that outlive the app, and an app that can be stopped at any step it takes
 * with them.
 *
 * A step is one call that leaves the app: a write to the device, a read or write of the note, a chunk sent to be
 * transcribed, a chunk let go. `stop` says what happens at the nth one:
 *
 *  - `before`: the app dies and the call never lands;
 *  - `after`: the call lands and the app dies before it hears;
 *  - `lost`: the call lands, the answer is a dropped connection, and the app goes on;
 *  - `refused`: the call never lands, and the app goes on.
 *
 * The last two are for the network only. A device that refuses a write is `meetingStorageQuota.test.ts`'s.
 */
export type How = "before" | "after" | "lost" | "refused";
export interface Stop {
  at: number;
  how: How;
}
export const NETWORK = /^(read|write) note|^transcribe/;

const etagOf = (version: number) => `c2.note.r${version}`;
const START = Date.parse("2026-09-05T18:00:00.000Z");
const dead = new Promise<never>(() => {});

/** `letsGo` is a browser, where a finished meeting leaves the device once its note is confirmed. */
export function world(letsGo?: { full(): boolean }) {
  const device = new Map<string, string>();
  const notes = new Map<string, { text: string; version: number }>();
  /** The saves each note has taken, by base and text: the server answers one sent again without taking it twice. */
  const sends = new Set<string>();
  const spool = memorySpool();
  const recorded = new Set<number>();
  const heard = new Map<string, number>();
  let now = START;
  const running: MeetingsController[] = [];

  /** Start the app on what the last one left. Without a `stop` it runs untouched. */
  function launch(stop?: Stop, workspaceId = "ws-1") {
    const steps: string[] = [];
    let stopped = false;
    let died = () => {};
    const death = new Promise<void>((resolve) => (died = resolve));
    const step = async <T>(name: string, act: () => T | Promise<T>): Promise<T> => {
      if (stopped) return dead;
      const here = steps.push(name) - 1 === stop?.at ? stop.how : null;
      if (here === "refused") throw Error("Network request failed");
      if (here !== "before") {
        // Done at once, so nothing else the app started this instant lands after it is stopped. A refusal is an answer
        // too: it is heard, lost or outlived like any other.
        let answer: { value: T | Promise<T> } | { error: unknown };
        try {
          answer = { value: act() };
        } catch (error) {
          answer = { error };
        }
        if (here === "lost") throw Error("Network request failed");
        if (here === null) {
          if ("error" in answer) throw answer.error;
          const value = await answer.value;
          return stopped ? dead : value;
        }
      }
      stopped = true;
      died();
      return dead;
    };

    const store: KeyValueStore = {
      durable: true,
      get: async (key) => (stopped ? dead : (device.get(key) ?? null)),
      set: (key, value) => step("save on device", () => void device.set(key, value)),
      remove: (key) => step("forget on device", () => void device.delete(key)),
      keys: async () => (stopped ? dead : [...device.keys()]),
    };
    const refuse = (code: string) => {
      throw new ConvexError({ code, message: "server words" });
    };
    const read = (what: string) => ({ path }: { path: string }) =>
      step(what, () => {
        const note = notes.get(path) ?? refuse("FILE_NOT_FOUND");
        return { path, text: note.text, etag: etagOf(note.version) };
      });
    const gateway = createConvexGateway({
      readNote: read("read note"),
      peekNote: read("look at note"),
      writeNote: ({ path, text, expectedEtag }) =>
        step("write note", () => {
          const note = notes.get(path);
          const send = JSON.stringify([path, expectedEtag, text]);
          if (note !== undefined && expectedEtag !== undefined && sends.has(send)) return { path };
          if (note !== undefined && expectedEtag !== etagOf(note.version)) refuse("CONFLICT");
          sends.add(send);
          notes.set(path, { text, version: (note?.version ?? 0) + 1 });
          return { path };
        }),
      resolveWorkspaceId: () => workspaceId,
      now: () => new Date(now).toISOString(),
    });

    // A new process has no request in flight and has refused nothing yet.
    setAudioSpool({
      ...spool,
      confirm: (chunk) => step("let sound go", () => spool.confirm(chunk)),
      forgetMeeting: (id) => step("forget sound", () => spool.forgetMeeting(id)),
    });
    resetSpoolDrain();
    setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
    setTranscriber({
      ...fakeTranscriber(),
      transcribe: (input) =>
        step("transcribe", () => {
          heard.set(input.chunkId, (heard.get(input.chunkId) ?? 0) + 1);
          return { segments: [fakeSegment(`${input.chunkId}-0`, input.offsetMs, `sound ${input.chunkId.slice(-1)}`)], refusedSegments: 0 };
        }),
    });

    const controller = new MeetingsController();
    running.push(controller);
    const recorder = fakeRecorder();
    const configured = controller.configure({
      workspaceId, store, gateway, recorder, device: { platform: "web" },
      now: () => now, persistDebounceMs: 0, syncThrottleMs: 0, drainDeadlineMs: 20, ...(letsGo && { letsGo }),
    });
    const online = (yes: boolean) => {
      setCaptureOffline(!yes);
      controller.setOffline(!yes);
    };
    /** Keep a chunk of sound, as a recorder with no connection does. Nothing records once the app has stopped. */
    const keep = (meetingId: string, index: number) => {
      if (stopped) return;
      recorded.add(index);
      void spool.keep({ meetingId, index, offsetMs: index * 20_000, durationMs: 20_000 }, { kind: "bytes", bytes: Uint8Array.of(index), mimeType: "audio/wav" }, 0);
    };
    return { keep, controller, recorder, steps, death, configured, online };
  }

  return {
    device, notes, spool, recorded, heard, launch,
    pass: (ms: number) => void (now += ms),
    /** The records the device holds, as the next launch will read them. */
    held: () => [...device.values()].map((raw) => JSON.parse(raw) as MeetingRecord),
    said: () => [...notes.values()].map(({ text }) => ({ text, status: /^status: (.*)$/m.exec(text)?.[1] })),
    close() {
      for (const controller of running) controller.reset();
      setAudioSpool(null);
      setTranscriber(null);
      setTranscriptionConsent(null);
      setCaptureOffline(false);
    },
    /**
     * Open the app again and leave it open, as somebody would who presses nothing: past the point where a stuck save is
     * retried, and with every drain it would have asked for.
     */
    async reopen(workspaceId?: string) {
      const app = launch(undefined, workspaceId);
      await app.configured;
      app.online(true);
      for (let round = 0; round < 3; round += 1) {
        await quiet();
        await app.controller.drainAudio();
        await app.controller.sync();
        now += FINALIZE_TIMEOUT_MS / 2;
      }
      await quiet();
      return app;
    },
  };
}
export type World = ReturnType<typeof world>;

/** Let every timer and every write that is already on its way finish. */
export async function quiet(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 1));
}

export const times = (text: string | null | undefined, words: string) => (text ?? "").split(words).length - 1;

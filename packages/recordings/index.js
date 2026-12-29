import { MAX_INFLIGHT_CHUNKS, segmentIdFor } from "./chunks.js";
import { deliverChunk, localFirst } from "./delivery.js";
export * from "./chunks.js";
export * from "./recorder.js";
export { createChunkClaims, deliverChunk, localFirst } from "./delivery.js";

const sources = new Set(["microphone", "system", "mixed"]);
const named = value => typeof value === "string" && value.trim().length > 0;

export function validateRecording(r) {
  if (!named(r.id) || !named(r.locale) || !Array.isArray(r.sources) || !r.sources.length ||
      !r.sources.every(s => sources.has(s)) || new Set(r.sources).size !== r.sources.length ||
      !["off", "local-only", "local-first"].includes(r.policy?.mode) ||
      (r.policy.mode === "local-first" && !named(r.policy.consentId)) ||
      !["keep-on-device", "until-transcribed"].includes(r.retention) ||
      (r.policy.mode === "off" && r.retention !== "keep-on-device")) {
    throw new TypeError("Invalid recording configuration");
  }
  return Object.freeze({ ...r, sources: Object.freeze([...r.sources]), policy: Object.freeze({ ...r.policy }) });
}

function identify(recording, chunk) {
  if (!recording.sources.includes(chunk.source) || !Number.isSafeInteger(chunk.sequence) ||
      chunk.sequence < 0 || !Number.isFinite(chunk.startMs) || chunk.startMs < 0 ||
      !Number.isFinite(chunk.endMs) || chunk.endMs <= chunk.startMs ||
      !named(chunk.localHandle) || !named(chunk.mimeType)) throw Error("Invalid recording chunk");
  const id = `${recording.id}-${chunk.source}-${chunk.sequence}`;
  const original = recording.policy;
  const policy = original.mode === "local-first" && chunk.policy !== undefined &&
    (chunk.policy?.mode !== "local-first" || chunk.policy.consentId !== original.consentId)
    ? Object.freeze({ mode: "local-only" }) : original;
  return Object.freeze({ ...chunk, id, recordingId: recording.id, policy, state: "queued" });
}

function segmentsFor(chunk, rows, engine) {
  const used = new Set();
  return rows.map((row, i) => {
    const ordinal = row.ordinal ?? i;
    if (!Number.isSafeInteger(ordinal) || ordinal < 0 || used.has(ordinal)) throw Error("Invalid segment position");
    used.add(ordinal);
    const { text, startMs = chunk.startMs, endMs = chunk.endMs, speaker, confidence } = row;
    if (!named(text) || !Number.isFinite(startMs) || !Number.isFinite(endMs) ||
        startMs < chunk.startMs || endMs > chunk.endMs || endMs < startMs) throw Error("Invalid transcript");
    return { recordingId: chunk.recordingId, chunkId: chunk.id, id: segmentIdFor(chunk.id, ordinal),
      source: chunk.source, startMs, endMs, text, engine,
      ...(named(speaker) && { speaker }), ...(Number.isFinite(confidence) && { confidence }) };
  });
}

export function createRecordingSDK(host) {
  const { ownerId, workspaceId } = host;
  if (!named(ownerId) || !named(workspaceId)) throw TypeError("Recording scope required");
  const current = () => host.isCurrent() && host.ownerId === ownerId && host.workspaceId === workspaceId;
  let active, recovering;
  const busy = new Set();
  const slots = Array(MAX_INFLIGHT_CHUNKS).fill(Promise.resolve());
  let slot = 0;

  function bind(initial) {
    let recording = initial, discarded = false, device;
    const warnings = new Set();
    const listeners = new Set(), failed = new Set(), jobs = new Map();
    const valid = () => !discarded && current();
    const emit = event => {
      for (const listener of listeners) {
        if (!valid()) break;
        try { listener(event); } catch { /* A view cannot veto a write. */ }
      }
    };
    function update(change = {}) {
      const capture = change.capture ?? recording.capture;
      const live = capture === "recording" || capture === "paused";
      const transcription = recording.policy.mode === "off" ? "off" :
        failed.size ? "blocked" : live ? "running" : jobs.size ? "pending" : "complete";
      recording = Object.freeze({ ...recording, ...change, transcription });
      emit({ type: "state", recording });
    }
    function warn(reason) {
      if (!listeners.size) warnings.add(reason);
      emit({ type: "warning", recordingId: recording.id, reason });
    }

    async function process(chunk) {
      let engine = "device", segments, failure = "model";
      try {
        const ok = await deliverChunk({
          current: valid,
          recognize: () => localFirst({
            local: () => host.local(chunk, recording),
            allowed: () => valid() && chunk.policy.mode === "local-first" &&
              host.canUpload?.(chunk.policy.consentId, recording) === true,
            beforeUpload: () => host.beforeUpload?.(recording),
            cloud: host.cloud && (() => { engine = "cloud"; return host.cloud(chunk, recording); }),
          }),
          async commit(rows) {
            segments = segmentsFor(chunk, rows, engine);
            failure = "storage";
            const receipt = await host.commit({ recordingId: recording.id, chunkId: chunk.id, endMs: chunk.endMs, segments });
            if (receipt?.chunkId !== chunk.id || !named(receipt.revision)) throw Error("Missing transcript receipt");
            return true;
          },
          confirm: () => host.confirm(chunk, recording.retention),
        });
        if (ok && valid()) {
          failed.delete(chunk.id);
          emit({ type: "saved", recordingId: recording.id, chunkId: chunk.id, segments });
        }
      } catch {
        failed.add(chunk.id);
        warn(failure);
      } finally { host.settled?.(chunk); }
    }

    function enqueue(input) {
      if (!valid()) return Promise.resolve();
      const chunk = identify(recording, input);
      if (jobs.has(chunk.id)) return jobs.get(chunk.id);
      const durationMs = Math.max(recording.durationMs, chunk.endMs);
      if (recording.policy.mode === "off") {
        update({ durationMs });
        return Promise.resolve();
      }
      // Disk already holds this piece. Backpressure applies to inference only.
      busy.add(recording.id);
      const lane = slot++ % slots.length;
      const previous = slots[lane];
      const job = Promise.resolve(previous).then(() => process(chunk)).finally(() => {
        jobs.delete(chunk.id);
        if (!jobs.size) busy.delete(recording.id);
        update();
      });
      slots[lane] = job.catch(() => {});
      jobs.set(chunk.id, job);
      update({ durationMs });
      return job;
    }

    let controls = Promise.resolve();
    function command(action) {
      const next = controls.then(async () => {
        if (discarded) throw Error("Recording discarded");
        if (action === "discard") {
          if (!valid()) throw Error("Recording scope changed");
          discarded = true;
          listeners.clear();
          try { await device.discard(); } finally { if (active === session) active = undefined; }
          return;
        }
        if (action === "stop") {
          if (recording.capture !== "stopped") {
            try { await device.stop(); }
            catch (error) {
              if (active === session) active = undefined;
              update({ capture: "interrupted" });
              warn("storage");
              throw error;
            }
            if (active === session) active = undefined;
            update({ capture: "stopped" });
          }
          return recording;
        }
        if (!valid() || recording.capture !== (action === "pause" ? "recording" : "paused")) {
          throw Error("Recording cannot " + action);
        }
        await device[action]();
        update({ capture: action === "pause" ? "paused" : "recording" });
      });
      controls = next.catch(() => {});
      return next;
    }
    const session = {
      id: initial.id,
      subscribe(listener) {
        if (!valid()) throw Error("Recording unavailable");
        listeners.add(listener);
        listener({ type: "state", recording });
        for (const reason of warnings) listener({ type: "warning", recordingId: recording.id, reason });
        warnings.clear();
        return () => listeners.delete(listener);
      },
      drain: async () => { await Promise.allSettled([...jobs.values()]); },
      shareSystemAudio: async () => valid() && recording.capture === "recording" && !!(await device.shareSystemAudio?.()),
      pause: () => command("pause"), resume: () => command("resume"),
      stop: () => command("stop"), discard: () => command("discard"),
    };
    return {
      session,
      async open() {
        device = await host.open(recording, {
          chunk: enqueue, warning: warn,
          partial(source, text) {
            if (recording.policy.mode !== "off" && recording.sources.includes(source)) {
              emit({ type: "partial", recordingId: recording.id, source, text });
            }
          },
        });
        if (!valid()) { await device.stop(); throw Error("Recording scope changed"); }
        return session;
      },
      async replay(chunks) {
        let incomplete = false;
        for (const chunk of chunks) {
          try { await enqueue(chunk); }
          catch { incomplete = true; }
        }
        update();
        return incomplete ? Object.freeze({ ...recording, transcription: "blocked" }) : recording;
      },
    };
  }

  return {
    async prepare(locale) {
      if (!named(locale) || !current()) throw Error("Recording unavailable");
      return host.prepare(locale);
    },
    async start({ sources, locale, transcription, retention }) {
      if (!current() || active) throw Error("Recording unavailable");
      const recording = validateRecording({ ownerId, workspaceId, id: host.newId(), sources, locale,
        startedAt: new Date().toISOString(), durationMs: 0, capture: "recording",
        policy: transcription, transcription: transcription?.mode === "off" ? "off" : "running",
        retention: retention ?? (transcription?.mode === "off" ? "keep-on-device" : "until-transcribed") });
      const run = bind(recording);
      active = run.session;
      try { return await run.open(); } catch (error) { active = undefined; throw error; }
    },
    recover() {
      if (recovering) return recovering;
      recovering = (async () => {
        const restored = [];
        if (!current()) return restored;
        for (const { recording, chunks, incomplete } of await host.pending()) {
          if (!current()) return [];
          if (recording.ownerId !== ownerId || recording.workspaceId !== workspaceId || recording.id === active?.id || busy.has(recording.id)) continue;
          const capture = recording.capture === "stopped" ? "stopped" : "interrupted";
          const result = await bind(validateRecording({ ...recording, capture })).replay(chunks);
          restored.push(incomplete && result.transcription === "complete"
            ? Object.freeze({ ...result, transcription: "blocked" }) : result);
        }
        return current() ? restored : [];
      })().finally(() => { recovering = undefined; });
      return recovering;
    },
  };
}

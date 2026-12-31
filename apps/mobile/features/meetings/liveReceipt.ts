import { parseMeetingNote, parseDuration, splitTranscript, renderMeetingNote } from "@context/meetings/note";
import type { CheckpointAttempt, MeetingCheckpoint } from "./checkpoint";
import { MeetingGatewayError } from "./gateway";
import { MEETING_WRITE_SENTENCES } from "./writeRefusals";
import { ERRORS, type MeetingSession } from "./protocol";

// Stored with the live write, so losing the reply cannot lose the batch
// boundary. Remove on completion. The payload contains IDs, never speech.
const KEY = "recording-segments";
const liveIds = /^recording-segments: "v1:([^"|]*)(?:\|([0-9,]*))?"(\s+#.*)?\s*$/;
function token(session: MeetingSession, id: string): string {
  return id.startsWith(session.id + "-") ? "+" + encodeURIComponent(id.slice(session.id.length + 1)) : encodeURIComponent(id);
}

function header(text: string) {
  const end = text.indexOf("\n---\n", 3);
  if (end < 0 || !text.startsWith("---\n")) return null;
  const lines = text.slice(0, end).split("\n");
  const at = lines.findIndex(line => line.startsWith(KEY + ":"));
  return { lines, at, tail: text.slice(end) };
}

export function liveReceipt(text: string, session: MeetingSession, complete = false): string {
  const h = header(text);
  if (!h) return text;
  const prior = h.at < 0 ? undefined : liveIds.exec(h.lines[h.at]!);
  if (h.at >= 0 && !prior) return text;
  if (h.at >= 0) h.lines.splice(h.at, 1);
  if (complete && prior?.[3]) h.lines.push(prior[3].trimStart());
  if (!complete) {
    const ids = new Set(prior?.[1]?.split(",") ?? []);
    for (const row of session.transcript) ids.add(token(session, row.id));
    const flags = new Set(prior?.[2]?.split(",") ?? []);
    for (const flag of session.flags ?? []) flags.add(String(flag.at));
    const marks = flags.size ? "|" + [...flags].join(",") : "";
    h.lines.push(KEY + ': "v1:' + [...ids].join(",") + marks + '"' + (prior?.[3] ?? ""));
  }
  return h.lines.join("\n") + h.tail;
}

/** Whether the note says these words and marks reached it, whatever became of them since. */
export function receiptHolds(text: string, session: MeetingSession, { segmentIds, flagOffsets }: Pick<CheckpointAttempt, "segmentIds" | "flagOffsets">): boolean {
  const h = header(text);
  const stored = h && h.at >= 0 ? liveIds.exec(h.lines[h.at]!) : null;
  const ids = new Set(stored?.[1]?.split(",") ?? []);
  const marks = new Set(stored?.[2]?.split(",") ?? []);
  return stored !== null && segmentIds.every(id => ids.has(token(session, id))) && flagOffsets.every(at => marks.has(String(at)));
}

/**
 * The phrases a live note is not known to hold, when nobody can say whether they never arrived or were taken out. The
 * receipt and the last save the device knows was answered both say what arrived. With neither, none can be named.
 */
export function leftOut(text: string, session: MeetingSession, checkpoint?: MeetingCheckpoint | null): string[] {
  const h = header(text);
  const stored = h && h.at >= 0 ? liveIds.exec(h.lines[h.at]!) : null;
  const tokens = new Set(stored?.[1]?.split(",") ?? []);
  const known = checkpoint?.segmentIds;
  if (!stored && !known) return [];
  return session.transcript.map(({ id }) => id).filter(id => !tokens.has(token(session, id)) && !known?.includes(id));
}

function uncertain(): never {
  throw new MeetingGatewayError(ERRORS.invalid, MEETING_WRITE_SENTENCES.editedCopy);
}

export function liveBatch(text: string, session: MeetingSession, checkpoint?: MeetingCheckpoint | null, confirmed = false) {
  const h = header(text);
  const stored = h && h.at >= 0 ? liveIds.exec(h.lines[h.at]!) : null;
  const known = checkpoint?.segmentIds;
  const section = splitTranscript(text);
  if (section.transcript === null) uncertain();
  const render = (transcript: MeetingSession["transcript"], flags = session.flags) =>
    splitTranscript(renderMeetingNote({ ...session, transcript, flags, notes: "", enhanced: null })).transcript;
  if (!stored && !known) {
    // The first checkpoint after an upgrade may have only a printed clock.
    // Require an exact prefix covering that whole interval before extending it.
    if (!checkpoint) return null;
    const { duration, "duration-ms": exact } = parseMeetingNote(text).frontmatter;
    if (render(session.transcript) !== section.transcript) {
      if (typeof duration !== "string" || !/^(?:\d+[sm]|\d+h [0-5]\dm)$/.test(duration)) uncertain();
      const upper = Math.max(parseDuration(duration, exact), parseDuration(duration) + (duration.endsWith("s") ? 500 : 60000));
      const prefix = session.transcript.filter(row => row.startMs < upper);
      if (!prefix.length || render(prefix) !== section.transcript) uncertain();
    }
    const empty = section.head + "\n## Transcript\n";
    return { source: empty, base: empty, session };
  }
  if (!h || (h.at >= 0 && !stored)) uncertain();
  const ids = new Set(stored?.[1]?.split(",") ?? []);
  const prior = new Map(known?.map((id, index) => [id, checkpoint?.segmentWords?.[index]]));
  // Reverted frontmatter must never reintroduce an acknowledged redaction.
  for (const id of prior.keys()) if (!ids.has(token(session, id))) uncertain();
  const saved = session.transcript.filter(row => ids.has(token(session, row.id)));
  const fresh = session.transcript.filter(row => !ids.has(token(session, row.id)));
  const original = saved.map(row => ({ ...row, text: prior.get(row.id) ?? row.text }));

  const marks = new Set(stored?.[2]?.split(",") ?? []);
  const savedFlags = (session.flags ?? []).filter(flag => marks.has(String(flag.at)));
  const newFlags = (session.flags ?? []).filter(flag => !marks.has(String(flag.at)));
  if (checkpoint?.flagOffsets?.some(offset => !marks.has(String(offset)))) uncertain();
  const currentMatches = section.transcript === render(saved, savedFlags);
  const revised = !currentMatches && saved.some((row, index) => row.text !== original[index]?.text);
  const changes = fresh.length > 0 || revised || newFlags.length > 0;
  if (changes && !confirmed) uncertain();
  const intact = saved.length === ids.size && saved.length > 0 && savedFlags.length === marks.size &&
    (section.transcript === render(original, savedFlags) || currentMatches);
  if (!intact) {
    // A lost reply supplies IDs but no local version. A mismatch may be
    // either an edit or a newer recognizer result. Never guess which.
    if (revised || saved.some(row => prior.get(row.id) === undefined)) uncertain();
  }
  const replace = changes && intact;
  const empty = section.head + "\n## Transcript\n";
  const flags = replace ? session.flags : newFlags;
  return { source: empty, base: replace ? empty : text,
    session: { ...session, flags, transcript: replace ? session.transcript : fresh } };
}

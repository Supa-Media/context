/**
 * What the transcription service heard, read the same way by Tex's turn (in Tex's repository)
 * and by Context's hearing door for a group's voice message (`apps/mcp/src/http/textsHear.js`), so the two never drift.
 */

/** A voice message's largest size, in bytes. */
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;

/** What the transcription service heard, as one paragraph, or "" for nothing. */
function heardText(payload) {
  if (typeof payload?.text === "string" && payload.text.trim()) return payload.text.replace(/\s+/g, " ").trim();
  const segments = Array.isArray(payload?.segments) ? payload.segments : [];
  return segments
    .map((segment) => (typeof segment?.text === "string" ? segment.text.trim() : ""))
    .filter(Boolean)
    .join(" ");
}

module.exports = { MAX_AUDIO_BYTES, heardText };

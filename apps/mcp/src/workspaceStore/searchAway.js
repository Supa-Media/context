/**
 * Search's read-back (`searchAuthorize.js`) with the text of a person's Tex notes that live in Tex's own object read from
 * there (`texAway.js`). Each note is looked up again once its text is here: one moved, trashed or written meanwhile is
 * answered as gone, and its own entry in the outbox brings it back as it then is. A read that fails fails the whole call,
 * which search asks again.
 */

import { MAX_READ_BACK_BYTES, bytesToBase64, liveNoteAt, readSearchBodies, readSearchPiece } from "./searchAuthorize.js";

const decoder = new TextDecoder();

/** The note as it is now, when it is still the one whose text was just read; null otherwise. */
async function together(sql, rowId, key, options, away) {
  const found = await away.read(key);
  const live = liveNoteAt(sql, rowId, options);
  return found === null || live === null || live.key !== key || live.etag !== found.etag ? null : { live, found };
}

/** @param {{read: Function}} away `texAway` */
export async function searchBodies(sql, items, options, away) {
  const answer = readSearchBodies(sql, items, options);
  const whole = await Promise.all(answer.items.map(async (item) => {
    if (item.away === undefined) return item;
    const now = await together(sql, item.rowId, item.away, options, away);
    if (now === null) return { rowId: item.rowId, live: false };
    const { live, found } = now;
    const base = { rowId: live.rowId, live: true, unchanged: false, path: live.path, etag: live.etag, tex: live.tex, size: live.size };
    if (item.includeText === false) return base;
    if (live.size > (options.maxBytes ?? MAX_READ_BACK_BYTES)) return { ...base, oversized: true };
    return live.sealed ? { ...base, encrypted: true } : { ...base, encrypted: false, text: decoder.decode(found.bytes) };
  }));
  return { ...answer, items: whole };
}

export async function searchPiece(sql, fields, options, away) {
  const answer = readSearchPiece(sql, fields, options);
  if (answer.away === undefined) return answer;
  const now = await together(sql, fields.rowId, answer.away, options, away);
  if (now === null) return { served: true, rowId: fields.rowId, live: false };
  const { live, found } = now;
  const base = { served: true, rowId: live.rowId, live: true, path: live.path, etag: live.etag, tex: live.tex, size: live.size };
  if (live.etag !== answer.etag) return { ...base, changed: true };
  if (live.sealed) return { ...base, encrypted: true, changed: false, done: true };
  const offset = fields.offset ?? 0;
  const bytes = found.bytes.subarray(offset, offset + answer.length);
  const nextOffset = offset + bytes.byteLength;
  return { ...base, encrypted: false, changed: false, offset, bytes: bytes.byteLength, nextOffset, done: nextOffset >= live.size, dataBase64: bytesToBase64(bytes) };
}

/**
 * The passages a search shows or reranks by (`meaningIndex.js` `snippets`), those of a Tex note that lives in Tex's own
 * object cut from the text there. Asked again once it is here, so a note moved or trashed meanwhile answers nothing. One
 * that can't be read answers nothing too: the search goes on without its passage.
 */
export async function searchSnippets(meaning, asks, chars, away) {
  const out = meaning.snippets(asks, chars);
  await Promise.all(asks.filter((ask) => out[ask.path]?.away !== undefined).map(async (ask) => {
    const key = out[ask.path].away;
    const found = await away.read(key).catch(() => null);
    const same = found !== null && found.sealed === 0 && meaning.snippets([ask], chars)[ask.path]?.away === key;
    out[ask.path] = same ? meaning.cut(ask, decoder.decode(found.bytes), chars) : null;
  }));
  return out;
}

// Projects owns the optional lifecycle diagnosis on a folder query. Only a
// project's own sheet participates. A parent template never enters the page,
// its cursor or the set of files the gateway can open for this query.
//
// `isSealed(text)` is the host's, for a sheet that stays closed. `read(path)` is the caller's own way to a file, which
// the host has already approved for this query.
import { diagnoseProject } from "./diagnoseProject.js";
import { drawnSheet, lifecycleCandidatesOf } from "./object/projectSheets.js";

const BATCH = 32;
const MAX_COLD = 8;
const MAX_BYTES = 512 * 1024;
const ownSheet = path => lifecycleCandidatesOf(path)?.paths[0];

// The gateway and the object independently check access. Recompute the path
// at each boundary instead of accepting an arbitrary path from a caller.
function candidate(path, sees) {
  const sheet = ownSheet(path);
  return sheet && sees(sheet) ? { sheetVisible: true } : undefined;
}

function permissions(candidates, sees) {
  const permitted = new Map();
  for (const { path, sheetVisible } of candidates) {
    if (sheetVisible !== true) continue;
    const sheet = ownSheet(path);
    if (sheet && sees(sheet)) permitted.set(path, sheet);
  }
  return permitted;
}

// Keep only version metadata on the ordered matches. A visibility change
// affecting an existing sheet must invalidate earlier pages.
function annotate({ sheets }, found, permitted) {
  for (let start = 0; start < found.length; start += BATCH) {
    const batch = found.slice(start, start + BATCH);
    for (const item of batch) {
      if (permitted.has(item.path)) item.sheet = permitted.get(item.path);
    }
    const paths = batch.map(item => item.sheet).filter(Boolean);
    if (!paths.length) continue;
    const versions = sheets.versions(paths);
    for (const item of batch) {
      const version = versions.get(item.sheet);
      if (version) {
        item.sheetEtag = version.etag;
        item.cold = !version.told && !version.oversized;
      }
    }
  }
}

// All SQLite reads happen synchronously while materializing this page. A
// cold read never changes the index, inboxes or the cursor digest.
function page({ sheets }, items, projections) {
  let texts;
  return (i, props, pending) => {
    if (i % BATCH === 0) {
      const warm = items.slice(i, i + BATCH).filter(item => item.sheetEtag && !item.cold);
      texts = sheets.ownPage(warm.map(item => item.sheet));
    }
    const { path, sheet, sheetEtag, cold } = items[i];
    let text = null;
    let missing;
    if (sheetEtag && cold) {
      if (pending >= MAX_COLD) return { stop: true };
      const copy = projections.find(p => p.path === path && p.etag === sheetEtag);
      if (typeof copy?.text === "string") text = copy.text;
      missing = { path, etag: sheetEtag };
    } else if (sheetEtag) {
      const current = texts.get(sheet);
      if (current?.etag === sheetEtag) text = current.text;
    }
    return { fields: { diagnosis: diagnoseProject(props, text) }, missing };
  };
}

// Only a bounded internal facts reply can ask the gateway for a copy. Require
// both session approval and a returned row before reading even the first file.
async function projections(isSealed, read, approved, rows, pending) {
  if (pending.length > MAX_COLD || pending.some(m => !approved.get(m.path)?.sheetVisible ||
      !rows.some(r => r.path === m.path) || !m.etag)) return null;
  const copies = await Promise.all(pending.map(async ({ path, etag }) => {
    try {
      const sheet = await read(ownSheet(path));
      if (sheet?.etag !== etag || sheet.size > MAX_BYTES) return null;
      const raw = await sheet.text();
      if (typeof raw !== "string" || raw.length > MAX_BYTES || isSealed(raw)) return null;
      const text = drawnSheet(raw);
      return text.length <= 48000 ? { path, etag, text } : null;
    } catch {
      return null;
    }
  }));
  return copies.filter(Boolean);
}

export const projectDiagnosis = isSealed => ({
  id: "projects.diagnosis",
  candidate, permissions, annotate, page,
  projections: (...asked) => projections(isSealed, ...asked),
  version: item => item.sheetEtag ?? null,
  retainedChars: item => (item.sheet?.length ?? 0) + (item.sheetEtag?.length ?? 0),
});

/**
 * `remember` — an agent saving one durable fact about the person into their
 * Context (docs/design/remember).
 *
 * Built on the two tools an agent would otherwise use by hand, so every rule
 * they enforce holds here unchanged: `read_note` decides what this connection
 * may see (privacy, moved notes, live editing rooms, encryption), and
 * `write_note` decides what it may write (workspace, permissions, visibility,
 * conflicts, indexing). What this adds is the one-line edit, done exactly,
 * and a change recorded as `remember_fact` with the fact, whether it was
 * stated or inferred, and the line it replaced. The note itself only ever
 * gains the plain line.
 */

import { isPlumbing } from "../../privacy/engine.js";
import { normalizePath } from "../../notes/paths.js";
import { toolError, toolText } from "../results.js";
import { toolReadNote } from "./read.js";
import { toolWriteNote } from "./write.js";
import { inboxPath } from "../../communications/inboxFolders.js";
import { MEMORY_FOLDER } from "../../../../../packages/shared/src/texContract/toolContract.cjs";
import { boundBotsOf } from "../../mail/boundBot.js";
import { seatsHeldBy } from "../../orient/orgGuide.js";
import { positionByIdOrAlias } from "../../projects/positionIds.js";
import { folderOfSeat, POSITIONS_ROOT } from "../../projects/positionPaths.js";
import { readPublishedChart } from "../../projects/publishedChart.js";

const MAX_FACT_LENGTH = 500;
const KINDS = new Set(["stated", "inferred"]);
/** Context's own files at the root: never an agent's to edit line by line. */
const RESERVED = new Set(["index.md", "privacy.md", "activity.md"]);
export { MEMORY_FOLDER };
/** New inbox notes for one day's facts are numbered past this many collisions, then refused. */
const MAX_INBOX_ATTEMPTS = 20;

export async function toolRemember(store, scope, rules, overrides, args) {
  const fact = typeof args?.fact === "string" ? args.fact.trim() : "";
  if (!fact || /[\r\n]/.test(fact) || fact.length > MAX_FACT_LENGTH) {
    return toolError(`invalid: fact must be one line of 1 to ${MAX_FACT_LENGTH} characters; write it shorter, on one line`);
  }
  if (!KINDS.has(args.kind)) return toolError('invalid: kind must be "stated" or "inferred"; pass one of those');
  if (args.replaces !== undefined && (typeof args.replaces !== "string" || !bare(args.replaces))) {
    return toolError("invalid: replaces must be the text of an existing line; read the note and copy the line");
  }

  if (args.scope !== undefined && args.scope !== "person" && args.scope !== "position") {
    return toolError('invalid: scope must be "person" or "position"');
  }
  if (args.scope === "position") {
    return rememberInPosition(store, scope, rules, overrides, {
      fact,
      kind: args.kind,
      position: args.position,
      title: args.title,
      slug: args.slug,
      content: args.content,
      note: args.note,
      replaces: args.replaces,
    });
  }

  if (args.note === undefined) return rememberInInbox(store, scope, rules, overrides, fact, args.kind);

  const path = normalizePath(args.note);
  if (!path || !path.endsWith(".md")) return toolError("invalid: note must be a path ending in .md; pass the note's full path");
  if (RESERVED.has(path) || isPlumbing(path)) {
    return toolError(`reserved: ${path} is Context's own file; write the fact into another note instead`);
  }

  // One retry: a note edited between the read and the write is read again and
  // the line lands on top of the newer text. A second miss is refused rather
  // than chased, and nothing is overwritten either time.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const opened = await openNote(store, scope, rules, overrides, path);
    if (opened.error) return opened.error;
    const edit = editLines(opened.body, fact, args.replaces);
    if (edit.error) return toolError(edit.error);
    const written = await toolWriteNote(
      store,
      scope,
      rules,
      overrides,
      { path: opened.path, content: edit.body, expected_etag: opened.etag },
      {
        record: {
          action: "remember_fact",
          details: {
            fact,
            kind: args.kind,
            count: 1,
            created: false,
            ...(edit.replaced === undefined ? {} : { replaced: edit.replaced }),
          },
        },
      },
    );
    if (written.isError && textOf(written).startsWith("conflict") && attempt === 0) continue;
    if (written.isError) {
      return textOf(written).startsWith("conflict")
        ? toolError("conflict: the note changed twice while remembering; nothing was written. Re-read it and try again.")
        : written;
    }
    // The version it left, so the outcome line (`mcp/outcome.js`) can say it.
    const etag = /\(etag ([^\s)]+)\)/.exec(textOf(written))?.[1];
    return toolText(
      `remembered in ${opened.path} (${edit.replaced === undefined ? "added a line" : "replaced a line"})` +
        (etag ? `\netag: ${etag}` : ""),
    );
  }
  return toolError("conflict: the note kept changing; nothing was written. Wait a moment and try again");
}

/**
 * The note as `read_note` serves it to this connection, split into its header
 * and its text. A note this connection cannot see is "not found", exactly as
 * `read_note` says it, so this is no second way to learn what exists.
 */
async function openNote(store, scope, rules, overrides, path) {
  const result = await toolReadNote(store, scope, rules, overrides, path);
  const text = textOf(result);
  if (result.isError) {
    // A password-locked note cannot be opened by anything Context runs, so
    // `read_note` refuses it, and it is never edited by an agent.
    if (text.startsWith("that note is encrypted")) {
      return { error: toolError("encrypted: this note is locked with a password and is never edited by an agent; remember the fact in another note instead, or leave note out") };
    }
    return { error: toolError(`${text}: search for the note, or leave note out to use the inbox`) };
  }
  const split = text.indexOf("\n\n");
  const header = split === -1 ? text : text.slice(0, split);
  const body = split === -1 ? "" : text.slice(split + 2);
  const fields = Object.fromEntries(
    header.split("\n").map((line) => {
      const colon = line.indexOf(":");
      return colon === -1 ? [line, ""] : [line.slice(0, colon), line.slice(colon + 1).trim()];
    }),
  );
  if (fields.kind === "drawing") return { error: toolError("invalid: a drawing has no lines to remember into; pick a Markdown note, or leave note out") };
  return { path: fields.path || path, etag: fields.etag, body };
}

/** A line's text without its indentation or list marker. */
function bare(line) {
  return line.trim().replace(/^[-*+]\s+/, "").trim();
}

/**
 * Where the note's prose starts: past the frontmatter block, if it has one.
 *
 * A `---` first line up to the next `---`, read exactly as `parseWebsitePage`
 * reads it, and 0 when the block is unclosed — which that parser also treats
 * as no frontmatter at all. Lines in there are not prose about the person;
 * they are metadata other parts of the product read as a control.
 */
function bodyStart(lines) {
  if (lines[0] !== "---") return 0;
  const closing = lines.indexOf("---", 1);
  return closing === -1 ? 0 : closing + 1;
}

/**
 * The one-line edit: swap the single line `replaces` names, or append.
 * Everything else in the note is left byte for byte as it was.
 *
 * `replaces` can only ever name a line of the note's prose. Frontmatter is
 * excluded because a line in there is a control rather than a sentence, and
 * the controls widen when they go missing: `audience: members` is what holds a
 * website page to the workspace's members, and a page with no `audience` line
 * is `public`. Swapping that one line for a bullet would publish the page to
 * the internet — through the one save that deliberately does not wait for the
 * person to approve it. An append already lands below the block.
 */
function editLines(body, fact, replaces) {
  if (replaces === undefined) {
    const separator = body === "" || body.endsWith("\n") ? "" : "\n";
    return { body: `${body}${separator}- ${fact}\n` };
  }
  const lines = body.split("\n");
  const start = bodyStart(lines);
  const wanted = bare(replaces);
  const found = (from, to) =>
    lines.slice(from, to).map((line, index) => (bare(line) === wanted ? index + from : -1)).filter((index) => index !== -1);
  const matches = found(start, lines.length);
  if (matches.length === 0) {
    return {
      error: found(0, start).length
        ? "replaces_frontmatter: that line is the note's frontmatter, not one of its facts; nothing was written"
        : "replaces_not_found: no line in the note matches replaces; nothing was written",
    };
  }
  if (matches.length > 1) {
    return { error: "replaces_ambiguous: more than one line matches replaces; nothing was written. Pass more of the line's text so only one matches" };
  }
  const index = matches[0];
  const original = lines[index];
  lines[index] = `${original.match(/^\s*/)[0]}- ${fact}`;
  return { body: lines.join("\n"), replaced: original.trim() };
}

/** A new note in the inbox holding just the fact, created only where nothing is. */
async function rememberInInbox(store, scope, rules, overrides, fact, kind) {
  const day = new Date().toISOString().slice(0, 10);
  const slug =
    fact
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "") || "fact";
  const folder = await inboxPath(store, MEMORY_FOLDER);
  for (let attempt = 1; attempt <= MAX_INBOX_ATTEMPTS; attempt += 1) {
    const path = `${folder}/${day}-${slug}${attempt === 1 ? "" : `-${attempt}`}.md`;
    const written = await toolWriteNote(
      store,
      scope,
      rules,
      overrides,
      { path, content: `- ${fact}\n` },
      {
        mustCreate: true,
        record: { action: "remember_fact", details: { fact, kind, count: 1, created: true } },
      },
    );
    if (!written.isError) {
      const etag = /\(etag ([^\s)]+)\)/.exec(textOf(written))?.[1];
      return toolText(`remembered in ${path} (new note in ${folder})${etag ? `\netag: ${etag}` : ""}`);
    }
    const text = textOf(written);
    if (!text.startsWith("that note already exists") && !text.startsWith("conflict")) return written;
  }
  return toolError("conflict: too many inbox notes for this fact today; pass note to add it to one of them");
}

function textOf(result) {
  return result?.content?.[0]?.text || "";
}


const MAX_POSITION_CONTENT = 20000;

function slugifyLesson(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
}

/** Insert a lesson link into a position's MEMORY.md (under ## Notes when present, else at the end), without duplicating. */
function upsertMemoryIndex(body, relPath, summary) {
  if (body.includes(`(${relPath})`)) return { body, added: false };
  const entry = `- [${relPath}](${relPath})${summary ? ` — ${summary}` : ""}`;
  const lines = body.split("\n");
  const notesHeading = lines.findIndex((line) => /^##\s+Notes\s*$/i.test(line.trim()));
  if (notesHeading !== -1) {
    let insertAt = notesHeading + 1;
    while (insertAt < lines.length && !/^##\s+/.test(lines[insertAt])) insertAt += 1;
    while (insertAt > notesHeading + 1 && lines[insertAt - 1].trim() === "") insertAt -= 1;
    lines.splice(insertAt, 0, entry);
    return { body: lines.join("\n") + (body.endsWith("\n") ? "" : "\n"), added: true };
  }
  const separator = body === "" || body.endsWith("\n") ? "" : "\n";
  return { body: `${body}${separator}${entry}\n`, added: true };
}

/**
 * Save a durable position lesson to `organization/positions/<slug>/lessons/<lesson-slug>.md` and index it in
 * `organization/positions/<slug>/MEMORY.md` in one call. All access checks and record signing run through `toolWriteNote`.
 */
async function rememberInPosition(store, scope, rules, overrides, { fact, kind, position, title, slug, content, note, replaces }) {
  if (note !== undefined) {
    return toolError('invalid: omit note when scope is "position" — position lessons are filed under organization/positions/<slug>/lessons/');
  }
  if (replaces !== undefined) {
    return toolError('invalid: replaces is only supported when editing a specific note (omit scope "position" and pass note)');
  }
  if (content !== undefined && (typeof content !== "string" || content.length > MAX_POSITION_CONTENT)) {
    return toolError(`invalid: content must be a string of at most ${MAX_POSITION_CONTENT} characters`);
  }

  const [chart, bound] = await Promise.all([
    readPublishedChart(store),
    boundBotsOf(store).catch(() => []),
  ]);
  if (!Array.isArray(chart.seats) || chart.seats.length === 0) {
    return toolError("permission denied: this workspace has no published org chart, so no position can be resolved");
  }
  const bots = bound.map((each) => each.bot).filter((b) => typeof b === "string" && b.trim() !== "");
  const userId = bots.length === 0 && typeof store?.actor?.userId === "string" ? store.actor.userId : null;
  const mine = seatsHeldBy(chart.seats, { bots, userId });

  let seat = null;
  if (position !== undefined) {
    if (typeof position !== "string" || !position.trim()) return toolError("invalid: position must be a position ID or slug");
    seat = positionByIdOrAlias(mine, position.trim());
    if (!seat) {
      return toolError("permission denied: this connection does not act for that position in the published chart");
    }
  } else if (mine.length === 0) {
    return toolError("permission denied: this connection holds no position in the published chart");
  } else if (mine.length > 1) {
    return toolError(`ambiguous: you hold several positions (${mine.map((s) => s.id).join(", ")}); pass position: "<pos-N or slug>"`);
  } else {
    seat = mine[0];
  }

  const seatFolder = folderOfSeat(seat);
  if (!seatFolder) return toolError("permission denied: position has no folder in the published chart");
  const base = `${POSITIONS_ROOT}/${seatFolder}`;
  const cleanTitle = typeof title === "string" && title.trim() ? title.trim() : "";
  const lessonSlug = slugifyLesson(slug) || slugifyLesson(cleanTitle) || slugifyLesson(fact) || "lesson";
  const relPath = `lessons/${lessonSlug}.md`;
  const lessonPath = `${base}/${relPath}`;
  const heading = cleanTitle || lessonSlug.replace(/-/g, " ");
  const extraBody = typeof content === "string" && content.trim() ? `\n\n${content.trim()}\n` : "";

  let lessonEtag = null;
  let created = false;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const existing = await toolReadNote(store, scope, rules, overrides, lessonPath);
    if (!existing.isError) {
      const opened = await openNote(store, scope, rules, overrides, lessonPath);
      if (opened.error) return opened.error;
      const separator = opened.body === "" || opened.body.endsWith("\n") ? "" : "\n";
      const nextBody = `${opened.body}${separator}- ${fact}\n${extraBody ? extraBody.slice(1) : ""}`;
      const written = await toolWriteNote(
        store,
        scope,
        rules,
        overrides,
        { path: lessonPath, content: nextBody, expected_etag: opened.etag },
        { record: { action: "remember_fact", details: { fact, kind, count: 1, created: false, scope: "position", position: seat.id } } },
      );
      if (written.isError && textOf(written).startsWith("conflict") && attempt === 0) continue;
      if (written.isError) return written;
      lessonEtag = /\(etag ([^\s)]+)\)/.exec(textOf(written))?.[1] ?? null;
      break;
    } else {
      const freshContent = `---\ntitle: ${JSON.stringify(heading)}\n---\n# ${heading}\n\n- ${fact}\n${extraBody}`;
      const written = await toolWriteNote(
        store,
        scope,
        rules,
        overrides,
        { path: lessonPath, content: freshContent },
        {
          mustCreate: true,
          record: { action: "remember_fact", details: { fact, kind, count: 1, created: true, scope: "position", position: seat.id } },
        },
      );
      if (written.isError && (textOf(written).startsWith("that note already exists") || textOf(written).startsWith("conflict")) && attempt === 0) continue;
      if (written.isError) return written;
      lessonEtag = /\(etag ([^\s)]+)\)/.exec(textOf(written))?.[1] ?? null;
      created = true;
      break;
    }
  }

  // Auto-index the lesson in organization/positions/<slug>/MEMORY.md
  const memoryPath = `${base}/MEMORY.md`;
  const summary = cleanTitle || fact;
  let indexed = false;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const existingMem = await toolReadNote(store, scope, rules, overrides, memoryPath);
    if (!existingMem.isError) {
      const opened = await openNote(store, scope, rules, overrides, memoryPath);
      if (opened.error) break;
      const next = upsertMemoryIndex(opened.body, relPath, summary);
      if (!next.added) {
        indexed = true;
        break;
      }
      const written = await toolWriteNote(
        store,
        scope,
        rules,
        overrides,
        { path: memoryPath, content: next.body, expected_etag: opened.etag },
      );
      if (written.isError && textOf(written).startsWith("conflict") && attempt === 0) continue;
      if (!written.isError) indexed = true;
      break;
    } else {
      const freshMem =
        `---\ndescription: Index of this position's knowledge; read first when you take the seat\n---\n\n` +
        `# ${seatFolder} memory\n\n## Notes\n\n- [${relPath}](${relPath}) — ${summary}\n`;
      const written = await toolWriteNote(
        store,
        scope,
        rules,
        overrides,
        { path: memoryPath, content: freshMem },
        { mustCreate: true },
      );
      if (written.isError && (textOf(written).startsWith("that note already exists") || textOf(written).startsWith("conflict")) && attempt === 0) continue;
      if (!written.isError) indexed = true;
      break;
    }
  }

  return toolText(
    `remembered for ${seat.id} in ${lessonPath} (${created ? "created lesson" : "updated lesson"}${indexed ? `, indexed in ${memoryPath}` : ""})` +
      (lessonEtag ? `\netag: ${lessonEtag}` : ""),
  );
}

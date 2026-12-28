/**
 * A page (`<name>.page.md`) rewritten as a plain note (`<name>.md`): the one
 * conversion pass of SUPA-286 ("Merge Markdown pages into notes").
 *
 * Decided: pages become notes (owner, 2026-12-16 and 2026-12-22; Product lead,
 * 2026-12-14, decision 2 of `projects/markdown-pages-merge/brief.md`). A page
 * is already Markdown, so the words, headings, lists, tasks, quotes, tables,
 * code and comment threads are kept byte for byte. Only what a page draws and
 * a note does not is rewritten:
 *
 *  - **Blocks** (```` ```compare ````, ```` ```vote ````, …) become a CSV table
 *    the note reader draws (stacked rows on a phone), with the caption above
 *    it in bold and the settings under it as a list. Steps become a numbered
 *    list. Nothing in an item is lost: every label, every `|` part and every
 *    indented field becomes a cell, and a vote's names stay in a Votes column
 *    with their count, so the group's votes survive the move.
 *  - **The look** goes: `theme`, `accent`, `layout`, `css` and `box` front
 *    matter, and ```` ```css ````, ```` ```layout ```` and ```` ```box ````
 *    fences. A note has one look (decision 2), and a box's script never runs
 *    in a note (decision 3: author HTML only in a script-free frame).
 *  - **The cover** stops being the link's card and becomes the note's first
 *    picture, so a photo header stays a photo.
 *
 * A block this cannot read line for line (a line that is neither an item, a
 * field nor a setting, or a fence that never closes) is kept as it was
 * written, so a conversion never drops a word it did not understand.
 *
 * The original file is never deleted: the pass keeps it under `archive/` with
 * its access rules, and renames the page to its note name so the forwarding
 * ledger sends old links to the note after the same access check.
 */

const { parsePage, isPagePath, PAGE_SUFFIX } = require("./parse.cjs");

/** Front matter a note has no use for: the page's own look (decision 2). `cover` is handled on its own. */
const LOOK_FIELDS = new Set(["theme", "accent", "layout", "css", "box", "cover"]);

/** Fences that are only the page's look or its scripted boxes. */
const DROPPED_FENCES = new Set(["css", "layout", "box"]);

/** The first column's name per kind, and the second's when an item's value has a clear meaning. */
const HEADS = {
  stats: ["Label", "Value"],
  compare: ["Option", "Value"],
  chart: ["Label", "Value"],
  progress: ["Label", "Progress"],
  timeline: ["When", "What"],
  choose: ["Label", "Option"],
  board: ["Column", "Card"],
  people: ["Name", "Role"],
  places: ["Name", "Address"],
  vote: ["Label", "Option"],
  prices: ["Name", "Price"],
  itinerary: ["Time", "Stop"],
  tiers: ["Tier", "Budget"],
  contacts: ["Name", "Role"],
  versus: ["Row", "A"],
};

/** The note name for a page: `plans/dinner.page.md` → `plans/dinner.md`. Null for anything that is not a page. */
function notePathForPage(path) {
  if (!isPagePath(path)) return null;
  return `${path.slice(0, path.length - PAGE_SUFFIX.length)}.md`;
}

/** One CSV cell, always quoted. A page escapes `|` inside an item; a cell does not need to. */
function cell(text) {
  const plain = String(text ?? "").replace(/\\\|/g, "|").replace(/[\r\n]+/g, " ").trim();
  return `"${plain.replace(/"/g, '""')}"`;
}

/** A name the reader sees: `on_the_l` was written `On the L`; a setting key is shown with its first letter up. */
function shown(name) {
  const words = String(name).replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The names in a `votes:` field, as `castVote` writes them. */
function voterNames(text) {
  return String(text)
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "" && !/^(none|-)$/i.test(name));
}

/** Whether every non-blank line of a block was read as an item, a field, a setting or its words. */
function readWhole(block) {
  if (!block.closed) return false;
  return !block.problems.some((problem) => /is not an item/.test(problem.message ?? ""));
}

/** A block as note Markdown, or null to keep it as written. */
function blockAsNote(source, block) {
  if (!readWhole(block)) return null;
  const out = [];
  if (block.title) out.push(`**${block.title}**`, "");
  const words = (block.words ?? []).map((run) => run.text ?? "").join("").trim();
  if (words) out.push(words, "");

  if (block.kind === "steps") {
    block.items.forEach((item, i) => {
      const parts = item.parts.map((part) => part.text.trim()).filter(Boolean);
      const head = item.label ? `**${item.label.text.trim()}**: ` : "";
      const fields = item.fields.map((field) => `${field.name}: ${field.value.text.trim()}`);
      out.push(`${i + 1}. ${head}${[...parts, ...fields].join(" · ")}`);
    });
  } else if (block.items.length > 0) {
    const heads = HEADS[block.kind] ?? ["Label", "Value"];
    const labelled = block.items.some((item) => item.label !== null);
    const partCount = Math.max(...block.items.map((item) => item.parts.length));
    const fieldNames = [];
    for (const item of block.items) {
      for (const field of item.fields) if (!fieldNames.some((f) => f.key === field.key)) fieldNames.push({ key: field.key, name: field.name });
    }
    const votes = fieldNames.some((f) => f.key === "votes");
    const header = [];
    if (labelled) header.push(heads[0]);
    for (let p = 0; p < partCount; p++) {
      if (block.kind === "versus" && block.settings.a && block.settings.b && p < 2) header.push(p === 0 ? block.settings.a.value : block.settings.b.value);
      else if (p === 0) header.push(labelled ? heads[1] : heads[1] === "Option" ? "Option" : "Item");
      else header.push(p === 1 ? "Detail" : `Detail ${p}`);
    }
    for (const field of fieldNames) header.push(field.key === "votes" ? "Votes" : shown(field.name));
    if (votes) header.push("Count");
    const rows = [header.map(cell).join(",")];
    for (const item of block.items) {
      const row = [];
      if (labelled) row.push(item.label ? item.label.text : "");
      for (let p = 0; p < partCount; p++) row.push(item.parts[p] ? item.parts[p].text : "");
      for (const name of fieldNames) {
        const values = item.fields
          .filter((field) => field.key === name.key)
          .map((field) => (field.key === "votes" ? voterNames(field.value.text).join(", ") : field.value.text.trim()));
        row.push(values.join("; "));
      }
      if (votes) {
        const field = item.fields.find((f) => f.key === "votes");
        row.push(String(field ? voterNames(field.value.text).length : 0));
      }
      rows.push(row.map(cell).join(","));
    }
    out.push("```csv", ...rows, "```");
  }

  const settings = Object.entries(block.settings)
    .filter(([key, setting]) => setting.value.trim() !== "" && key !== "map" && !(block.kind === "versus" && (key === "a" || key === "b")))
    .map(([key, setting]) => `- ${shown(key)}: ${setting.value.trim()}`);
  if (settings.length > 0) out.push("", ...settings);
  return out.join("\n");
}

/**
 * Front matter without the look, and the cover it held. The block is
 * rewritten line by line so nested YAML under a kept key stays as written;
 * lines indented under a dropped key go with it.
 */
function frontMatterAsNote(source, bodyStart) {
  if (bodyStart === 0) return { text: "", cover: null, dropped: [] };
  const lines = source.slice(0, bodyStart).split("\n");
  const kept = [];
  const dropped = [];
  let cover = null;
  let dropping = false;
  for (const line of lines) {
    const top = /^([A-Za-z][\w-]*)[ \t]*:[ \t]*(.*)$/.exec(line);
    if (top) {
      const key = top[1].toLowerCase();
      // The page design skill's stamp says who read which guide before writing a page: a note has no use for it.
      dropping = LOOK_FIELDS.has(key) || (key === "skill" && /^["']?pages-[0-9a-f]+["']?$/i.test(top[2].trim()));
      if (key === "cover") cover = top[2].trim().replace(/^(["'])(.*)\1$/, "$2") || null;
      if (dropping) {
        dropped.push(key);
        continue;
      }
    } else if (dropping && /^[ \t]+\S/.test(line)) continue;
    else dropping = false;
    kept.push(line);
  }
  return { text: kept.join("\n"), cover, dropped };
}

/** The note's first picture from a cover: an image file beside the note, or a web address. */
function coverLine(cover, title) {
  if (cover === null || /^(none|false|no)$/i.test(cover)) return null;
  if (/[\s()<>]/.test(cover) || /^(javascript|data|vbscript):/i.test(cover)) return null;
  const alt = String(title || "Cover").replace(/[[\]\r\n]/g, " ").trim();
  return `![${alt}](${cover})`;
}

/**
 * The note a page becomes, and what the conversion did:
 * `{ text, converted: [kind…], kept: [kind…], dropped: [what…] }`.
 * `kept` lists blocks left as written because they could not be read whole.
 */
function pageToNote(source) {
  const text = String(source ?? "");
  const page = parsePage(text);
  const front = frontMatterAsNote(text, page.bodyStart);
  const converted = [];
  const kept = [];
  const dropped = [...front.dropped];
  let body = "";
  let at = page.bodyStart;
  for (const node of page.nodes) {
    let replacement;
    if (node.type === "block") {
      replacement = blockAsNote(text, node);
      if (replacement === null) kept.push(node.kind);
      else converted.push(node.kind);
    } else if (DROPPED_FENCES.has(node.type)) {
      dropped.push(`${node.type} fence`);
      replacement = "";
    } else continue;
    if (replacement === null) continue;
    body += text.slice(at, node.from) + replacement;
    // A dropped fence takes its line break with it, so it leaves no line of its own.
    at = replacement === "" && text[node.to] === "\n" ? node.to + 1 : node.to;
    // …nor a second empty line where it stood between two others.
    if (replacement === "") while (body.endsWith("\n\n") && text[at] === "\n") at += 1;
  }
  body += text.slice(at);
  const cover = coverLine(front.cover, page.title);
  if (cover !== null) body = `\n${cover}\n${body.startsWith("\n") ? "" : "\n"}${body}`;
  return { text: front.text + body, converted, kept, dropped };
}

module.exports = { pageToNote, notePathForPage, LOOK_FIELDS };

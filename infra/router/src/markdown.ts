/**
 * The markdown the public pages are written in, as HTML. A small subset: the
 * headings, lists, fences, tables and paragraphs these pages use, with code,
 * bold and links inside a line. Everything else is text, and is escaped.
 */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Inline marks used in these guides: code, bold, and links. Anything else is text. */
function inline(source: string): string {
  const parts: string[] = [];
  const pattern = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    const start = match.index ?? 0;
    parts.push(escapeHtml(source.slice(cursor, start)));
    if (match[1] !== undefined) parts.push(`<code>${escapeHtml(match[1])}</code>`);
    else if (match[2] !== undefined) parts.push(`<strong>${escapeHtml(match[2])}</strong>`);
    else parts.push(link(match[3] ?? "", match[4] ?? ""));
    cursor = start + match[0].length;
  }
  parts.push(escapeHtml(source.slice(cursor)));
  return parts.join("");
}

function link(label: string, href: string): string {
  const safe = /^(https:\/\/|\/)/.test(href) ? href : "";
  if (safe === "") return escapeHtml(label);
  return `<a href="${escapeHtml(safe)}">${escapeHtml(label)}</a>`;
}

/** `## Get the app` → `get-the-app`: where "In this guide" jumps to. */
export function headingId(text: string): string {
  return text
    .replace(/[`*]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** One row of a table, `| a | b |`, as its cells' words. */
function cells(line: string): string[] {
  return line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
}

/**
 * A list's items from `start`. An item's own further blocks are the lines
 * under it that are indented by two spaces or more.
 */
function listItems(lines: readonly string[], start: number, marker: RegExp): { html: string; next: number } {
  const items: string[] = [];
  let i = start;
  while (i < lines.length && marker.test(lines[i] ?? "")) {
    const first = inline((lines[i] ?? "").replace(marker, ""));
    const under: string[] = [];
    i += 1;
    while (i < lines.length && (/^ {2,}\S/.test(lines[i] ?? "") || ((lines[i] ?? "") === "" && /^ {2,}\S/.test(lines[i + 1] ?? "")))) {
      under.push((lines[i] ?? "").replace(/^ {1,3}/, ""));
      i += 1;
    }
    items.push(`<li>${first}${under.length === 0 ? "" : markdownToHtml(under.join("\n"))}</li>`);
  }
  return { html: items.join(""), next: i };
}

/** `text` fences are words to say to an assistant, set in the reading face rather than as code. */
export function markdownToHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    if (line.startsWith("```")) {
      const buf: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").startsWith("```")) {
        buf.push(lines[i] ?? "");
        i += 1;
      }
      i += 1;
      out.push(`<div class="code${line === "```text" ? " say" : ""}"><pre><code>${escapeHtml(buf.join("\n"))}</code></pre></div>`);
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      const id = level === 2 ? ` id="${headingId(heading[2]!)}"` : "";
      out.push(`<h${level}${id}>${inline(heading[2]!)}</h${level}>`);
      i += 1;
      continue;
    }
    const bullet = /^- /.test(line);
    if (bullet || /^\d+\. /.test(line)) {
      const { html, next } = listItems(lines, i, bullet ? /^- / : /^\d+\. /);
      out.push(bullet ? `<ul>${html}</ul>` : `<ol>${html}</ol>`);
      i = next;
      continue;
    }
    if (line.startsWith("|") && /^\|[\s|:-]+$/.test(lines[i + 1] ?? "")) {
      const rows: string[] = [];
      const head = cells(line).map((cell) => `<th>${inline(cell)}</th>`).join("");
      i += 2;
      while ((lines[i] ?? "").startsWith("|")) {
        rows.push(`<tr>${cells(lines[i] ?? "").map((cell) => `<td>${inline(cell)}</td>`).join("")}</tr>`);
        i += 1;
      }
      out.push(`<table><thead><tr>${head}</tr></thead><tbody>${rows.join("")}</tbody></table>`);
      continue;
    }
    const buf: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? "").trim() !== "" &&
      !/^(#{1,3}\s|```|- |\d+\. )/.test(lines[i] ?? "")
    ) {
      buf.push(lines[i] ?? "");
      i += 1;
    }
    out.push(`<p>${inline(buf.join(" "))}</p>`);
  }
  return out.join("\n");
}


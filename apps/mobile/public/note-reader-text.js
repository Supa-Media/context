/*
  The note reader's text: a note's Markdown drawn as the app's editor draws it, line for line.

  The editor (`features/console/files/livePreview.ts`) is CodeMirror over the note's own source, so every line of the
  file is one block. What stands between two blocks is decided by what they are (`livePreview/rhythm.ts`): the blank
  line is drawn as tall as the gap should be, and a list item hangs from its own marker. This draws the same blocks at
  the same sizes, so when the editor takes over, no line moves. Its look is `note-reader-page.js`.

  Every piece of the note is escaped; no HTML in a note reaches the page.

  Plain, dependency-free and not built. `infra/router/src/noteReaderText.test.ts` runs it.
*/
/* global window */
/* eslint-disable no-control-regex -- \u0000 is a placeholder and a guard here, never a note's own text */
(function () {
  "use strict";

  var COMMENT_MARKER = /<!--\/?c:[A-Za-z0-9_-]+-->/g;

  function escapeHtml(text) {
    return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  /** A link target allowed through: http(s), mailto, or a relative address with no scheme. */
  function safeHref(href) {
    var h = String(href).trim();
    // A control character before a scheme is dropped by the browser, so `\u0001javascript:` would run.
    if (/[\u0000-\u001f\u007f]/.test(h)) return null;
    if (/^(https?:|mailto:)/i.test(h)) return h;
    if (/^[a-z][a-z0-9+.-]*:/i.test(h) || /^\/\//.test(h)) return null;
    return h;
  }

  function span(name, html) {
    return '<span class="nr-' + name + '">' + html + "</span>";
  }

  /** Bold, italic and the rest, over text that is already escaped. */
  function marks(html) {
    return html
      .replace(/\*\*(?=\S)(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^\w])__(?=\S)(.+?)__(?!\w)/g, "$1<strong>$2</strong>")
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
      .replace(/(^|[^\w])_([^_\s][^_]*)_(?!\w)/g, "$1<em>$2</em>")
      .replace(/~~([^~]+)~~/g, "<del>$1</del>")
      .replace(/==(?=\S)([^=]+)==/g, "<mark>$1</mark>");
  }

  /** The name a `[[link]]` shows: its alias, else the last part of its path. */
  function wikiName(target, alias) {
    if (alias) return alias;
    return target.split("/").pop() || target;
  }

  /** Inline Markdown, escaped first: code and links are set aside so no later rule reaches inside them. */
  function inline(raw) {
    var held = [];
    function hold(html) {
      held.push(html);
      return "\u0000" + (held.length - 1) + "\u0000";
    }
    function link(label, href) {
      var words = marks(escapeHtml(label));
      var safe = safeHref(href);
      return hold(safe === null ? words : '<a href="' + escapeHtml(safe) + '" rel="noopener noreferrer" target="_blank">' + words + "</a>");
    }
    var text = String(raw).replace(/\u0000/g, "").replace(COMMENT_MARKER, "");
    text = text.replace(/`([^`]+)`/g, function (_, code) { return hold("<code>" + escapeHtml(code) + "</code>"); });
    text = text.replace(/\\([!-/:-@[-`{-~])/g, function (_, character) { return hold(escapeHtml(character)); });
    text = text.replace(/(!?)\[\[([^[\]|]+)(?:\|([^[\]]*))?\]\]/g, function (whole, embed, target, alias) {
      return hold(embed ? escapeHtml(whole) : span("wiki", escapeHtml(wikiName(target, alias))));
    });
    text = text.replace(/\[\^([^\]\s]+)\]/g, function (_, mark) { return hold(span("foot", escapeHtml(mark))); });
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_, label, href) { return link(label, href); });
    text = text.replace(/https?:\/\/[^\s<>)\]]*[^\s<>)\].,;:!?'"]/g, function (url) { return url.indexOf("\u0000") === -1 ? link(url, url) : url; });
    text = text.replace(/(^|\s)#([A-Za-z][\w/-]*)/g, function (_, before, tag) { return before + hold(span("tag", "#" + escapeHtml(tag))); });
    text = marks(escapeHtml(text)).replace(/&lt;u&gt;(.*?)&lt;\/u&gt;/g, "<u>$1</u>");
    // What was set aside goes back; a link's words may hold a piece of code of their own.
    function restore(html) {
      return html.replace(/\u0000(\d+)\u0000/g, function (_, i) { return restore(held[Number(i)]); });
    }
    return restore(text);
  }

  /** `{ front, body }`: the front matter block's lines and everything after it, blank lines under it included in neither. */
  function split(markdown) {
    var text = String(markdown).replace(/\r\n/g, "\n");
    if (text.indexOf("---") !== 0) return { front: [], body: text };
    var end = text.indexOf("\n---", 3);
    if (end === -1) return { front: [], body: text };
    var after = text.indexOf("\n", end + 1);
    return {
      front: text.slice(0, end).split("\n").slice(1),
      body: after === -1 ? "" : text.slice(after + 1).replace(/^(?:[ \t]*\n)+/, ""),
    };
  }

  /** Every `key: value` line of the front matter, as the Properties row counts them (`frontmatter.ts`, `properties`). */
  function properties(front) {
    return front.reduce(function (found, line) {
      var trimmed = line.trim();
      var colon = trimmed.indexOf(":");
      if (trimmed.indexOf("---") === 0 || colon < 1) return found;
      return found.concat({ key: trimmed.slice(0, colon).trim(), value: trimmed.slice(colon + 1).trim().replace(/^(["'])(.*)\1$/, "$2") });
    }, []);
  }

  /** A top-level property as its values, a block list and an inline one included (`apps/mcp/src/lists/properties.js`). */
  function values(front, key) {
    function plain(raw) {
      var value = raw.trim().replace(/\s+#.*$/, "");
      return /^(["']).*\1$/.test(value) && value.length > 1 ? value.slice(1, -1) : value;
    }
    var found = [];
    var open = false;
    front.forEach(function (line) {
      var item = /^\s*-\s+(.*)$/.exec(line);
      if (item && open) { found.push(plain(item[1])); return; }
      if (/^\s/.test(line) || line.trim() === "" || line.charAt(0) === "#") return;
      var keyed = /^([^:#\s][^:]*?)\s*:(?:\s+(.*))?$/.exec(line);
      open = false;
      if (!keyed || keyed[1] !== key) return;
      var raw = (keyed[2] || "").trim();
      open = raw === "";
      found = open ? [] : /^\[.*\]$/.test(raw) ? raw.slice(1, -1).split(",").map(plain) : [plain(raw)];
    });
    return found.filter(function (value) { return value !== ""; });
  }

  var FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w-]*)/;
  var ITEM = /^(\s*)([-*+]|\d+[.)])(\s+)(.*)$/;
  var TASK = /^\[([ xX])\](?:\s+|$)(.*)$/;
  var IMAGES = /^\s*(?:!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\)\s*)+\s*$/;
  var RULE = /^\s{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;
  /** What starts a block of its own right under a list item, instead of carrying its words on. */
  var STARTS = /^\s{0,3}(?:#{1,6}\s|`{3}|~{3}|>|(?:-\s*){3,}$|(?:\*\s*){3,}$|(?:_\s*){3,}$)/;
  /** Fences the app draws as something else, whose size is not known here: their room is held, never their source. */
  var DRAWN = /^(html-preview|html-block|mermaid|form|list|csv|cast|join)$/;

  /** One line of the page. `hang` is where a list item's words start, and how much of that its marker takes. */
  function line(html, name, hang) {
    return { html: html, name: name || "", hang: hang || null, item: false, blank: false, whole: false };
  }

  /** Something that is not a line: a table, and what stands for a picture or a drawing. */
  function whole(html) {
    var out = line(html);
    out.whole = true;
    return out;
  }

  function lineHtml(each) {
    if (each.whole) return each.html;
    var names = ("nr-l " + each.name).trim().split(/\s+/).map(function (name, i) { return i === 0 ? name : "nr-" + name; });
    return '<div class="' + names.join(" ") + '"' + (each.hang ? ' data-hang="' + each.hang.join(" ") + '"' : "") + ">" + each.html + "</div>";
  }

  function cells(row) {
    return row.trim().replace(/\\\|/g, "\u0000").replace(/^\|/, "").replace(/\|$/, "").split("|").map(function (cell) {
      return cell.trim().replace(/\u0000/g, "|");
    });
  }

  function isTable(lines, at) {
    return lines[at].indexOf("|") !== -1 && at + 1 < lines.length && lines[at + 1].indexOf("|") !== -1 && /^[\s|:-]*-[\s|:-]*$/.test(lines[at + 1]);
  }

  /**
   * A pipe table as the editor's grid (`livePreview/tableWidget.ts`), with the handles' room held where the note can
   * be written. A cell carries its column's name, which a phone draws beside it.
   */
  function table(rows, writable) {
    var header = cells(rows[0]);
    var align = cells(rows[1]).map(function (rule) {
      return /:$/.test(rule) ? (/^:/.test(rule) ? "center" : "right") : "";
    });
    var body = rows.slice(2).map(cells);
    var words = function (cell) { return String(cell || "").replace(/[*_`~=[\]]/g, "").trim(); };
    var isShort = [header].concat(body).every(function (row) { return row.slice(1).every(function (cell) { return words(cell).length <= 14; }); });
    header.forEach(function (_, i) {
      if (align[i] || i === 0 || body.length === 0) return;
      // A column of figures sits at the right without being told (`tableCsvView.ts`).
      var filled = body.map(function (row) { return words(row[i]); }).filter(Boolean);
      if (filled.length > 0 && filled.every(function (cell) { return /^[-+]?[$€£]?[\d,]*\.?\d+%?$/.test(cell); })) align[i] = "right";
    });
    function row(tag, each) {
      return "<tr>" + (writable ? "<" + tag + ' class="nr-gutter"></' + tag + ">" : "") + header.map(function (name, i) {
        return "<" + tag + (align[i] ? ' class="nr-' + align[i] + '"' : "") + (tag === "td" && i > 0 ? ' data-label="' + escapeHtml(words(name)) + '"' : "") + ">" + inline(each[i] || "") + "</" + tag + ">";
      }).join("") + "</tr>";
    }
    return '<div class="nr-grid' + (writable ? " nr-live" : "") + (isShort ? " nr-short" : "") + '"><table><thead>' +
      (writable ? '<tr class="nr-strip"><th colspan="' + (header.length + 1) + '"></th></tr>' : "") + row("th", header) + "</thead><tbody>" +
      body.map(function (each) { return row("td", each); }).join("") + '</tbody></table><div class="nr-gridcap"></div></div>';
  }

  function capital(word) {
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  }

  function quote(lines) {
    var words = lines.map(function (each) { return each.replace(/^\s{0,3}>\s?/, ""); });
    var callout = /^\[!([^\]\s]+)\][+-]?\s*(.*)$/.exec(words[0]);
    if (!callout) return words.map(function (each) { return line("<span>" + inline(each) + "</span>", "quote"); });
    return words.map(function (each, i) {
      var name = "callout" + (i === 0 ? " first" : "") + (i === words.length - 1 ? " last" : "");
      return line(i > 0 ? inline(each) : callout[2] === "" ? escapeHtml(capital(callout[1])) : inline(callout[2]), name);
    });
  }

  /** The heights a gap may have and what asks for which: `livePreview/rhythm.ts`, rule for rule. */
  function above(name) {
    if (name === "H1" || name === "H2") return 32;
    if (/^H/.test(name) || name === "Quote" || name === "Rule") return 24;
    return name === "Table" ? 8 : 16;
  }
  function below(name) {
    if (name === "H1" || name === "H2") return 16;
    if (/^H/.test(name)) return 8;
    if (name === "Quote" || name === "Rule") return 24;
    return name === "Table" ? 8 : 16;
  }
  function gapBetween(before, after) {
    if (after === "Table" || before === "Table") {
      var other = before === "Table" ? above(after) : below(before);
      return other === 16 ? 8 : other;
    }
    if (/^H/.test(before) && !/^H/.test(after) && above(after) === 16) return below(before);
    return Math.max(below(before), above(after));
  }

  /** Draw the first blank line between two blocks at its gap's height, or give the second one that much air. */
  function space(out, blocks, titled) {
    blocks.forEach(function (block, i) {
      if (i > 0) {
        var before = blocks[i - 1];
        var underTitle = titled && i === 1;
        var gap = underTitle ? 16 : gapBetween(before.name, block.name);
        if (block.from > before.to + 1) out[before.to + 1].name = "gap-" + gap;
        else if (!underTitle && block.name !== "Quote") out[block.from].name += " space-" + gap;
      }
      if (block.name !== "Bullets" && block.name !== "Numbers") return;
      for (var at = block.from + 1; at <= block.to; at += 1) {
        if (out[at].item && !out[at - 1].blank) out[at].name += " space-8";
        else if (out[at].blank && !out[at - 1].blank) out[at].name = "gap-8";
      }
    });
  }

  /**
   * The note's body as the editor's blocks. `under` is drawn right under the title when the body's first words are
   * one, else before everything, where the editor keeps the details line (`liveEditorWeb/propertySlot.ts`).
   */
  function textHtml(body, options) {
    var writable = !!(options && options.writable);
    var under = (options && options.under) || "";
    var lines = String(body).split("\n");
    var out = [];
    var blocks = [];
    /** The list items the next line may belong to, outermost first: where its text starts in the file and on the page. */
    var open = [];
    var titled = false;
    var i = 0;
    function add(name, drawn) {
      blocks.push({ name: name, from: out.length, to: out.length + drawn.length - 1 });
      Array.prototype.push.apply(out, drawn);
      open = [];
    }
    /** Into the block before, which the line before is the end of. */
    function carry(drawn) {
      out.push(drawn);
      blocks[blocks.length - 1].to = out.length - 1;
    }
    while (i < lines.length) {
      var source = lines[i];
      var afterBlank = out.length === 0 || out[out.length - 1].blank;
      if (source.trim() === "") {
        var blank = line("");
        blank.blank = true;
        out.push(blank);
        i += 1;
        continue;
      }
      var lead = /^\s*/.exec(source)[0].replace(/\t/g, "    ").length;
      if (open.length > 0) {
        var item = ITEM.exec(source);
        var deep = open.filter(function (each) { return each.text <= lead; });
        var sibling = item && deep.length === 0 && open[0].numbered === /\d/.test(item[2]);
        if (item && (deep.length > 0 || sibling)) {
          open = deep;
          carry(listItem(item, open));
          i += 1;
          continue;
        }
        // A line with no indent of its own has left the item above it (`livePreview/listUnderTextGrammar.ts`).
        var left = lead <= (deep.length > 0 ? deep[deep.length - 1].text : 0);
        if (!item && (deep.length > 0 || (!left && !afterBlank && !STARTS.test(source) && !isTable(lines, i)))) {
          if (afterBlank || left) open = deep;
          var at = open[open.length - 1].at;
          carry(line(escapeHtml(/^\s*/.exec(source)[0]) + inline(source.trim()), "", [at, lead / 4 + "em"]));
          i += 1;
          continue;
        }
        open = [];
      }
      var heading = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(source);
      if (heading) {
        var level = heading[1].length;
        titled = titled || (level === 1 && blocks.length === 0);
        add("H" + level, [line(span("h" + level, inline(heading[2])), level === 1 ? "balance" : "")]);
        i += 1;
        continue;
      }
      var fence = FENCE.exec(source);
      if (fence) {
        var code = [];
        i += 1;
        while (i < lines.length && lines[i].trim().indexOf(fence[1]) !== 0) { code.push(lines[i]); i += 1; }
        var closed = i < lines.length;
        i += 1;
        if (DRAWN.test(fence[2])) { add("Code", [whole('<div class="nr-l nr-drawn"></div>')]); continue; }
        add("Code", [line(fence[2] === "" ? "" : "<span>" + escapeHtml(fence[2]) + "</span>", "fence head")].concat(
          code.map(function (each, k) { return line(each === "" ? "" : span("code", escapeHtml(each)), "fence" + (!closed && k === code.length - 1 ? " end" : "")); }),
          closed ? [line("", "fence head end")] : []));
        continue;
      }
      if (isTable(lines, i)) {
        var rows = [];
        while (i < lines.length && lines[i].indexOf("|") !== -1) { rows.push(lines[i]); i += 1; }
        add("Table", [whole(table(rows, writable))]);
        continue;
      }
      if (/^\s{0,3}>/.test(source)) {
        var quoted = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])) { quoted.push(lines[i]); i += 1; }
        add("Quote", quote(quoted));
        continue;
      }
      i += 1;
      if (IMAGES.test(source)) { add("Text", [whole('<div class="nr-l nr-image"></div>')]); continue; }
      if (RULE.test(source)) { add("Rule", [line("", "hr")]); continue; }
      var first = ITEM.exec(source);
      if (first) {
        add(/\d/.test(first[2]) ? "Numbers" : "Bullets", [listItem(first, [])]);
        open = [first.opened];
        continue;
      }
      var answer = /^\[\^([^\]\s]+)\]:(.*)$/.exec(source);
      var words = answer ? line(span("foot", escapeHtml(answer[1])) + inline(answer[2]), "answer") : line(inline(source));
      if (!afterBlank && blocks.length > 0 && blocks[blocks.length - 1].name === "Text") carry(words);
      else add("Text", [words]);
    }

    /** One item's first line, hung from its marker, and itself put on `parents` for what follows. */
    function listItem(item, parents) {
      var numbered = /\d/.test(item[2]);
      var task = TASK.exec(item[4]);
      // The markers' own widths (`livePreview/lists.ts`): 24 a level, 8 more for each digit past the first, 28 for a box.
      var step = numbered ? 24 + Math.max(0, item[2].length - 2) * 8 : task ? 0 : 24;
      var marker = step + (task ? 28 : 0);
      var outer = parents.length === 0 ? 0 : parents[parents.length - 1].at;
      var lead = item[1].replace(/\t/g, "    ").length;
      item.opened = { text: lead + item[2].length + Math.min(item[3].length, 4), at: outer + marker, numbered: numbered };
      if (parents === open) open.push(item.opened);
      var words = task ? (task[1] === " " ? inline(task[2]) : span("done", inline(task[2]))) : inline(item[4]);
      var drawn = line((numbered ? '<span class="nr-number" data-width="' + step + '">' + item[2] + " </span>" : task ? "" : span("bullet", lead > 0 ? "\u25e6" : "\u2022")) +
        (task ? span("task" + (task[1] === " " ? "" : " nr-on"), "<i></i>") : "") + words, "", [outer + marker, marker + "px"]);
      drawn.item = true;
      return drawn;
    }

    space(out, blocks, titled);
    // With no title in the text the details open it, spaced for a name drawn above (`propertySlot.ts`).
    var title = titled ? blocks[0].to : -1;
    return (titled || under === "" ? "" : '<div class="nr-untitled">' + under + "</div>") + out.map(function (each, k) { return lineHtml(each) + (k === title ? under : ""); }).join("");
  }

  /** The body's first `# Heading` outside any fence, and whether the body opens with it, or `null` (`frontmatter.ts`, `scanFirstHeading`). */
  function firstHeading(body) {
    var inFence = false;
    var lines = String(body).split("\n");
    for (var i = 0; i < lines.length; i += 1) {
      if (/^\s*(?:`{3,}|~{3,})/.test(lines[i])) { inFence = !inFence; continue; }
      var match = inFence ? null : /^\s*#(?:\s+(.*))?$/.exec(lines[i]);
      var text = match ? (match[1] || "").replace(COMMENT_MARKER, "").replace(/\s+#+\s*$/, "").trim() : "";
      if (text !== "") return { text: text, opens: lines.slice(0, i).join("").trim() === "" };
    }
    return null;
  }

  var api = { escapeHtml: escapeHtml, inline: inline, split: split, properties: properties, values: values, textHtml: textHtml, firstHeading: firstHeading };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  else window.__noteReaderText = api;
})();

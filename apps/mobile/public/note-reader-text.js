/*
  The note reader's text: a note's Markdown drawn as the app's editor draws it, line for line.

  The editor (`features/console/files/livePreview.ts`) is CodeMirror over the note's own source, so every line of the
  file is one block, a blank line keeps its height, and a list item hangs from its own marker. This draws the same
  blocks at the same sizes, so when the editor takes over, no line moves. Its look is `note-reader-page.js`.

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

  var FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w-]*)/;
  var ITEM = /^(\s*)([-*+]|\d+[.)])(\s+)(.*)$/;
  var TASK = /^\[([ xX])\](?:\s+|$)(.*)$/;
  var IMAGES = /^\s*(?:!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\)\s*)+\s*$/;
  /** Fences the app draws as something else, whose size is not known here: their room is held, never their source. */
  var DRAWN = /^(html-preview|mermaid|form|list|csv|cast|join)$/;

  function block(name, html) {
    return '<div class="nr-l' + (name ? " nr-" + name : "") + '">' + html + "</div>";
  }

  /** A line that hangs `columns` characters from its marker; `note-reader-page.js` sets the indent. */
  function hanging(columns, html) {
    return '<div class="nr-l" data-columns="' + columns + '">' + html + "</div>";
  }

  function cells(line) {
    return line.trim().replace(/\\\|/g, "\u0000").replace(/^\|/, "").replace(/\|$/, "").split("|").map(function (cell) {
      return cell.trim().replace(/\u0000/g, "|");
    });
  }

  function isTable(lines, at) {
    return lines[at].indexOf("|") !== -1 && at + 1 < lines.length && lines[at + 1].indexOf("|") !== -1 && /^[\s|:-]*-[\s|:-]*$/.test(lines[at + 1]);
  }

  /** A pipe table as the editor's grid, with the handles' room held where the note can be written. */
  function table(rows, writable) {
    var header = cells(rows[0]);
    var align = cells(rows[1]).map(function (rule) {
      return /:$/.test(rule) ? (/^:/.test(rule) ? "center" : "right") : "";
    });
    function row(tag, values) {
      return "<tr>" + (writable ? "<" + tag + ' class="nr-gutter"></' + tag + ">" : "") + header.map(function (_, i) {
        return "<" + tag + (align[i] ? ' class="nr-' + align[i] + '"' : "") + ">" + inline(values[i] || "") + "</" + tag + ">";
      }).join("") + "</tr>";
    }
    var body = rows.slice(2);
    return '<div class="nr-grid' + (writable ? " nr-live" : "") + '"><div class="nr-gridframe"><table>' +
      (writable ? '<tr class="nr-strip"><th colspan="' + (header.length + 1) + '"></th></tr>' : "") +
      row("th", header) + body.map(function (line) { return row("td", cells(line)); }).join("") +
      '</table></div><div class="nr-gridcap"></div></div>';
  }

  function capital(word) {
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  }

  function quote(lines) {
    var words = lines.map(function (line) { return line.replace(/^\s{0,3}>\s?/, ""); });
    var callout = /^\[!([\w-]+)\][+-]?\s*(.*)$/.exec(words[0]);
    if (!callout) return words.map(function (line) { return block("quote", "<span>" + inline(line) + "</span>"); }).join("");
    return words.map(function (line, i) {
      var name = "callout" + (i === 0 ? " nr-first" : "") + (i === words.length - 1 ? " nr-last" : "");
      if (i > 0) return block(name, inline(line));
      return block(name, callout[2] === "" ? "<b><i></i>" + escapeHtml(capital(callout[1])) + "</b>" : span("badge", "<i></i>" + escapeHtml(capital(callout[1])) + "<s>\u00b7</s>") + "<b>" + inline(callout[2]) + "</b>");
    }).join("");
  }

  /**
   * The note's body as the editor's blocks. `under` is drawn right under the title when the body's first words are
   * one, else before everything, where the editor keeps the property chips.
   */
  function textHtml(body, options) {
    var writable = !!(options && options.writable);
    var under = (options && options.under) || "";
    var lines = String(body).split("\n");
    var out = [];
    var titled = false;
    var columns = 0;
    var i = 0;
    while (i < lines.length) {
      var line = lines[i];
      if (line.trim() === "") { out.push(block("", "")); columns = 0; i += 1; continue; }
      var heading = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
      if (heading) {
        out.push(block("", span("h" + heading[1].length, inline(heading[2]))));
        if (heading[1].length === 1 && !titled && out.length === 1 + blanks(lines, i)) { out.push(under); titled = true; }
        columns = 0;
        i += 1;
        continue;
      }
      var fence = FENCE.exec(line);
      if (fence) {
        var code = [];
        i += 1;
        while (i < lines.length && lines[i].trim().indexOf(fence[1]) !== 0) { code.push(lines[i]); i += 1; }
        i += 1;
        out.push(DRAWN.test(fence[2])
          ? block("drawn", "")
          : (fence[2] === "" ? "" : block("", span("code", escapeHtml(fence[2])))) + code.map(function (each) { return block("", each === "" ? "" : span("code", escapeHtml(each))); }).join(""));
        columns = 0;
        continue;
      }
      if (isTable(lines, i)) {
        var rows = [];
        while (i < lines.length && lines[i].indexOf("|") !== -1) { rows.push(lines[i]); i += 1; }
        out.push(table(rows, writable));
        columns = 0;
        continue;
      }
      if (/^\s{0,3}>/.test(line)) {
        var quoted = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])) { quoted.push(lines[i]); i += 1; }
        out.push(quote(quoted));
        columns = 0;
        continue;
      }
      i += 1;
      if (IMAGES.test(line)) { out.push(block("image", "")); columns = 0; continue; }
      if (/^\s{0,3}(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push(block("", span("rule", escapeHtml(line)))); columns = 0; continue; }
      var item = ITEM.exec(line);
      if (item) {
        var indent = item[1].replace(/\t/g, "    ");
        var bullet = /^[-*+]$/.test(item[2]);
        var task = TASK.exec(item[4]);
        columns = indent.length + (task && bullet ? 4 : item[2].length + 1 + (task ? 4 : 0));
        var box = task ? span("task" + (task[1] === " " ? "" : " nr-on"), "<i></i>") : "";
        var words = task ? (task[1] === " " ? inline(task[2]) : span("done", inline(task[2]))) : inline(item[4]);
        out.push(hanging(columns, indent + (bullet ? (task ? "" : span("bullet", "\u2022")) : span("mark", item[2]) + " ") + box + words));
        continue;
      }
      out.push(columns > 0 ? hanging(columns, inline(line)) : block("", inline(line)));
    }
    // The app's row stands under the title. With no title it opens the note, but not after hidden front matter, whose
    // block takes its place (`propertySlot.ts`).
    return (titled || (options && options.hidden) ? "" : under) + out.join("");
  }

  /** How many of the lines before `at` are blank: all of them, when the line at `at` is the note's first words. */
  function blanks(lines, at) {
    var count = 0;
    while (count < at && lines[count].trim() === "") count += 1;
    return count;
  }

  /** The text of the body's first `# Heading`, outside any fence, or `null` (`frontmatter.ts`, `firstHeading`). */
  function firstHeading(body) {
    var inFence = false;
    var lines = String(body).split("\n");
    for (var i = 0; i < lines.length; i += 1) {
      if (/^\s*(?:`{3,}|~{3,})/.test(lines[i])) { inFence = !inFence; continue; }
      var match = inFence ? null : /^\s*#(?:\s+(.*))?$/.exec(lines[i]);
      var text = match ? (match[1] || "").replace(COMMENT_MARKER, "").replace(/\s+#+\s*$/, "").trim() : "";
      if (text !== "") return text;
    }
    return null;
  }

  var api = { escapeHtml: escapeHtml, inline: inline, split: split, properties: properties, textHtml: textHtml, firstHeading: firstHeading };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  else window.__noteReaderText = api;
})();

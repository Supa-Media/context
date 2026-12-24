/*
  The note reader's page: the bars and the sheet the app draws around a note, at the app's own places and sizes, so
  that when the app takes over nothing moves and nothing arrives around the words.

  The bars are drawn as soon as the page opens, before the note is read. They are a picture: the app draws the
  working ones over the same spots a moment later, and only the phone's ‹ is a real link meanwhile. Controls that
  depend on the person's role wait until it is known (`data-role`), so nobody is shown one they do not have.

  The numbers are the app's: `design/tokens/layout.ts` and `colors.ts`, `app/appFrame`, `browsePane/NoteBar.tsx`,
  `layout/PhoneNoteBar.tsx`, `noteEditor/styles.ts`, `liveEditorWeb/stylesheet.ts`. `apps/mobile/__tests__/noteReaderPage.test.ts` holds them to
  those tokens, so a change to the app's layout fails there instead of bringing the jump back.

  Plain, dependency-free and not built. Its text is `note-reader-text.js`.
*/
/* global window, document */
(function () {
  "use strict";

  /** The app's palette, by its token names (`design/tokens/colors.ts`). */
  var LIGHT = {
    ground: "#FFFDF9", noteSheet: "#FBF8F1", surface2: "#F7F4ED", chipFill: "rgba(26,23,20,0.05)", chrome: "#F4F1EA", chromeSurface: "#F4F1EA", well: "#EDE9E1",
    text: "#1A1714", text2: "#4A443C", muted: "#635C52", chromeMuted: "#7A7264", heroDim: "#7A7264",
    accent: "#2A45CF", noteLink: "#3B5BDB", line: "rgba(26,23,20,0.09)", lineStrong: "rgba(26,23,20,0.18)",
    markWash: "rgba(255,229,0,0.42)", tapeWash: "rgba(122,114,100,0.13)",
  };
  var DARK = {
    ground: "#100F0E", noteSheet: "#1C1A17", surface2: "#201E1B", chipFill: "rgba(237,232,224,0.05)", chrome: "#262421", chromeSurface: "#191715", well: "#0A0908",
    text: "#EDE8E0", text2: "#C3BCB2", muted: "#A79F95", chromeMuted: "#8D857B", heroDim: "#7A736A",
    accent: "#8A9BF2", noteLink: "#657CE6", line: "rgba(237,232,224,0.07)", lineStrong: "rgba(237,232,224,0.14)",
    markWash: "rgba(255,226,64,0.26)", tapeWash: "rgba(232,220,192,0.12)",
  };
  var LIGHT_SHADOW = "0 6px 20px -6px rgba(16,16,28,0.18), 0 1px 3px rgba(16,16,28,0.10)";
  var DARK_SHADOW = "0 6px 20px -6px rgba(0,0,0,0.85), 0 1px 3px rgba(0,0,0,0.5)";

  /** The app's measures, by its token names (`design/tokens/layout.ts`), in points. */
  var LAYOUT = {
    narrowBreakpoint: 880, explorerWidth: 260, asideRail: 48, topBarHeight: 45, statusBarHeight: 26, noteBarHeight: 48,
    phoneNoteBarHeight: 52, readingMeasureEm: 40, noteFontSize: 16, notePadX: 32, noteMargin: 20,
  };

  var FACE = {
    reading: "Libron,ui-serif,Georgia,serif",
    body: "'Instrument Sans',ui-sans-serif,system-ui,-apple-system,sans-serif",
    mono: "'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace",
  };

  /** The heights of the air between two blocks (`livePreview/rhythm.ts`). */
  var GAPS = [8, 16, 24, 32];

  /** Whether the app draws its phone layout here (`features/app/density.ts`): a narrow page that is not on a computer. */
  function isCompact(page) {
    if (page.innerWidth >= LAYOUT.narrowBreakpoint) return false;
    if (page.desktop) return false;
    return !(typeof page.matchMedia === "function" && page.matchMedia("(hover: hover) and (pointer: fine)").matches);
  }

  function variables(palette, shadow) {
    return Object.keys(palette).map(function (name) { return "--" + name + ":" + palette[name]; }).join(";") + ";--shadow:" + shadow;
  }

  /** Every rule, each under `#note-reader`: `&` stands for it. */
  function css() {
    var L = LAYOUT;
    return [
      "&{" + variables(LIGHT, LIGHT_SHADOW) + ";position:fixed;inset:0;height:100vh;height:100dvh;z-index:2147483000;overflow:hidden;" +
        "background:var(--ground);color:var(--text);font:13px/18px " + FACE.body + ";-webkit-text-size-adjust:100%}",
      "html[data-appearance=dark] &{" + variables(DARK, DARK_SHADOW) + "}",
      "@media (prefers-color-scheme:dark){html:not([data-appearance=light]) &{" + variables(DARK, DARK_SHADOW) + "}}",
      "& *,& ::before,& ::after{box-sizing:border-box}",
      "& svg{display:block;flex:none;fill:none;stroke:currentColor;stroke-linecap:round;stroke-linejoin:round}",
      "&:not([data-role=owner]) .nr-own,&:not([data-role=owner]):not([data-role=editor]) .nr-edit{visibility:hidden}",
      "&[data-role=editor] .nr-own,&[data-role=member] .nr-own,&[data-role=member] .nr-edit,&:not([data-role=member]) .nr-member{display:none}",

      // The bars' icons.
      "& .nr-i{position:relative;display:block;flex:none}& .nr-i u{position:absolute;display:block;text-decoration:none}", iconCss(),

      // The sheet and its scroller.
      "& .nr-sheet{position:absolute;inset:0;background:var(--noteSheet);overflow:hidden}",
      "& .nr-scroll{position:absolute;inset:0;overflow:auto;-webkit-overflow-scrolling:touch}",
      "& .nr-title{color:var(--text);font-family:" + FACE.reading + ";font-weight:600;letter-spacing:-.015em;overflow:hidden;white-space:nowrap}",

      // The note's text, as the editor sets it (`liveEditorWeb/stylesheet.ts`, `livePreview/styles/text.ts`).
      "& .nr-text{font-family:" + FACE.reading + ";color:var(--text);tab-size:4}",
      "& .nr-l{min-height:var(--row);white-space:pre-wrap;white-space:break-spaces;word-break:break-word;overflow-wrap:anywhere}",
      "& .nr-h1,& .nr-h2,& .nr-h3,& .nr-h4,& .nr-h5,& .nr-h6{font-weight:600;line-height:1.3;color:var(--text)}& .nr-balance{text-wrap:balance}",
      "& .nr-h1{font-size:2em;line-height:1.25;letter-spacing:-0.015em}& .nr-h2{font-size:1.4375em;line-height:1.22;letter-spacing:-0.01em}",
      "& .nr-h3{font-size:1.1875em;line-height:1.27}& .nr-h4,& .nr-h5,& .nr-h6{font-size:1.05em}",
      // The air between blocks (`livePreview/rhythm.ts`).
      GAPS.map(function (gap) { return "& .nr-gap-" + gap + "{min-height:" + gap + "px;line-height:" + gap + "px}& .nr-space-" + gap + "{padding-top:" + gap + "px}"; }).join(""),
      "& .nr-text strong{font-weight:600;color:var(--text)}& .nr-text del{opacity:.7}& .nr-text u{text-underline-offset:.15em}",
      "& .nr-text mark{background:var(--markWash);color:inherit;border-radius:2px;padding:.05em 0}",
      "& .nr-text a,& .nr-wiki{color:var(--noteLink);text-decoration:none}",
      "& .nr-text code{font-family:" + FACE.mono + ";font-size:.875em;background:var(--chipFill);border-radius:4px;padding:2px 4px}",
      "& .nr-fence{background:var(--chipFill);padding-left:16px;padding-right:16px}& .nr-code{font-family:" + FACE.mono + ";font-size:13px}",
      "& .nr-head{min-height:16px;line-height:16px;text-align:right;border-radius:6px 6px 0 0}& .nr-fence.nr-end{border-radius:0 0 6px 6px}",
      "& .nr-head span{position:relative;top:5px;font-family:" + FACE.body + ";font-size:12px;color:var(--muted)}",
      "& .nr-hr{min-height:16px;background:linear-gradient(var(--lineStrong),var(--lineStrong)) center/100% 1px no-repeat}",
      "& .nr-foot{color:var(--noteLink);font-size:.7em;line-height:0;vertical-align:.45em}& .nr-answer{font-size:.875em;color:var(--muted)}",
      "& .nr-tag{background:var(--tapeWash);color:var(--text);border-radius:1px;padding:.05em .45em .1em;font-size:13px;font-weight:500}",
      "& .nr-bullet,& .nr-task,& .nr-number{display:inline-block;text-indent:0;color:var(--muted)}& .nr-bullet{width:24px;padding-left:7px}",
      "& .nr-number{color:var(--text2);white-space:pre;text-align:right;font-variant-numeric:tabular-nums}& .nr-task{width:28px}",
      "& .nr-task i{position:relative;display:inline-block;width:16px;height:16px;border:1.5px solid var(--muted);border-radius:4px;vertical-align:-2.5px}",
      "& .nr-on i::after{content:'';position:absolute;left:4px;top:.5px;width:5px;height:9px;border:solid var(--text);border-width:0 1.8px 1.8px 0;transform:rotate(42deg)}",
      "& .nr-done{color:var(--muted);text-decoration:line-through;text-decoration-thickness:1px}",
      "& .nr-quote{border-left:2px solid var(--text);padding-left:16px}& .nr-quote span{font-style:italic;color:var(--text2)}",
      "& .nr-callout{background:var(--chipFill);padding-left:16px;padding-right:16px}",
      "& .nr-first{border-radius:6px 6px 0 0;padding-top:12px;min-height:32px;font:600 13px/20px " + FACE.body + ";color:var(--text)}& .nr-last{border-radius:0 0 6px 6px;padding-bottom:12px}",
      "& .nr-first.nr-last{border-radius:6px}& .nr-callout a{color:inherit}",
      "& .nr-image{height:140px;margin:10px 0;border-radius:6px;background:var(--chipFill)}& .nr-drawn{height:200px}",
      // The line of details under the title (`noteEditor/chips/PropertyChips.tsx`), which keeps its height when it is empty.
      "& .nr-details{padding:8px 0 16px;font-family:" + FACE.body + ";font-size:13px;color:var(--muted)}& .nr-details>div{display:flex;flex-wrap:wrap;align-items:center;min-height:20px;line-height:20px}",
      "& .nr-untitled .nr-details{position:relative;top:-12px;padding:0 0 20px}&.nr-phone .nr-untitled .nr-details{top:0;padding:0 0 32px}",
      "& .nr-details span{display:flex;max-width:100%;white-space:nowrap}& .nr-details span+span::before{content:'\\B7';width:20px;text-align:center}& .nr-details b{font-weight:400;color:var(--text)}",
      // A table (`livePreview/styles/plainTable.ts`).
      "& .nr-grid{padding:12px 0 0;overflow-x:auto}& .nr-grid table{width:100%;border-collapse:collapse;line-height:1.5;font-variant-numeric:tabular-nums}",
      "& .nr-grid th{padding:0 16px 8px 0;font:600 12px/18px " + FACE.body + ";color:var(--muted);text-align:left;vertical-align:bottom;white-space:nowrap;border-bottom:1px solid var(--lineStrong)}",
      "& .nr-grid td{padding:8px 16px 8px 0;text-align:left;vertical-align:top;overflow-wrap:break-word;border-bottom:1px solid var(--line)}",
      "& .nr-grid .nr-right{text-align:right}& .nr-grid .nr-center{text-align:center}& .nr-grid th:last-child,& .nr-grid td:last-child{padding-right:0}",
      "& .nr-grid .nr-gutter,& .nr-grid .nr-strip th{padding:0;border:0}& .nr-gutter{width:20px;min-width:20px}& .nr-strip th{height:12px;line-height:12px}& .nr-gridcap{height:16px}",

      // The phone: the note runs to the bottom of the glass, under one bar on its own paper.
      "&.nr-phone{--top:env(safe-area-inset-top,0px);--row:26px}",
      "&.nr-phone .nr-scroll{padding:calc(var(--top) + " + L.phoneNoteBarHeight + "px) 0 env(safe-area-inset-bottom,0px)}",
      "&.nr-phone .nr-text{font-size:17px;line-height:26px;padding:16px " + L.noteMargin + "px 100px}&.nr-phone .nr-h1{font-size:28px}&.nr-phone .nr-h2{font-size:22px}",
      "&.nr-phone .nr-title{margin:12px " + L.noteMargin + "px -4px;font-size:28px;line-height:34px}",
      "&.nr-phone .nr-details>div{min-height:22px;line-height:22px}",
      // A row of a table is a short list there: its first cell, then every other beside its column's name.
      "&.nr-phone .nr-grid table,&.nr-phone .nr-grid tbody{display:block}&.nr-phone .nr-grid thead,&.nr-phone .nr-grid td.nr-gutter{display:none}&.nr-phone .nr-grid{padding-top:0}",
      "&.nr-phone .nr-grid tr{display:block;padding:10px 0;border-bottom:1px solid var(--line)}&.nr-phone .nr-grid td{display:block;padding:1px 0;border:0;text-align:left;overflow-wrap:anywhere}",
      "&.nr-phone .nr-grid td:not([data-label]){font-weight:600;padding-right:44px}",
      "&.nr-phone .nr-grid td[data-label]::before{content:attr(data-label);display:block;overflow-wrap:anywhere;font:400 13px/18px " + FACE.body + ";color:var(--muted)}",
      "& .nr-phonetop{position:absolute;left:0;right:0;top:0;height:calc(var(--top) + " + L.phoneNoteBarHeight + "px);padding:var(--top) 12px 0 8px;display:flex;align-items:center;background:var(--noteSheet);color:var(--text2)}",
      "& .nr-back{display:flex;align-items:center;min-width:0;height:44px;color:inherit;text-decoration:none;font-size:16px;line-height:22px}& .nr-back b{position:relative;top:-1px;font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      "& .nr-key,& .nr-tap,& .nr-tool,& .nr-crumb,& .nr-x{flex:none;display:flex;width:28px;height:44px;align-items:center;justify-content:center}& .nr-tap{width:44px}& .nr-gap{flex:1}& .nr-say{position:relative;top:-1px;margin-right:8px;padding:0 8px;font-size:13px;line-height:20px;white-space:nowrap}",

      // A computer.
      "&.nr-desk{--row:24px;background:var(--chromeSurface);--measure:max(0px,calc((100% - " + (L.notePadX * 2 + L.readingMeasureEm * L.noteFontSize) + "px) / 2))}",
      "& .nr-main{position:absolute;left:" + L.explorerWidth + "px;right:" + L.asideRail + "px;top:0;bottom:" + L.statusBarHeight + "px;background:var(--chromeSurface)}",
      "&.nr-desk .nr-sheet{top:" + (L.topBarHeight - 1) + "px;border:1px solid var(--line);border-bottom:0}",
      "&.nr-desk .nr-scroll{top:" + L.noteBarHeight + "px}&.nr-desk .nr-column{margin:0 var(--measure);padding:0 " + L.notePadX + "px}",
      "&.nr-desk .nr-text{font-size:" + L.noteFontSize + "px;line-height:24px;padding:28px 0 164px}",
      "&.nr-desk .nr-title{margin:24px 0 -4px;font-size:32px;line-height:40px}",
      // Short values sit in narrow columns; the row handles hang in the margin, so the table lines up with the text.
      "&.nr-desk .nr-short th:not(:first-child):not(.nr-gutter+th),&.nr-desk .nr-short td[data-label]{width:112px}&.nr-desk .nr-live{padding-top:0;margin-left:-20px}",
      "& .nr-tab{position:absolute;left:8px;top:11px;height:34px;min-width:112px;display:flex;align-items:center;padding:0 6px 0 12px;background:var(--ground);" +
        "border:1px solid var(--line);border-bottom:0;border-radius:6px 6px 0 0;font-style:italic;font-weight:500}",
      "& .nr-tab b{padding-right:3px;font-weight:500;flex:1;max-width:200px;margin:0 6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}& .nr-x{width:18px;height:20px;color:var(--chromeMuted)}",
      "& .nr-bar{position:absolute;left:0;right:0;top:0;height:" + L.noteBarHeight + "px;padding:0 16px 0 24px;display:flex;align-items:center;gap:8px;color:var(--text2)}",
      "& .nr-crumbs{flex:1;min-width:0;display:flex;align-items:center;gap:2px;overflow:hidden;white-space:nowrap;font-size:12px;line-height:17px;color:var(--muted)}",
      "& .nr-crumbs b,& .nr-crumbs i{position:relative;top:-.8px}& .nr-crumbs b{font-weight:400;padding:1px 3px}& .nr-crumbs i{font-style:normal;color:var(--chromeMuted)}& .nr-crumb{width:24px;height:24px;color:var(--chromeMuted);opacity:.45;margin-right:4px}& .nr-crumb+.nr-crumb{margin-right:2px}",
      "& .nr-share{height:28px;padding:0 10px 1.8px;border:1px solid var(--lineStrong);border-radius:10px;color:var(--text);display:flex;align-items:center;font-size:12px;line-height:17px;font-weight:600}& .nr-tool{width:30px;height:30px}",
      "& .nr-treehead{position:absolute;left:0;top:0;width:" + L.explorerWidth + "px;height:" + L.topBarHeight + "px;display:flex;align-items:center;justify-content:flex-end;gap:6px;padding-right:8px;color:var(--text2)}",
      "& .nr-box{width:26px;height:26px;display:flex;align-items:center;justify-content:center;border:1px solid var(--line);border-radius:6px;background:var(--surface2);color:var(--chromeMuted)}",
      "& .nr-treefoot{position:absolute;left:0;width:" + L.explorerWidth + "px;bottom:" + (L.statusBarHeight + 80) + "px;border-top:1px solid var(--line)}",
      "& .nr-rail{position:absolute;right:0;top:8px;width:" + L.asideRail + "px;display:flex;flex-direction:column;align-items:center;gap:4px;color:var(--accent)}",
      "& .nr-rail span{width:36px;height:36px;display:flex;align-items:center;justify-content:center}& .nr-rail hr{width:24px;height:1px;margin:4px 0;border:0;background:var(--lineStrong)}",
      "& .nr-status{position:absolute;left:0;right:0;bottom:0;height:" + L.statusBarHeight + "px;border-top:1px solid var(--line);background:var(--chromeSurface);color:var(--muted);font-size:12px;line-height:23px}",
      "& .nr-status b{position:absolute;right:52px;font-weight:400}& .nr-status .nr-look{position:absolute;right:22px;top:4.5px;color:var(--chromeMuted)}",
      "& .nr-panes{position:absolute;left:24px;top:7px;width:13px;height:11px;border-left:4px solid var(--text2);border-radius:1px}& .nr-panes::after{content:'';position:absolute;left:1px;top:0;width:8px;height:11px;border-radius:1px;background:var(--line)}",
    ].join("\n").replace(/&(?=[^#\w]|$)/g, "#note-reader");
  }

  function svg(width, height, inner, view, stroke) {
    return '<svg aria-hidden="true" width="' + width + '" height="' + height + '" viewBox="' + (view || "0 0 " + width + " " + height) + '" stroke-width="' + (stroke || 2) + '">' + inner + "</svg>";
  }

  function path(d) {
    return '<path d="' + d + '"/>';
  }

  /*
    The bars' icons, drawn as the app draws them: boxes with a border or a fill, each a fraction of the icon's size
    (`design/components/icons`). Each entry is the size, then its pieces in the app's order.
  */
  var ICONS = {
    back: [20, ["chevron", 0.56, 0.5, 0.4, -135]],
    more: [20, ["dot", 0.19, 0.5, 0.075], ["dot", 0.5, 0.5, 0.075], ["dot", 0.81, 0.5, 0.075]],
    share: [20, ["cradle", 0.16, 0.48, 0.84, 0.92, 0.1], ["bar", 0.5, 0.36, 0.52, 90], ["chevron", 0.5, 0.312, 0.3, -45]],
    plus: [15, ["bar", 0.5, 0.5, 0.62, 0], ["bar", 0.5, 0.5, 0.62, 90]],
    dots: [15, ["dot", 0.19, 0.5, 0.075], ["dot", 0.5, 0.5, 0.075], ["dot", 0.81, 0.5, 0.075]],
    tree: [17, ["box", 0.11, 0.16, 0.89, 0.84, 0.16], ["pane", 0.11, 0.16, 0.37, 0.84, 0.1]],
    file: [13, ["box", 0.2, 0.1, 0.8, 0.9, 0.11], ["bar", 0.5, 0.36, 0.3, 0], ["bar", 0.5, 0.52, 0.3, 0], ["bar", 0.42, 0.68, 0.14, 0]],
    close: [10, ["bar", 0.5, 0.5, 0.66, 45], ["bar", 0.5, 0.5, 0.66, -45]],
    crumbBack: [13, ["chevron", 0.56, 0.5, 0.4, -135]],
    crumbOn: [13, ["chevron", 0.44, 0.5, 0.4, 45]],
    tool: [17, ["dot", 0.19, 0.5, 0.075], ["dot", 0.5, 0.5, 0.075], ["dot", 0.81, 0.5, 0.075]],
    sun: [16, ["ring", 0.5, 0.5, 0.28], ["bar", 0.5, 0.09, 0.14, 90], ["bar", 0.5, 0.91, 0.14, 90], ["bar", 0.09, 0.5, 0.14, 0], ["bar", 0.91, 0.5, 0.14, 0]],
  };

  /** One piece as `[left, top, width, height, the rest]`, by the app's own sums (`design/components/icons/primitives.tsx`). */
  function piece(size, each) {
    var w = Math.max(1, Math.round(size * 0.18) / 2);
    var a = each[1] * size, b = each[2] * size, d = each[3] * size;
    var turn = function (angle) { return angle === 0 ? "" : ";transform:rotate(" + angle + "deg)"; };
    var filled = "background:currentColor;border-radius:";
    if (each[0] === "bar") return [a - d / 2, b - w / 2, d, w, filled + w / 2 + "px" + turn(each[4])];
    if (each[0] === "dot") return [a - d, b - d, 2 * d, 2 * d, filled + d + "px"];
    if (each[0] === "ring") return [a - d, b - d, 2 * d, 2 * d, "border:" + w + "px solid;border-radius:" + d + "px"];
    if (each[0] === "chevron") return [a - d / 2, b - d / 2, d, d, "border:solid;border-width:" + w + "px " + w + "px 0 0" + turn(each[4])];
    var e = each[4] * size, corner = each[5] * size;
    if (each[0] === "pane") return [a + w, b + w, d - a - w, e - b - 2 * w, filled + corner + "px"];
    if (each[0] === "cradle") return [a, b, d - a, e - b, "border:solid;border-width:0 " + w + "px " + w + "px;border-radius:0 0 " + corner + "px " + corner + "px"];
    return [a, b, d - a, e - b, "border:" + w + "px solid;border-radius:" + corner + "px"];
  }

  function px(value) {
    return Math.round(value * 1000) / 1000 + "px";
  }

  function iconCss() {
    return Object.keys(ICONS).map(function (name) {
      var size = ICONS[name][0];
      return "& .nr-i-" + name + "{width:" + size + "px;height:" + size + "px}" + ICONS[name].slice(1).map(function (each, at) {
        var p = piece(size, each);
        return "& .nr-i-" + name + " u:nth-child(" + (at + 1) + "){left:" + px(p[0]) + ";top:" + px(p[1]) + ";width:" + px(p[2]) + ";height:" + px(p[3]) + ";" + p[4] + "}";
      }).join("");
    }).join("");
  }

  /** An icon in the middle of the box of its control. */
  function icon(name, box) {
    return '<span class="' + box + '" aria-hidden="true"><span class="nr-i nr-i-' + name + '">' + ICONS[name].slice(1).map(function () { return "<u></u>"; }).join("") + "</span></span>";
  }

  /** The rail's sketched icons, top to bottom, `null` for its rule (`console/aside/railApps.ts`); Tex's figure is his own. */
  var RAIL = [
    "M9 22C15 22 79 19 84 23C90 27 91 76 86 80C81 84 18 81 13 77C7 72 14 24 14 20M62 20C62 25 65 75 65 79",
    "M33 19C36 18 45 16 48 17C51 17 50 20 53 21C55 23 59 23 61 26C62 28 63 34 64 37C65 40 64 44 65 46C65 49 67 51 65 53C64 55 60 55 58 57C56 59 56 62 53 64C50 66 44 67 41 67C38 67 38 65 35 64C33 63 29 63 27 61C24 59 23 56 21 53C20 51 18 48 18 45C17 43 17 42 17 40C18 37 19 33 21 30C23 27 26 25 29 23C32 21 33 18 37 17C40 17 46 21 48 22M60 58C62 60 84 83 86 84",
    "M18 64C20 65 23 67 25 67C27 68 31 66 32 67C33 68 32 71 32 73C31 74 29 76 28 77C27 78 26 78 25 78C23 78 21 78 19 77C18 76 18 73 17 72C17 70 15 69 16 68C16 66 18 64 20 64C22 64 27 65 28 65M75 19C76 19 78 20 80 21C81 22 82 23 83 25C84 26 86 29 85 30C84 31 81 29 79 30C77 31 75 35 74 35C73 36 72 32 71 31C71 30 70 29 69 27C69 26 68 24 68 22C69 21 70 19 72 18C73 18 77 19 78 19M76 71C78 71 82 70 84 71C85 71 85 72 86 74C86 75 86 76 85 77C84 78 82 79 81 80C81 81 81 81 79 82C78 82 73 82 72 81C71 80 72 78 72 76C72 75 71 74 71 73C72 72 74 73 75 72C76 71 79 69 79 68M29 70C32 67 67 34 70 31M29 75C32 75 68 73 71 72",
    "M3 41C8 42 67 39 72 43C76 46 75 87 70 90C65 93 10 89 6 86C1 82 6 43 7 40M10 40C12 42 36 65 40 65C45 66 68 46 70 44M76 2C76 3 78 17 79 18M56 15C59 15 93 14 95 16C98 18 97 40 94 42C92 43 63 44 60 42C57 39 58 12 58 10M69 22C69 22 71 32 71 33M86 22C86 22 84 32 84 32",
    null,
    "M11 24C17 24 79 19 84 23C89 28 89 80 85 84C80 88 22 88 17 83C12 79 16 26 16 22M15 42C20 42 81 43 86 43M33 9C33 10 33 32 33 34M68 11C68 13 68 30 68 32",
    "tex",
    "M25 24C26 25 32 27 35 28C37 29 38 27 39 28C41 28 44 31 46 33C47 34 48 36 48 37C49 39 49 42 48 43C47 45 45 45 44 47C43 49 41 52 41 54C40 56 42 57 41 58C39 59 34 60 32 60C30 59 28 56 27 55C25 54 26 56 24 55C22 54 18 50 16 48C14 46 14 46 14 44C14 42 14 39 15 37C16 36 17 36 18 35C19 34 20 31 21 30C23 30 24 30 27 29C30 28 36 27 38 26M44 50C47 53 83 83 86 85M73 71C72 72 61 81 60 82M80 77C80 78 70 87 69 88",
  ];
  var TEX = "M296 191L292 261L271 354L271 423L258 516L248 569M432 191L413 284L411 354L398 447L386 540L386 569M177 315L242 317L329 321L415 315L502 322L529 321M151 449L237 453L324 447L432 454L503 447";

  function rail() {
    return '<div class="nr-rail">' + RAIL.map(function (icon) {
      if (icon === null) return "<hr>";
      return "<span>" + (icon === "tex" ? svg(22, 22, path(TEX), "60 140 560 560", 40) : svg(18, 18, path(icon), "0 0 100 100", 11)) + "</span>";
    }).join("") + "</div>";
  }

  function withoutNumber(name) {
    return name.replace(/^\d+-(?=.)/, "");
  }

  /** The file's name as the tab and the path line say it. */
  function nameOf(notePath, kind) {
    var name = withoutNumber(notePath.split("/").pop());
    return kind === "note" || kind === "sheet" ? name.replace(/\.[^.]*$/, "") : name;
  }

  /** The bars around the note at `address`, before a word of it is known. */
  function frameHtml(address, compact, escapeHtml) {
    var folders = address.path.split("/").slice(0, -1).map(withoutNumber);
    var name = escapeHtml(nameOf(address.path, address.kind));
    if (compact) {
      return '<div class="nr-sheet"><div class="nr-scroll"><div class="nr-note"></div></div></div>' +
        '<div class="nr-phonetop"><a class="nr-back" href="/console/@' + escapeHtml(address.slug) + '" aria-label="Back to Notes">' + icon("back", "nr-key") + "<b>Notes</b></a>" +
        '<span class="nr-gap"></span><span class="nr-say nr-member">View only</span>' + icon("share", "nr-tap nr-own") + icon("more", "nr-tap") + "</div>";
    }
    var crumbs = folders.map(function (each) { return "<b>" + escapeHtml(each) + "</b>"; }).join("<i>/</i>");
    return '<div class="nr-treehead" aria-hidden="true">' + icon("plus", "nr-box nr-edit") + icon("dots", "nr-box") + icon("tree", "nr-tool") + "</div>" +
      '<div class="nr-treefoot"></div><div class="nr-main"><div class="nr-sheet"><div class="nr-bar" aria-hidden="true"><div class="nr-crumbs">' + icon("crumbBack", "nr-crumb") + icon("crumbOn", "nr-crumb") + crumbs + "</div>" +
      '<span class="nr-share nr-own">Share</span>' + icon("tool", "nr-tool") + "</div>" +
      '<div class="nr-scroll"><div class="nr-column nr-note"></div></div></div><div class="nr-tab" aria-hidden="true">' + icon("file", "nr-page") + "<b>" + name + "</b>" + icon("close", "nr-x") + "</div></div>" +
      '<div aria-hidden="true">' + rail() + '<div class="nr-status"><span class="nr-panes"></span><b>@' + escapeHtml(address.slug) + "</b>" + icon("sun", "nr-look") + "</div></div>";
  }

  /** The details a note has, in the app's words and order (`noteEditor/chips/chipModel.ts`): `[key, words]` each. */
  function details(front, now, values) {
    var first = function (key) { return values(front, key)[0] || ""; };
    var owners = values(front, "owner").filter(function (each, i, all) { return all.findIndex(function (other) { return other.toLowerCase() === each.toLowerCase(); }) === i; });
    var due = /^(\d{4})-(\d{2})-(\d{2})$/.exec(first("due"));
    var status = first("status").replace(/[-_]+/g, " ");
    var priority = /^p([0-4])$/i.exec(first("priority"));
    var size = /^(XS|S|M|L|XL|XXL)$/i.exec(first("estimate"));
    var tags = values(front, "tags").join(",").split(",").map(function (tag) { return tag.trim(); }).filter(Boolean);
    return [
      ["owner", owners.length === 0 ? "" : owners[0] + (owners.length > 1 ? " +" + (owners.length - 1) : "")],
      ["due", due ? dueWords(Number(due[1]), Number(due[2]) - 1, Number(due[3]), new Date(now)) : ""],
      ["status", /^in progress$/i.test(status) ? "On track" : status.charAt(0).toUpperCase() + status.slice(1)],
      ["priority", priority ? "P" + priority[1] : ""],
      ["estimate", size ? "Size " + size[1].toUpperCase() : ""],
      ["tags", tags.map(function (tag) { return "#" + tag; }).join(" ")],
    ].filter(function (each) { return each[1] !== ""; });
  }

  function dueWords(year, month, day, now) {
    var date = new Date(year, month, day);
    if (date.getMonth() !== month || date.getDate() !== day) return "";
    var days = Math.round((date - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
    if (days === 0) return "Due today";
    if (days > 0 && days < 7) return "Due " + date.toLocaleString("en-US", { weekday: "short" });
    return date.toLocaleString("en-US", { month: "long" }) + " " + day + (year === now.getFullYear() ? "" : ", " + year);
  }

  /**
   * The line of details the app keeps under the title: three values, then how many more there are. What only the app
   * knows, such as who changed the note last, joins it later in the room the line already has.
   */
  function detailsHtml(notePath, front, rows, text) {
    var name = notePath.split("/").pop().toLowerCase();
    var fits = notePath.indexOf("website/") !== 0 && !/\.(html|css)\.md$/.test(name);
    if (!fits && rows.length === 0) return "";
    var shown = fits ? details(front, Date.now(), text.values).slice(0, 3) : [];
    var rest = rows.filter(function (row) { return !shown.some(function (each) { return each[0] === row.key; }); }).length;
    var parts = shown.map(function (each) { return each[0] === "status" ? "<b>" + text.escapeHtml(each[1]) + "</b>" : text.escapeHtml(each[1]); });
    if (rest > 0) parts.push(shown.length > 0 ? rest + " more" : rest === 1 ? "1 property" : rest + " properties");
    return '<div class="nr-details"><div>' + parts.map(function (each) { return "<span>" + each + "</span>"; }).join("") + "</div></div>";
  }

  /** Files the app draws as something other than their text: they get the bars, and the app draws the rest. */
  function drawnElsewhere(notePath, kind) {
    return kind !== "note" || /\.(page|excalidraw)\.md$/i.test(notePath) || /(^|\/)(activity|privacy)\.md$/i.test(notePath);
  }

  /** The note's own part of the page: its name where the text has none, and its text with the details under its title. */
  function noteHtml(read, options, text) {
    if (drawnElsewhere(read.path, options.kind)) return "";
    var parts = text.split(read.text);
    var all = text.properties(parts.front);
    var rows = all.filter(function (row) { return row.key !== "visibility" && row.key !== "starter"; });
    var stated = all.filter(function (row) { return /^(title|subject|name)$/.test(row.key) && row.value !== ""; })[0];
    var heading = text.firstHeading(parts.body);
    var name = stated && stated.value !== heading ? stated.value : heading === null ? nameOf(read.path, options.kind) : "";
    return (name === "" ? "" : '<div class="nr-title" role="heading" aria-level="1">' + text.escapeHtml(name) + "</div>") +
      '<div class="nr-text">' + text.textHtml(parts.body, { writable: options.writable, under: detailsHtml(read.path, parts.front, rows, text) }) + "</div>";
  }

  /** Draw the bars into `el`, which is shown from then on. */
  function drawFrame(el, address, page, text) {
    var compact = isCompact(page);
    var ground = document.getElementById("context-ground");
    var style = document.createElement("style");
    if (ground && ground.nonce) style.nonce = ground.nonce;
    style.textContent = css();
    el.className = compact ? "nr-phone" : "nr-desk";
    el.innerHTML = frameHtml(address, compact, text.escapeHtml);
    el.insertBefore(style, el.firstChild);
    el.removeAttribute("hidden");
  }

  /** The person's role here, once known, which decides the controls (`data-role`). */
  function setRole(el, role) {
    el.setAttribute("data-role", role === "owner" || role === "editor" ? role : "member");
  }

  /** Add the note's words to bars already drawn. */
  function drawNote(el, read, text) {
    var role = el.getAttribute("data-role");
    var note = el.querySelector(".nr-note");
    if (read.readOnly) setRole(el, "member");
    note.innerHTML = noteHtml(read, { kind: el.getAttribute("data-kind"), compact: el.className === "nr-phone", writable: role !== "member" && !read.readOnly }, text);
    // Set here rather than written as a style attribute, which the page's policy does not allow.
    Array.prototype.forEach.call(note.querySelectorAll("[data-hang]"), function (line) {
      var hang = line.getAttribute("data-hang").split(" ");
      line.style.paddingLeft = hang[0] + "px";
      line.style.textIndent = "-" + hang[1];
    });
    Array.prototype.forEach.call(note.querySelectorAll("[data-width]"), function (mark) {
      mark.style.minWidth = mark.getAttribute("data-width") + "px";
    });
  }

  var api = {
    LIGHT: LIGHT, DARK: DARK, LIGHT_SHADOW: LIGHT_SHADOW, DARK_SHADOW: DARK_SHADOW, LAYOUT: LAYOUT, FACE: FACE,
    isCompact: isCompact, css: css, frameHtml: frameHtml, noteHtml: noteHtml, details: details, ICONS: ICONS, piece: piece, drawFrame: drawFrame, setRole: setRole, drawNote: drawNote,
  };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  else window.__noteReaderPage = api;
})();

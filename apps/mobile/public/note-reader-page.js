/*
  The note reader's page: the bars and the sheet the app draws around a note, at the app's own places and sizes, so
  that when the app takes over nothing moves and nothing arrives around the words.

  The bars are drawn as soon as the page opens, before the note is read. They are a picture: the app draws the
  working ones over the same spots a moment later, and only the phone's ‹ is a real link meanwhile. Controls that
  depend on the person's role wait until it is known (`data-role`), so nobody is shown one they do not have.

  The numbers are the app's: `design/tokens/layout.ts` and `colors.ts`, `app/appFrame`, `ConsoleBottomBar.tsx`,
  `NoteQuickBar.tsx`, `liveEditorWeb/stylesheet.ts`. `apps/mobile/__tests__/noteReaderPage.test.ts` holds them to
  those tokens, so a change to the app's layout fails there instead of bringing the jump back.

  Plain, dependency-free and not built. Its text is `note-reader-text.js`.
*/
/* global window, document */
(function () {
  "use strict";

  /** The app's palette, by its token names (`design/tokens/colors.ts`). */
  var LIGHT = {
    ground: "#FFFDF9", noteSheet: "#FBF8F1", surface2: "#F7F4ED", chrome: "#F4F1EA", chromeSurface: "#FFFDF9", well: "#EDE9E1",
    text: "#1A1714", text2: "#4A443C", muted: "#635C52", chromeMuted: "#7A7264", heroDim: "#7A7264",
    accent: "#2A45CF", noteLink: "#3B5BDB", line: "rgba(26,23,20,0.09)", lineStrong: "rgba(26,23,20,0.18)",
    markWash: "rgba(255,229,0,0.42)", tapeWash: "rgba(122,114,100,0.13)",
  };
  var DARK = {
    ground: "#100F0E", noteSheet: "#1C1A17", surface2: "#201E1B", chrome: "#262421", chromeSurface: "#191715", well: "#0A0908",
    text: "#EDE8E0", text2: "#C3BCB2", muted: "#A79F95", chromeMuted: "#8D857B", heroDim: "#7A736A",
    accent: "#8A9BF2", noteLink: "#657CE6", line: "rgba(237,232,224,0.07)", lineStrong: "rgba(237,232,224,0.14)",
    markWash: "rgba(255,226,64,0.26)", tapeWash: "rgba(232,220,192,0.12)",
  };
  var LIGHT_SHADOW = "0 6px 20px -6px rgba(16,16,28,0.18), 0 1px 3px rgba(16,16,28,0.10)";
  var DARK_SHADOW = "0 6px 20px -6px rgba(0,0,0,0.85), 0 1px 3px rgba(0,0,0,0.5)";

  /** The app's measures, by its token names (`design/tokens/layout.ts`), in points. */
  var LAYOUT = {
    narrowBreakpoint: 880, explorerWidth: 260, asideRail: 48, topBarHeight: 45, statusBarHeight: 26, topBarHeightCompact: 56,
    bottomBarHeight: 66, floatingGap: 25, readingMeasureEm: 50, noteFontSize: 16, notePadX: 16, readingMargin: 25, editorPadPhone: 24,
  };

  var FACE = {
    reading: "Libron,ui-serif,Georgia,serif",
    body: "'Instrument Sans',ui-sans-serif,system-ui,-apple-system,sans-serif",
    mono: "'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace",
  };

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
      "&:not([data-role=owner]) .nr-own,&:not([data-role=owner]):not([data-role=editor]) .nr-edit,&:not([data-role]) .nr-known{visibility:hidden}",
      "&[data-role=editor] .nr-own,&[data-role=member] .nr-own,&[data-role=member] .nr-edit,&:not([data-role=member]) .nr-member{display:none}",

      // The sheet and its scroller.
      "& .nr-sheet{position:absolute;inset:0;background:var(--noteSheet);overflow:hidden}",
      "& .nr-scroll{position:absolute;inset:0;overflow:auto;-webkit-overflow-scrolling:touch}",
      "& .nr-props{display:flex;align-items:center;gap:6px;color:var(--muted);font-size:11px;line-height:17px}",
      "& .nr-title{font-size:30px;color:var(--text);overflow:hidden;white-space:nowrap}",

      // The note's text, as the editor sets it (`liveEditorWeb/stylesheet.ts`, `livePreview/styles`).
      "& .nr-text{font:" + L.noteFontSize + "px/24px " + FACE.reading + ";color:var(--ink);tab-size:4}",
      "& .nr-l{min-height:24px;white-space:pre-wrap;white-space:break-spaces;word-break:break-word;overflow-wrap:anywhere}",
      "& .nr-h1,& .nr-h2,& .nr-h3,& .nr-h4,& .nr-h5,& .nr-h6{font-weight:600;line-height:1.3;color:var(--text)}",
      "& .nr-h1{font-size:2em;letter-spacing:-0.015em}& .nr-h2{font-size:1.4375em}& .nr-h3{font-size:1.1875em}",
      "& .nr-h4,& .nr-h5,& .nr-h6{font-size:1.05em}",
      "& .nr-text strong{font-weight:650;color:var(--text)}& .nr-text del{opacity:.7}& .nr-text u{text-underline-offset:.15em}",
      "& .nr-text mark{background:var(--markWash);color:inherit;border-radius:2px;padding:.05em 0}",
      "& .nr-text a,& .nr-wiki{color:var(--noteLink);text-decoration:none}",
      "& .nr-text code{font-family:" + FACE.mono + ";font-size:.92em;background:var(--well);border-radius:4px;padding:.1em .32em}",
      "& .nr-code{font-family:" + FACE.mono + ";font-size:.92em;background:var(--well)}",
      "& .nr-tag{background:var(--tapeWash);color:var(--text);border-radius:1px;padding:.05em .45em .1em;font-size:13px;font-weight:500}",
      "& .nr-bullet,& .nr-task{display:inline-block;text-indent:0;color:var(--text2)}& .nr-bullet{width:2ch}& .nr-mark,& .nr-rule{color:var(--text2)}",
      "& .nr-task{display:inline-flex;align-items:center;justify-content:center;width:4ch;padding-right:1ch}",
      "& .nr-task i{width:.95em;height:.95em;border:1.5px solid var(--text2);border-radius:3px;transform:translateY(.04em)}",
      "& .nr-on i{background:var(--text);border-color:var(--text)}& .nr-done{opacity:.5;text-decoration:line-through;text-decoration-thickness:1px}",
      "& .nr-quote{border-left:2px solid var(--text);padding-left:16px}& .nr-quote span{opacity:.85;font-style:italic;color:var(--text)}",
      "& .nr-callout{background:var(--surface2);border:solid var(--lineStrong);border-width:0 1px;padding:0 16px}",
      "& .nr-first{border-top-width:1px;border-radius:10px 10px 0 0;padding-top:10px}& .nr-last{border-bottom-width:1px;border-radius:0 0 10px 10px;padding-bottom:12px}",
      "& .nr-first.nr-last{border-radius:10px}& .nr-callout b{font-weight:600;color:var(--text)}& .nr-badge{color:var(--text2);font-size:.82em;line-height:1.5}& .nr-callout i{display:inline-block;width:15px;margin-right:6px}& .nr-badge s{margin:0 8px;text-decoration:none}",
      "& .nr-image{height:140px;margin:10px 0;border-radius:6px;background:var(--well)}& .nr-drawn{height:200px}",
      // The row of property chips under the title: its height, and the chips it will hold, not drawn (`propertySlot.ts`).
      "& .nr-chips{padding:2px 0 12px;visibility:hidden;display:flex;flex-wrap:wrap;gap:8px;font:13px/18px " + FACE.body + "}& .nr-chips span{height:26px;padding:4px 6px}",
      // A table (`livePreview/styles/tables.ts`, `csvEmbed/styles.ts`).
      "& .nr-grid{overflow-x:auto;padding:.4em 0}& .nr-grid.nr-live{padding-top:2.1em}",
      "& .nr-gridframe{display:inline-block;border:1px solid var(--line);border-radius:10px;max-width:100%}& .nr-live .nr-gridframe{min-width:12em}",
      "& .nr-grid table{border-collapse:collapse;font-size:13px;line-height:1.5;font-variant-numeric:tabular-nums}",
      "& .nr-grid th,& .nr-grid td{box-sizing:content-box;height:34px;padding:0 8px;text-align:left;vertical-align:middle;border-top:1px solid var(--line)}",
      "& .nr-grid th{font-weight:600;color:var(--text);white-space:nowrap;border-top:0;border-bottom:1px solid var(--lineStrong)}",
      "& .nr-grid .nr-right{text-align:right}& .nr-grid .nr-center{text-align:center}& .nr-grid td:first-child,& .nr-grid .nr-gutter+td{font-weight:600}",
      "& .nr-grid .nr-gutter{min-width:3ch;padding:0;border:0}& .nr-grid .nr-strip th{padding:0;border:0}& .nr-gridcap{height:30px}",

      // The phone.
      "&.nr-phone{--ink:var(--text);--top:env(safe-area-inset-top,0px);--foot:max(env(safe-area-inset-bottom,0px)," + L.floatingGap + "px)}",
      "&.nr-phone .nr-scroll{padding:calc(var(--top) + " + L.topBarHeightCompact + "px) 0 calc(var(--foot) + " + L.bottomBarHeight + "px)}",
      "&.nr-phone .nr-text{padding:12px " + L.editorPadPhone + "px 36px}&.nr-phone .nr-h1{font-size:28px}&.nr-phone .nr-gridcap{height:25.5px}",
      "&.nr-phone .nr-props{height:44px;margin:4px " + L.readingMargin + "px 8px}",
      "&.nr-phone .nr-title{margin:20px " + L.readingMargin + "px 0;padding-bottom:4px;font-weight:700;line-height:36px;letter-spacing:-.5px}",
      "& .nr-phonetop{position:absolute;left:12px;right:16px;top:calc(var(--top) + 6px);height:44px;display:flex;align-items:center;justify-content:space-between;pointer-events:none}",
      "& .nr-back{display:flex;align-items:center;gap:8px;color:var(--accent);text-decoration:none;font-size:17px;line-height:23px;pointer-events:auto}",
      "& .nr-key{display:flex;width:44px;height:44px;align-items:center;justify-content:center;border-radius:999px;background:var(--chrome);box-shadow:var(--shadow)}",
      "& .nr-more{color:var(--text2)}",
      "& .nr-phonebar{position:absolute;left:0;right:0;bottom:0;padding:0 12px var(--foot);border-top:1px solid var(--line);background:var(--ground)}",
      "& .nr-keys{display:flex;align-items:center;gap:8px;height:" + L.bottomBarHeight + "px}& .nr-gap{flex:1}",
      "& .nr-capsule{display:flex;align-items:center;gap:4px;height:44px;border:1px solid var(--lineStrong);border-radius:10px}",
      "& .nr-field{flex:1;display:flex;align-items:center;gap:8px;height:44px;padding:0 16px;border:1px solid var(--lineStrong);border-radius:10px;color:var(--muted);font-size:16px}",

      // A computer.
      "&.nr-desk{--ink:var(--text2);background:var(--chromeSurface);--measure:max(0px,calc((100% - " + L.notePadX * 2 + "px - " + L.readingMeasureEm * L.noteFontSize + "px) / 2))}",
      "& .nr-main{position:absolute;left:" + L.explorerWidth + "px;right:" + L.asideRail + "px;top:0;bottom:" + L.statusBarHeight + "px;background:var(--ground)}",
      "&.nr-desk .nr-sheet{top:" + (L.topBarHeight - 1) + "px;border:1px solid var(--line);border-bottom:0}",
      "&.nr-desk .nr-scroll{top:48px}&.nr-desk .nr-column{margin:0 var(--measure);padding:16px " + L.notePadX + "px 18px}",
      "&.nr-desk .nr-text{padding-top:18px}&.nr-desk .nr-props{height:24px;margin:4px 0 8px}",
      "&.nr-desk .nr-title{margin-top:16px;font-family:" + FACE.reading + ";font-weight:600;line-height:39px;padding-bottom:12px}",
      "& .nr-tab{position:absolute;left:8px;top:11px;height:34px;min-width:112px;display:flex;align-items:center;padding:0 6px 0 12px;background:var(--ground);" +
        "border:1px solid var(--line);border-bottom:0;border-radius:6px 6px 0 0;font-style:italic;font-weight:500}",
      "& .nr-tab span{flex:1;max-width:200px;margin:0 6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}& .nr-tab svg:last-child{color:var(--chromeMuted)}",
      "& .nr-crumbs{position:absolute;left:0;right:160px;top:16px;height:24px;display:flex;align-items:center;gap:6px;overflow:hidden;white-space:nowrap;font:11px/20px " + FACE.mono + ";color:var(--muted)}",
      "& .nr-crumbs{padding-left:calc(max(0px,(100% - " + (L.notePadX * 2 + L.readingMeasureEm * L.noteFontSize) + "px) / 2) + " + L.notePadX + "px)}",
      "& .nr-crumbs b{font-weight:400;padding:0 3px}& .nr-crumbs i{font-style:normal;color:var(--heroDim)}& .nr-crumbs svg{color:var(--line)}& .nr-crumbs svg+b{margin-left:2px}& .nr-crumbs .nr-edit{color:var(--text)}",
      "& .nr-tools{position:absolute;right:8px;top:9px;display:flex;gap:8px;color:var(--text2)}& .nr-tool{display:flex;align-items:center;justify-content:center;width:30px;height:30px}",
      "& .nr-treehead{position:absolute;left:0;top:0;width:" + L.explorerWidth + "px;height:" + L.topBarHeight + "px;display:flex;align-items:center;justify-content:flex-end;gap:6px;padding-right:8px;color:var(--text2)}",
      "& .nr-box{width:26px;height:26px;display:flex;align-items:center;justify-content:center;border:1px solid var(--line);border-radius:6px;background:var(--surface2);color:var(--chromeMuted)}",
      "& .nr-treefoot{position:absolute;left:0;width:" + L.explorerWidth + "px;bottom:" + (L.statusBarHeight + 80) + "px;border-top:1px solid var(--line)}",
      "& .nr-rail{position:absolute;right:0;top:8px;width:" + L.asideRail + "px;display:flex;flex-direction:column;align-items:center;gap:4px;color:var(--accent)}",
      "& .nr-rail span{width:36px;height:36px;display:flex;align-items:center;justify-content:center}& .nr-rail hr{width:24px;height:1px;margin:4px 0;border:0;background:var(--lineStrong)}",
      "& .nr-status{position:absolute;left:0;right:0;bottom:0;height:" + L.statusBarHeight + "px;border-top:1px solid var(--line);background:var(--chromeSurface);color:var(--muted);font-size:12px;line-height:25px}",
      "& .nr-status svg{position:absolute;top:0;color:var(--chromeMuted)}& .nr-status span{position:absolute;right:52px}",
    ].join("\n").replace(/&(?=[^#\w]|$)/g, "#note-reader");
  }

  function svg(width, height, inner, view, stroke) {
    return '<svg aria-hidden="true" width="' + width + '" height="' + height + '" viewBox="' + (view || "0 0 " + width + " " + height) + '" stroke-width="' + (stroke || 2) + '">' + inner + "</svg>";
  }

  function path(d) {
    return '<path d="' + d + '"/>';
  }

  var KEY = {
    back: svg(20, 20, path("M11.9 5L6.9 10L11.9 15"), "", 2),
    more: svg(44, 44, '<g fill="currentColor" stroke="none"><circle cx="15.8" cy="22" r="1.5"/><circle cx="22" cy="22" r="1.5"/><circle cx="28.2" cy="22" r="1.5"/></g>'),
    share: svg(44, 44, '<g stroke-linecap="butt" stroke-linejoin="miter">' + path("M15.9 21.6V28.7Q15.9 29.8 17 29.8H27.1Q28.2 29.8 28.2 28.7V21.6M22 14.5V24.5M18.2 18.8L22 15L25.7 18.8") + "</g>"),
    move: svg(44, 44, '<rect x="15" y="17.5" width="13.9" height="9.8" rx="1.5"/>' + path("M15.6 16.5H19")),
    compose: svg(22, 22, path("M.5 .16L.27 .16A.13 .13 0 0 0 .14 .29L.14 .73A.13 .13 0 0 0 .27 .86L.71 .86A.13 .13 0 0 0 .84 .73L.84 .5M.42 .58L.44 .45L.76 .13A.078 .078 0 0 1 .87 .24L.55 .56Z"), "0 0 1 1", 0.0909),
    search: svg(18, 18, '<circle cx="7.6" cy="7.6" r="4.8"/>' + path("M11.2 11.2L15 15"), "", 1.5),
    closed: svg(13, 13, path("M5.3 3.2L8.6 6.5L5.3 9.8"), "", 1),
    plus: svg(12, 12, path("M1.8 6H10.2M6 1.8V10.2"), "", 1.5),
    dots: svg(12, 12, '<g fill="currentColor" stroke="none"><circle cx="1.4" cy="6" r="1.1"/><circle cx="6" cy="6" r="1.1"/><circle cx="10.6" cy="6" r="1.1"/></g>'),
    tree: svg(30, 30, '<rect x="8.9" y="9.7" width="12.3" height="10.5" rx="2.2"/><rect x="9.9" y="10.7" width="2.9" height="8.5" rx="1.5" fill="currentColor" stroke="none"/>', "", 1),
    file: svg(13, 13, '<rect x="3.1" y="1.8" width="6.8" height="9.4" rx="1"/>' + path("M5 5.2H7.9M5 7.3H7.9M5 9.3H5.8"), "", 1),
    close: svg(18, 20, path("M6.7 7.7L11.3 12.3M11.3 7.7L6.7 12.3"), "", 1.1),
    crumbBack: svg(24, 24, path("M14 8.7L10.7 12L14 15.3"), "", 1),
    crumbOn: svg(24, 24, path("M9.7 8.7L13 12L9.7 15.3"), "", 1),
    read: svg(17, 17, path("M.06 .5A.486 .486 0 0 1 .94 .5A.486 .486 0 0 1 .06 .5Z") + '<circle cx=".5" cy=".5" r=".165"/>', "0 0 1 1", 0.0882),
    bell: svg(17, 17, path("M.27 .68L.27 .46A.23 .23 0 0 1 .73 .46L.73 .68L.82 .76L.18 .76ZM.42 .84A.08 .08 0 0 0 .58 .84"), "0 0 1 1", 0.0882),
    copy: svg(17, 17, '<rect x=".375" y=".375" width=".5" height=".5" rx=".083"/>' + path("M.208 .625L.167 .625A.042 .042 0 0 1 .125 .583L.125 .167A.042 .042 0 0 1 .167 .125L.583 .125A.042 .042 0 0 1 .625 .167L.625 .208"), "0 0 1 1", 0.0882),
    send: svg(30, 30, '<g stroke-linecap="butt" stroke-linejoin="miter">' + path("M9.7 14.7V20.7Q9.7 21.7 10.7 21.7H19.2Q20.2 21.7 20.2 20.7V14.7M11.8 12.1L15 8.9L18.2 12.1") + '<path d="M15 8.7V17" stroke-width="1.5"/></g>', "", 1),
  };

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
      var folder = folders.length > 0 ? folders[folders.length - 1] : "";
      return '<div class="nr-sheet"><div class="nr-scroll"><div class="nr-note"></div></div></div>' +
        '<div class="nr-phonetop"><a class="nr-back" href="/console/@' + escapeHtml(address.slug) + '" aria-label="Back to Notes"><span class="nr-key">' + KEY.back + '</span>Notes</a><span class="nr-more">' + KEY.more + "</span></div>" +
        '<div class="nr-phonebar" aria-hidden="true"><div class="nr-keys"><div class="nr-capsule nr-edit"><span class="nr-own">' + KEY.share + "</span><span>" + KEY.move + "</span></div>" +
        '<div class="nr-gap nr-edit"></div><div class="nr-field nr-member">' + KEY.search + (folder === "" ? "Search everything" : "Search in " + escapeHtml(folder.charAt(0).toUpperCase() + folder.slice(1))) + "</div>" +
        '<span class="nr-edit nr-compose">' + KEY.compose + "</span></div></div>";
    }
    var crumbs = folders.map(function (each) { return "<b>" + escapeHtml(each) + "</b>"; }).join("<i>/</i>");
    return '<div class="nr-treehead" aria-hidden="true"><span class="nr-box nr-edit">' + KEY.plus + '</span><span class="nr-box">' + KEY.dots + "</span>" + KEY.tree + "</div>" +
      '<div class="nr-treefoot"></div><div class="nr-main"><div class="nr-sheet"><div class="nr-crumbs" aria-hidden="true">' + KEY.crumbBack + KEY.crumbOn + crumbs +
      (folders.length > 0 ? '<i class="nr-edit nr-slash">/</i>' : "") + '<b class="nr-edit">' + name + "</b></div>" +
      '<div class="nr-tools nr-known" aria-hidden="true">' + ["read", "bell", "copy"].map(function (key) { return '<span class="nr-tool">' + KEY[key] + "</span>"; }).join("") + '<span class="nr-tool nr-own">' + KEY.send + "</span></div>" +
      '<div class="nr-scroll"><div class="nr-column nr-note"></div></div></div><div class="nr-tab" aria-hidden="true">' + KEY.file + "<span>" + name + "</span>" + KEY.close + "</div></div>" +
      '<div aria-hidden="true">' + rail() + '<div class="nr-status"><span>@' + escapeHtml(address.slug) + "</span></div></div>";
  }

  var CHIP_KEYS = ["status", "owner", "priority", "due", "estimate", "tags"];

  /** The row the app keeps under the title for the property chips (`noteEditor/chips/PropertyChips.tsx`), empty. */
  function chipsHtml(notePath, rows, compact, writable, escapeHtml) {
    var name = notePath.split("/").pop().toLowerCase();
    if (notePath.indexOf("website/") === 0 || name === "privacy.md" || /\.(html|css)\.md$/.test(name)) return "";
    var set = rows.filter(function (row) { return CHIP_KEYS.indexOf(row.key) !== -1 && row.value !== "" && row.value !== "[]"; });
    var tracks = /^(?:\d+-)?projects\//i.test(notePath);
    var chips = set.map(function (row) { return "<span>" + escapeHtml(row.value.replace(/[[\]]/g, "").slice(0, 40)) + "</span>"; });
    if (writable && (tracks || !compact)) chips.push("<span>Add property</span>");
    return '<div class="nr-chips">' + chips.join("") + "</div>";
  }

  /** Files the app draws as something other than their text: they get the bars, and the app draws the rest. */
  function drawnElsewhere(notePath, kind) {
    return kind !== "note" || /\.(page|excalidraw)\.md$/i.test(notePath) || /(^|\/)(activity|privacy)\.md$/i.test(notePath);
  }

  /** The note's own part of the page: its properties row, its name where the text has none, and its text. */
  function noteHtml(read, options, text) {
    if (drawnElsewhere(read.path, options.kind)) return "";
    var parts = text.split(read.text);
    var rows = text.properties(parts.front);
    var counted = rows.filter(function (row) { return row.key !== "visibility" && row.key !== "starter"; }).length;
    var stated = rows.filter(function (row) { return /^(title|subject|name)$/.test(row.key) && row.value !== ""; })[0];
    var heading = text.firstHeading(parts.body);
    var name = stated && stated.value !== heading ? (options.compact ? stated.value : "") : heading === null && (options.compact || options.writable) ? nameOf(read.path, options.kind) : "";
    return (name === "" ? "" : '<div class="nr-title" role="heading" aria-level="1">' + text.escapeHtml(name) + "</div>") +
      (parts.front.length === 0 ? "" : '<div class="nr-props">' + KEY.closed + "<span>" + (counted === 0 ? "Add a property" : counted === 1 ? "1 property" : counted + " properties") + "</span></div>") +
      '<div class="nr-text">' + text.textHtml(parts.body, { writable: options.writable, under: chipsHtml(read.path, rows, options.compact, options.writable, text.escapeHtml), hidden: parts.front.length > 0 }) + "</div>";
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
    Array.prototype.forEach.call(note.querySelectorAll("[data-columns]"), function (line) {
      line.style.paddingLeft = line.getAttribute("data-columns") + "ch";
      line.style.textIndent = "-" + line.getAttribute("data-columns") + "ch";
    });
  }

  var api = {
    LIGHT: LIGHT, DARK: DARK, LIGHT_SHADOW: LIGHT_SHADOW, DARK_SHADOW: DARK_SHADOW, LAYOUT: LAYOUT, FACE: FACE,
    isCompact: isCompact, css: css, frameHtml: frameHtml, noteHtml: noteHtml, drawFrame: drawFrame, setRole: setRole, drawNote: drawNote,
  };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  else window.__noteReaderPage = api;
})();

/**
 * @jest-environment jsdom
 */

/**
 * THE QUICK COPY STANDS WHERE THE APP WILL STAND.
 *
 * `public/note-reader-page.js` draws the app's bars and a note's text before the app has started, and it is a plain
 * file that can import nothing. So its numbers are held to the tokens here: change a bar's height, the reading
 * measure or a colour in the app and this fails, naming the number to change beside it. Without this the quick copy
 * drifts quietly and the page jumps again when the app takes over (Dev, 2026-12-22: "its a jarring transition").
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { drawIcon } from "../features/design/components/icons";
import { strokeFor, type IconName } from "../features/design/components/Icon";
import { layout, pointerType, radii, touchType } from "../features/design/tokens";
import { darkColors, lightColors } from "../features/design/tokens/colors";
import { darkShadows, lightShadows } from "../features/design/tokens/shadows";
import { liveEditorCss } from "../features/console/files/liveEditorWeb/stylesheet";
import { GAPS } from "../features/console/files/livePreview/rhythm";
import { noteChips } from "../features/console/files/noteEditor/chips/chipModel";
import { RAIL_PAGE_APPS, RAIL_PANEL_APPS } from "../features/console/aside/railApps";
import { kindOf } from "@context/shared/src/fileKinds.cjs";
import { densityFor } from "../features/app/density";

type Palette = Record<string, string>;
interface Read { path: string; text: string; readOnly: boolean }
const page = require("../public/note-reader-page.js") as {
  LIGHT: Palette; DARK: Palette; LIGHT_SHADOW: string; DARK_SHADOW: string;
  LAYOUT: Record<string, number>;
  css(): string;
  isCompact(page: unknown): boolean;
  drawFrame(el: HTMLElement, address: { slug: string; path: string; kind: string }, page: unknown, text: unknown): void;
  setRole(el: HTMLElement, role: string): void;
  drawNote(el: HTMLElement, read: Read, text: unknown): void;
  details(front: string[], now: number, values: unknown): [string, string][];
  ICONS: Record<string, [number, ...unknown[]]>;
  piece(size: number, each: unknown): [number, number, number, number, string];
};
const text = require("../public/note-reader-text.js") as { values: unknown };

const PHONE = { innerWidth: 390, matchMedia: () => ({ matches: false }) };
const DESK = { innerWidth: 1440, matchMedia: () => ({ matches: true }) };

afterEach(() => {
  document.body.innerHTML = "";
});

function draw(read: Partial<Read>, { on = PHONE as unknown, role = "owner" } = {}) {
  const note: Read = { path: "projects/launch/brief.md", text: "# Brief\n\nWords", readOnly: false, ...read };
  const el = document.createElement("div");
  el.id = "note-reader";
  el.hidden = true;
  el.dataset.kind = kindOf(note.path);
  document.body.append(el);
  page.drawFrame(el, { slug: "alpha", path: note.path, kind: kindOf(note.path) }, on, text);
  const before = el.textContent;
  page.setRole(el, role);
  page.drawNote(el, note, text);
  return { el, before, at: (selector: string) => el.querySelector<HTMLElement>(selector) };
}

describe("its numbers are the app's", () => {
  test("the colours and shadows", () => {
    for (const name of Object.keys(page.LIGHT)) {
      expect([name, page.LIGHT[name]]).toEqual([name, (lightColors as unknown as Palette)[name]]);
      expect([name, page.DARK[name]]).toEqual([name, (darkColors as unknown as Palette)[name]]);
    }
    expect(page.LIGHT_SHADOW).toBe(lightShadows.floating);
    expect(page.DARK_SHADOW).toBe(darkShadows.floating);
  });

  test("the measures", () => {
    const { asideRail, ...tokens } = page.LAYOUT;
    for (const [name, value] of Object.entries(tokens)) expect([name, value]).toEqual([name, (layout as unknown as Record<string, number>)[name]]);
    expect(asideRail).toBe(48);
    expect(liveEditorCss(lightColors)).toContain(`padding: 12px ${layout.noteMargin}px 96px;`);
    expect(liveEditorCss(lightColors)).toContain(`padding: 24px ${layout.notePadX}px 160px;`);
    // The editor's own content adds 4 above and below.
    expect(page.css()).toContain("#note-reader.nr-desk .nr-text{font-size:16px;line-height:24px;padding:28px 0 164px}");
  });

  test("the bars' icons, piece by piece", () => {
    const names: Record<string, IconName> = {
      back: "chevronLeft", more: "more", share: "share", plus: "plus", dots: "more", tree: "panelLeft", file: "file", close: "close",
      crumbBack: "chevronLeft", crumbOn: "chevronRight", tool: "more", sun: "sun",
    };
    expect(Object.keys(page.ICONS)).toEqual(Object.keys(names));
    for (const [name, [size, ...pieces]] of Object.entries(page.ICONS)) {
      const app = [drawIcon[names[name]!](size, strokeFor(size), "ink")].flat(2) as unknown as { props: { style: Record<string, unknown> } }[];
      expect([name, pieces.length]).toEqual([name, app.length]);
      app.forEach(({ props: { style } }, at) => {
        const [left, top, width, height, rest] = page.piece(size, pieces[at]);
        for (const [key, value] of Object.entries({ left, top, width, height })) expect([name, at, key, value]).toEqual([name, at, key, expect.closeTo(style[key] as number, 5)]);
        const turn = (style.transform as { rotate: string }[] | undefined)?.[0]?.rotate;
        expect([name, at, /rotate\((.*?)\)/.exec(rest)?.[1]]).toEqual([name, at, turn]);
        expect([name, at, rest.includes("background")]).toEqual([name, at, style.backgroundColor === "ink"]);
        const weight = [style.borderWidth, style.borderTopWidth, style.borderBottomWidth].find((each) => each !== undefined);
        if (weight !== undefined) expect(rest).toContain(`${weight}px`);
        const corner = style.borderRadius ?? style.borderBottomLeftRadius;
        if (corner !== undefined) expect([name, at, Number(/border-radius:(?:0 0 )?([\d.]+)px/.exec(rest)?.[1])]).toEqual([name, at, expect.closeTo(corner as number, 5)]);
      });
    }
  });

  test("an open tab's slanted name keeps the room its last letter leans into", () => {
    const strip = readFileSync(join(__dirname, "../features/console/files/TabStrip.tsx"), "utf8");
    expect(strip).toContain('labelPreview: { fontStyle: "italic", paddingRight: 3 }');
    expect(page.css()).toContain(".nr-tab b{padding-right:3px;");
  });

  test("the type", () => {
    const css = page.css();
    const editor = liveEditorCss(lightColors);
    expect(css).toContain(`#note-reader.nr-phone .nr-text{font-size:${touchType.body}px;line-height:26px;`);
    expect(editor).toContain(`font-size: ${touchType.body}px;\n    line-height: 26px;`);
    expect(css).toContain(`#note-reader.nr-phone .nr-h1{font-size:${touchType.noteTitle}px}#note-reader.nr-phone .nr-h2{font-size:${touchType.h2}px}`);
    expect(css).toContain(`-4px;font-size:${touchType.noteTitle}px;line-height:34px}`);
    expect(css).toContain(`-4px;font-size:${pointerType.noteTitle}px;line-height:40px}`);
    for (const [size, height] of [["2em", "1.25"], ["1.4375em", "1.22"], ["1.1875em", "1.27"]]) {
      expect(editor).toContain(`font-size: ${size}; line-height: ${height};`);
      expect(css).toContain(`font-size:${size};line-height:${height}`);
    }
  });

  test("the air between blocks, the details line and the boxes", () => {
    const css = page.css();
    const editor = liveEditorCss(lightColors);
    for (const gap of GAPS) {
      expect(editor).toContain(`.cm-lp-gap-${gap} { line-height: ${gap}px; }`);
      expect(css).toContain(`.nr-gap-${gap}{min-height:${gap}px;line-height:${gap}px}`);
      expect(css).toContain(`.nr-space-${gap}{padding-top:${gap}px}`);
    }
    expect(editor).toContain(".cm-lp-property-slot { padding: 8px 0 16px;");
    expect(css).toContain(".nr-details{padding:8px 0 16px;");
    expect(editor).toContain(".cm-lp-property-slot-untitled { padding: 0 0 20px; }");
    expect(editor).toContain(".cm-lp-property-slot-untitled > * { position: relative; top: -12px; }");
    expect(css).toContain(".nr-untitled .nr-details{position:relative;top:-12px;padding:0 0 20px}");
    expect(editor).toContain(".cm-lp-property-slot-untitled { padding: 0 0 32px; }");
    expect(css).toContain(".nr-phone .nr-untitled .nr-details{top:0;padding:0 0 32px}");
    expect(editor).toContain(".cm-lp-callout-head { padding-top: 12px; }");
    expect(css).toContain(`.nr-first{border-radius:${radii.sm}px ${radii.sm}px 0 0;padding-top:12px;`);
    expect(editor).toContain(".cm-lp-fence-head, .cm-lp-fence-tail { line-height: 16px; min-height: 16px; }");
    expect(css).toContain(".nr-head{min-height:16px;line-height:16px;");
  });

  test("a table's rows, first column and gutter are the editor's own", () => {
    const css = page.css();
    const editor = liveEditorCss(lightColors);
    expect(editor).toMatch(/\.cm-lp-grid-plain \.cm-lp-grid-table td\[data-lp-row\] \{\s*padding: 8px 16px 8px 0;/);
    expect(css).toContain(".nr-grid td{padding:8px 16px 8px 0;");
    expect(editor).toMatch(/th\[data-lp-row\] \{\s*padding: 0 16px 8px 0;/);
    expect(css).toContain(".nr-grid th{padding:0 16px 8px 0;");
    // As much air before writing is switched on as the column handles take after, so the table never moves.
    expect(editor).toContain("--grid-gutter: 20px; padding: 12px 0 0;");
    expect(editor).toContain(".cm-lp-grid-strip th { height: 12px;");
    expect(editor).toMatch(/@media \(max-width: 480px\) \{\s*\.cm-lp-grid-plain \{ padding-top: 0; \}/);
    expect(css).toContain(".nr-grid{padding:12px 0 0;");
    expect(css).toContain(".nr-phone .nr-grid{padding-top:0}");
    expect(css).toContain(".nr-gutter{width:20px;");
    expect(editor).toContain('.cm-lp-grid-plain tbody tr { display: block; position: relative; padding: 10px 0;');
    expect(css).toContain(".nr-phone .nr-grid tr{display:block;padding:10px 0;");
  });

  test("a phone card's column label is in the flow above its value, so a long heading never overlaps or spills", () => {
    const editor = liveEditorCss(lightColors);
    const from = editor.indexOf("td[data-lp-row]:not([data-lp-column=\"0\"])::before");
    const label = editor.slice(from, editor.indexOf("The handles", from));
    expect(label).toContain("content: attr(data-lp-label);");
    expect(label).toContain("display: block;");
    expect(label).not.toMatch(/position:\s*absolute|width:\s*88px|line-height:\s*26px/);
    const css = page.css();
    expect(css).toContain(".nr-phone .nr-grid td[data-label]::before{content:attr(data-label);display:block;overflow-wrap:anywhere;");
    expect(css).not.toContain("flex:none;width:88px");
  });

  test("the rail's icons, in number", () => {
    const { el } = draw({}, { on: DESK });
    const apps = RAIL_PANEL_APPS.filter((app) => ["meetings", "tex", "vault"].includes(app)).length + RAIL_PAGE_APPS.length;
    expect(el.querySelectorAll(".nr-rail span")).toHaveLength(apps + 1);
  });

  test("which layout is drawn, by the app's own rule", () => {
    for (const width of [390, 879, 880, 1180, 1440]) {
      for (const computer of [false, true]) {
        const here = page.isCompact({ innerWidth: width, matchMedia: () => ({ matches: computer }) });
        expect([width, computer, here]).toEqual([width, computer, densityFor(width, computer) === "compact"]);
      }
    }
    expect(page.isCompact({ innerWidth: 700, desktop: {} })).toBe(false);
  });
});

describe("the bars", () => {
  test("stand on a phone before the note is read, and ‹ works meanwhile", () => {
    const { el, before, at } = draw({});
    expect(el.hidden).toBe(false);
    expect(before).toContain("Notes");
    expect(before).not.toContain("Words");
    expect(at("a.nr-back")!.getAttribute("href")).toBe("/console/@alpha");
    expect(el.textContent).toContain("Words");
  });

  test("a computer gets the tab, the path, the tree's column and the rail", () => {
    const { at } = draw({ path: "1-projects/launch/2-brief.md" }, { on: DESK });
    expect(at(".nr-tab")!.textContent).toBe("brief");
    expect(at(".nr-crumbs")!.textContent).toBe("projects/launch");
    expect(at(".nr-bar .nr-share")!.textContent).toBe("Share");
    expect(at(".nr-treehead")).not.toBeNull();
    expect(at(".nr-phonetop")).toBeNull();
  });

  test("the role decides the controls, and a note nobody writes is drawn as a reader's", () => {
    expect(draw({}).el.dataset.role).toBe("owner");
    expect(draw({}, { role: "editor" }).el.dataset.role).toBe("editor");
    expect(draw({}, { role: "something new" }).el.dataset.role).toBe("member");
    expect(draw({ readOnly: true }).el.dataset.role).toBe("member");
  });

  test("a control waits for a role that has it, and is never shown to somebody it is refused to", () => {
    for (const on of [PHONE, DESK]) {
      const { el } = draw({}, { on });
      const shown = (role: string | null) => {
        if (role === null) el.removeAttribute("data-role");
        else page.setRole(el, role);
        const seen = (selector: string) => [...el.querySelectorAll(selector)].map((each) => {
          for (let at: Element | null = each; at !== null && at !== el; at = at.parentElement) {
            if (getComputedStyle(at).visibility === "hidden") return false;
          }
          return true;
        });
        return { own: seen(".nr-own"), edit: seen(".nr-edit") };
      };
      const all = shown("owner");
      const counts = Object.fromEntries(Object.entries(all).map(([key, each]) => [key, each.length]));
      expect(counts).toEqual({ own: 1, edit: on === PHONE ? 0 : 1 });
      expect(Object.values(all).flat().every(Boolean)).toBe(true);
      expect(Object.values(shown(null)).flat().some(Boolean)).toBe(false);
      expect(shown("editor")).toEqual({ ...all, own: [false] });
      expect(shown("member")).toEqual({ own: [false], edit: all.edit.map(() => false) });
    }
  });

  test("a name in the address cannot add markup", () => {
    const { el } = draw({ path: 'projects/<img src=x onerror="alert(1)">/<b>x.md' }, { on: DESK });
    expect(el.querySelector("img, .nr-main b b")).toBeNull();
  });
});

describe("the note between them", () => {
  test("draws the details line as the app will, and keeps its room when it is empty", () => {
    const line = (front: string, path = "projects/a.md") =>
      [...(draw({ path, text: front === "" ? "# A" : `---\n${front}\n---\n# A` }).at(".nr-details")?.querySelectorAll("span") ?? [])].map((each) => each.textContent);
    expect(line("status: in-progress\nowner: Sam\nvisibility: team\npriority: P1\nestimate: m\nnote: x")).toEqual(["Sam", "On track", "P1", "2 more"]);
    expect(line("note: x")).toEqual(["1 property"]);
    expect(line("a: 1\nb: 2")).toEqual(["2 properties"]);
    expect(draw({}).at(".nr-details")!.textContent).toBe("");
    expect(draw({ path: "website/a.md" }).at(".nr-details")).toBeNull();
    expect(line("title: Home", "website/a.md")).toEqual(["1 property"]);
  });

  test("reads each detail as the app's own model does", () => {
    const now = new Date(2026, 11, 22, 9).getTime();
    for (const front of [
      "owner: Sam", "owner: [Sam, Alex, sam]", "owner:\n  - Sam\n  - \"Al, ex\"\nstatus: blocked", "owner: Sam # lead",
      "due: 2026-12-22", "due: 2026-12-25", "due: 2026-12-29", "due: 2026-12-01", "due: 2027-02-03", "due: 2026-02-31", "due: soon",
      "status: In Progress", "status: on-track", "status: 'waiting_on Lin'", "priority: p0", "priority: high", "estimate: xl", "estimate: big",
      "tags: [a, b]", "tags: a, b", "tags:\n- a\n- b", "team:\n  owner: Sam",
    ]) {
      const chips = noteChips(`---\n${front}\n---\n# A`, now).set.map((chip) => [chip.key, chip.label]);
      expect([front, page.details(front.split("\n"), now, text.values)]).toEqual([front, chips]);
    }
  });

  test("names a note whose text has no title, as the app does", () => {
    expect(draw({ text: "Only words" }).at(".nr-title")!.textContent).toBe("brief");
    expect(draw({ text: "---\ntitle: Stated\n---\n# Other" }).at(".nr-title")!.textContent).toBe("Stated");
    expect(draw({ text: "---\ntitle: Same\n---\n# Same" }).at(".nr-title")).toBeNull();
    expect(draw({}).at(".nr-title")).toBeNull();
  });

  test("a file the app draws as something else gets the bars alone", () => {
    for (const path of ["a/b.csv", "a/b.page.md", "a/b.excalidraw.md", "activity.md", "privacy.md"]) {
      expect(draw({ path, text: "secret,source" }).el.textContent).not.toContain("secret");
    }
  });

  test("a list item's indent is set on the line, not written as a style attribute in its markup", () => {
    const line = draw({ text: "- one" }).at("[data-hang]")!;
    expect(line.style.paddingLeft).toBe("24px");
    expect(line.style.textIndent).toBe("-24px");
  });
});

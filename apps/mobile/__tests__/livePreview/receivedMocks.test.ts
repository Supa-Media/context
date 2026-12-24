/**
 * @jest-environment jsdom
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { decorationsFor, HtmlPreviewWidget, markdownLanguage } from "../../features/console/files/livePreview";
import { mockHost } from "../../features/console/files/mockFrame/host";
import { responsesMarker } from "../../../mcp/src/forms/render.js";
import { panelText } from "../../features/console/files/folderPage/panel/panelModel";
import { drawnStill, RECEIVED_MARKER } from "../../features/console/files/mockFrame/received";
import { MockFrameWidget, MockGapWidget, StillMockWidget } from "../../features/console/files/mockFrame/widget";
import { parsed } from "./fixtures";

/**
 * MOCKS IN A NOTE THAT WAS RECEIVED ARE DRAWN STILL
 * (`docs/decisions/app-and-console/live-mocks.md`, "A received note's mocks are drawn still").
 *
 * That nothing runs in the still preview is a browser's to show:
 * `e2e/webkit/htmlPreview.spec.ts`, since jsdom enforces no sandbox.
 */

const REPO = join(__dirname, "../../../..");
const MOCKS = "# Note\n\n```html-preview height=200\n<b>inline</b>\n```\n\n![[page.html]]\n\n![[plans/other.html|mobile]]\n\nafter";
const FRONT = '---\ntrust: "untrusted"\norigin: "inbound-email"\n---\n\n';
const marked = (kind: string) => `<!-- ${RECEIVED_MARKER}${kind} begin n1 -->\n\n${MOCKS}\n\n<!-- ${RECEIVED_MARKER}${kind} end n1 -->\n`;
const MARKED = marked("inbound-email");

function widgets(doc: string, read: (path: string) => Promise<string | null> = async () => null): { toDOM(): HTMLElement }[] {
  const state = parsed(EditorState.create({
    doc,
    selection: { anchor: doc.length },
    extensions: [markdownLanguage(), mockHost.of({ origin: "https://context-embed.example.workers.dev", notePath: () => "inbox/a.md", read })],
  }));
  const found: { toDOM(): HTMLElement }[] = [];
  decorationsFor(state).between(0, doc.length, (_from, _to, value) => {
    const widget = (value.spec as { widget?: unknown }).widget;
    if ([HtmlPreviewWidget, MockFrameWidget, StillMockWidget, MockGapWidget].some((kind) => widget instanceof kind)) found.push(widget as { toDOM(): HTMLElement });
  });
  return found;
}

const kinds = (doc: string) => widgets(doc).map((widget) => widget.constructor);
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => document.body.replaceChildren());

describe("a received note", () => {
  test("draws a fence and both kinds of embed still, by either mark", () => {
    const still = [HtmlPreviewWidget, StillMockWidget, StillMockWidget];
    expect(kinds(FRONT + MOCKS)).toEqual(still);
    expect(kinds(MARKED)).toEqual(still);
    expect(kinds(FRONT + MARKED)).toEqual(still);
  });

  test("stays still in the folder's side panel, which shows a note without its front matter", () => {
    for (const kind of ["inbound-email", "communication", "calendar-event"]) {
      const shown = panelText(`${FRONT}# Day\n\n${marked(kind)}`, "Day");
      expect(shown).not.toContain("trust:");
      expect(kinds(shown)).toEqual([HtmlPreviewWidget, StillMockWidget, StillMockWidget]);
    }
  });

  test("a form's answers are still, by the line the gateway writes over them", () => {
    const line = responsesMarker({ id: "rsvp", layout: "sections" });
    expect(kinds(`${line}\n\n${MOCKS}`)).toEqual([HtmlPreviewWidget, StillMockWidget, StillMockWidget]);
  });

  test("an embedded file is drawn in the frame that allows nothing, never the sandbox's", async () => {
    const asked: string[] = [];
    const [, page, other] = widgets(FRONT + MOCKS, async (path) => (asked.push(path), "<i>file</i>"));
    for (const widget of [page, other]) {
      const dom = widget.toDOM();
      document.body.append(dom);
      await settled();
      const frames = dom.querySelectorAll("iframe");
      expect(frames).toHaveLength(1);
      expect(frames[0].getAttribute("sandbox")).toBe("");
      expect(frames[0].hasAttribute("src")).toBe(false);
      expect(frames[0].getAttribute("srcdoc")).toContain("<i>file</i>");
    }
    expect(asked).toEqual(["inbox/page.html", "plans/other.html"]);
  });

  test("a file that cannot be read is the named gap it always was", async () => {
    const dom = widgets(FRONT + MOCKS)[1].toDOM();
    await settled();
    expect(dom.textContent).toBe("Embed not found: inbox/page.html");
    expect(dom.querySelector("iframe")).toBeNull();
  });
});

describe("every other note", () => {
  test("keeps its live mocks", () => {
    const live = [MockFrameWidget, MockFrameWidget, MockFrameWidget];
    expect(kinds(MOCKS)).toEqual(live);
    expect(kinds(`---\ntrust: trusted\ntitle: untrusted\n---\n\n${MOCKS}`)).toEqual(live);
    // Front matter's own key, not the same words in the note.
    expect(kinds(`${MOCKS}\n\ntrust: untrusted\n\nend`)).toEqual(live);
  });
});

test("the marks are read as the notes that carry them write them", () => {
  for (const line of ["trust: untrusted", 'trust: "untrusted"', "trust: 'untrusted'  "]) expect(drawnStill(`---\nx: 1\n${line}\n---\n`)).toBe(true);
  const email = readFileSync(join(REPO, "infra/email-worker/src/note.ts"), "utf8");
  const synced = readFileSync(join(REPO, "packages/communications/src/note.js"), "utf8");
  const calendar = readFileSync(join(REPO, "packages/communications/src/calendar/render.js"), "utf8");
  for (const source of [email, synced, calendar]) expect(source).toMatch(new RegExp(`FENCE_MARKER = "${RECEIVED_MARKER}[a-z-]+"`));
  expect(email).toContain('`trust: ${yamlString("untrusted")}`');
});

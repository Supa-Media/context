/**
 * `/` at the start of a line offers what the line can be.
 *
 * An empty note says "press / for headings, lists and tasks" (UI guide,
 * section 12), and until 2026-12-30 nothing answered. Only at the start of a
 * line's words, so `and/or`, a date and a path are typed as they always were,
 * and Escape or a letter that matches nothing leaves the `/` as text.
 *
 * It is another source for the one list the editor has (`linkComplete.ts`), and
 * each choice runs the command the bar and the right-click menu run.
 */

import { startCompletion, type Completion, type CompletionResult, type CompletionSource } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import type { IconName } from "../../../design/components/icons/names";
import { withIcon } from "../completionList";
import { inLiteral } from "../emoji/emojiInline";
import { frontmatterRange } from "../livePreview/frontmatter";
import { insertTable } from "../markdownFormat";
import { setHeading, toggleLineKind } from "./lineKind";

interface Choice {
  readonly label: string;
  /** Its drawing: the one the same act has in every other menu. */
  readonly icon: IconName;
  /** What typing it by hand looks like, shown beside the name. */
  readonly typed: string;
  /** Other words somebody may look for it by. */
  readonly also: string;
  /** The lines it can be chosen on besides an ordinary one: it changes their kind, or goes in their words. */
  readonly on: string;
  readonly run: (view: EditorView) => void;
}

function write(view: EditorView, text: string, caret: number): void {
  const { head } = view.state.selection.main;
  view.dispatch({ changes: { from: head, insert: text }, selection: { anchor: head + caret }, scrollIntoView: true, userEvent: "input" });
}

const CHOICES: readonly Choice[] = [
  { label: "Heading 1", icon: "heading", typed: "#", also: "title h1", on: "heading", run: (view) => setHeading(view, "# ", false) },
  { label: "Heading 2", icon: "heading", typed: "##", also: "h2", on: "heading", run: (view) => setHeading(view, "## ", false) },
  { label: "Heading 3", icon: "heading", typed: "###", also: "subheading h3", on: "heading", run: (view) => setHeading(view, "### ", false) },
  { label: "Checklist", icon: "checkCircle", typed: "- [ ]", also: "task todo checkbox to-do", on: "heading item quote", run: (view) => toggleLineKind(view, "- [ ] ") },
  { label: "Bulleted list", icon: "bulletList", typed: "-", also: "bullets ul unordered", on: "heading item quote", run: (view) => toggleLineKind(view, "- ") },
  { label: "Numbered list", icon: "numberList", typed: "1.", also: "ol ordered", on: "heading item quote", run: (view) => toggleLineKind(view, "1. ") },
  { label: "Quote", icon: "reply", typed: ">", also: "blockquote", on: "heading", run: (view) => toggleLineKind(view, "> ") },
  { label: "Table", icon: "table", typed: "|---|", also: "grid columns rows", on: "", run: (view) => void insertTable(view, 2, 3) },
  { label: "Code block", icon: "brackets", typed: "```", also: "fence snippet", on: "", run: (view) => write(view, "```\n\n```", 4) },
  { label: "Divider", icon: "minus", typed: "---", also: "line rule hr separator", on: "", run: (view) => write(view, "---\n", 4) },
];

const LINK: Choice = {
  label: "Link to a note",
  icon: "link",
  typed: "[[",
  also: "page mention wiki",
  on: "item quote",
  run: (view) => {
    write(view, "[[]]", 2);
    startCompletion(view);
  },
};

/** What a line is before its words: how its marker is typed (`""` for an ordinary one), and which kind that is. */
interface LineIs {
  readonly typed: string;
  readonly on: "" | "heading" | "item" | "quote";
}

/**
 * What `/` and the letters after it match: a name, or any word of it, that
 * starts with them, and after those the other words it goes by. What the line
 * already is, is not a choice.
 */
export function slashChoices(query: string, line: LineIs, links: boolean): Choice[] {
  const wanted = query.toLowerCase();
  const starts = (words: string): boolean => words.startsWith(wanted) || words.split(" ").some((word) => word.startsWith(wanted));
  const offered = [...CHOICES, ...(links ? [LINK] : [])].filter(
    (choice) => (line.on === "" || choice.on.split(" ").includes(line.on)) && choice.typed !== line.typed,
  );
  const named = offered.filter((choice) => starts(choice.label.toLowerCase()));
  return [...named, ...offered.filter((choice) => !named.includes(choice) && starts(choice.also))];
}

const OPENED =
  /^([ \t]*(?:>[ \t]?)*(?:(#{1,6})[ \t]+|([-*+]|\d{1,9}[.)])[ \t]+(\[[ xX]\][ \t]+)?)?)\/([a-z0-9][a-z0-9 ]{0,20})?$/i;

/** The `/query` a caret is at the end of at the start of a line's words, or `null`. */
export function openSlash(before: string): { from: number; query: string; line: LineIs } | null {
  const match = OPENED.exec(before);
  if (match === null) return null;
  const [, start = "", heading, item, box, query = ""] = match;
  const line: LineIs =
    item !== undefined
      ? { typed: box !== undefined ? "- [ ]" : /\d/.test(item) ? "1." : "-", on: "item" }
      : start.includes(">")
        ? { typed: ">", on: "quote" }
        : { typed: heading ?? "", on: heading === undefined ? "" : "heading" };
  return { from: start.length, query, line };
}

export function slashSource(links: boolean): CompletionSource {
  return ({ state, pos }): CompletionResult | null => {
    if (state.readOnly) return null;
    const line = state.doc.lineAt(pos);
    const open = openSlash(state.sliceDoc(line.from, pos));
    if (open === null) return null;
    const front = frontmatterRange(state.doc.toString());
    if (inLiteral(state, line.from + open.from, front)) return null;
    const options = slashChoices(open.query, open.line, links).map(
      (choice): Completion =>
        withIcon(
          {
            label: choice.label,
            detail: choice.typed,
            apply: (view, _completion, from, to) => {
              view.dispatch({ changes: { from, to }, selection: { anchor: from }, userEvent: "input.complete" });
              choice.run(view);
            },
          },
          choice.icon,
          { hint: true },
        ),
    );
    return options.length === 0 ? null : { from: line.from + open.from, options, filter: false };
  };
}

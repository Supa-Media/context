/**
 * How the editor's one list looks and where it goes: the notes behind `[[`,
 * the choices behind `/`, emoji, a form's words and a plugin's suggestions.
 *
 * It is the app's menu (`design/components/Menu`), drawn outside React: the
 * same paper, shadow, corner, row heights, hairlines, lit row and drawings. Its
 * colours come from `--lp-*` for the reason `noteLinks`' theme states: inside
 * the iOS WebView a colour imported here would be the build's, not the viewer's.
 * The tokens come from their own files: `design/tokens` brings React Native, which
 * the guest's bundle cannot hold.
 */

import { currentCompletions, setSelectedCompletion, type Completion } from "@codemirror/autocomplete";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, tooltips } from "@codemirror/view";
import type { IconName } from "../../design/components/icons/names";
import { ICON_SIZE, MIN_WIDTH, PADDING, PADDING_X, ROW_REACH, TIGHT_ROW_HEIGHT, TOUCH_ROW_MIN_HEIGHT } from "../../design/components/menuGeometry";
import { MARGIN } from "../../design/components/popoverPlacement";
import { layout } from "../../design/tokens/layout";
import { motion } from "../../design/tokens/motion";
import { radii } from "../../design/tokens/radii";
import { pointerType, touchType } from "../../design/tokens/typeScale";
import { drawnIcon } from "./drawnIcon";

/** The app's menu shadow, which each host of the editor fills in from its tokens. */
const MENU_SHADOW = "var(--lp-menu-shadow)";

const icons = new WeakMap<Completion, IconName>();
/** The options whose `detail` is what typing it by hand looks like, which is said only where there are keys. */
const typed = new WeakSet<Completion>();

/** An option with one of the app's icons in front of it. */
export function withIcon(completion: Completion, icon: IconName, { hint = false } = {}): Completion {
  icons.set(completion, icon);
  if (hint) typed.add(completion);
  return completion;
}

/** The most of a folder a row says on a phone; the rest is cut from its middle. */
const FOLDER_LETTERS = 28;

/** A long folder with its middle left out: the end of it tells two notes of one name apart. */
export function shortFolder(folder: string): string {
  if (folder.length <= FOLDER_LETTERS) return folder;
  const [first = "", ...rest] = folder.split("/");
  let tail = "";
  for (const part of rest.reverse()) {
    if (`${first}/…/${part}${tail}`.length > FOLDER_LETTERS) break;
    tail = `/${part}${tail}`;
  }
  return tail === "" ? `…${folder.slice(1 - FOLDER_LETTERS)}` : `${first}/…${tail}`;
}

/** What a row says in full, for when it is held under the pointer. */
const whole = new WeakMap<Completion, string>();

export function withWhole(completion: Completion, text: string): Completion {
  whole.set(completion, text);
  return completion;
}

export const iconOption = {
  position: 20,
  render(completion: Completion): Node | null {
    const icon = icons.get(completion);
    return icon === undefined ? null : drawnIcon(icon, "cm-choice-icon");
  },
};

export const optionClass = (completion: Completion): string => (typed.has(completion) ? "cm-choice-typed" : "");

/**
 * The room the list may use: what can be seen, a little in from its edges. A
 * phone's keyboard and the row of keys over it lie on top of the page, and so
 * does the bar at its head; a list placed under either is a list nobody sees.
 */
export function seen(view: EditorView): { top: number; left: number; bottom: number; right: number } {
  const { documentElement: page, defaultView } = view.dom.ownerDocument;
  const covered = Math.max(0, ...view.state.facet(EditorView.scrollMargins).map((margin) => margin(view)?.bottom ?? 0));
  const keyboard = defaultView?.visualViewport;
  const head = view.dom.closest('[data-testid="note-scroll"]')?.getBoundingClientRect().top ?? 0;
  return {
    top: Math.max(0, head) + MARGIN,
    left: MARGIN,
    right: page.clientWidth - MARGIN,
    bottom: Math.min(page.clientHeight, keyboard == null ? Infinity : keyboard.offsetTop + keyboard.height) - covered - MARGIN,
  };
}

/** The row under a moving pointer is the lit one, as in every menu: one lit row, whichever moved it. */
const pointer = ViewPlugin.define((view) => {
  const move = (event: MouseEvent): void => {
    const row = (event.target as Element).closest?.(".cm-tooltip-autocomplete li[id]");
    const index = Number(/-(\d+)$/.exec(row?.id ?? "")?.[1] ?? NaN);
    if (Number.isNaN(index)) return;
    const option = currentCompletions(view.state)[index];
    if (option !== undefined && (row as HTMLElement).title === "") (row as HTMLElement).title = whole.get(option) ?? "";
    if (row!.getAttribute("aria-selected") === "true") return;
    view.dispatch({ effects: setSelectedCompletion(index) });
  };
  view.dom.addEventListener("mousemove", move);
  return { destroy: () => view.dom.removeEventListener("mousemove", move) };
});

const LIST = ".cm-tooltip.cm-tooltip-autocomplete";
const TOUCH = `@media (max-width: ${layout.narrowBreakpoint - 0.02}px) and (pointer: coarse)`;
const TEXT_AT = PADDING_X + ICON_SIZE + 12;

const theme = EditorView.theme({
  [LIST]: {
    border: "0",
    padding: `${PADDING}px 0`,
    borderRadius: `${radii.popup}px`,
    background: "var(--lp-menu)",
    color: "var(--lp-content)",
    boxShadow: MENU_SHADOW,
    boxSizing: "border-box",
    overflow: "hidden",
    animation: `cm-choices-in ${motion.layoutMs}ms ${motion.ease}`,
  },
  "@keyframes cm-choices-in": { from: { opacity: "0" }, to: { opacity: "1" } },
  "@media (prefers-reduced-motion: reduce)": { [LIST]: { animation: "none" } },
  [`${LIST} > ul`]: {
    fontFamily: "var(--lp-ui)",
    fontSize: `${pointerType.ui}px`,
    lineHeight: "18px",
    minWidth: `${MIN_WIDTH}px`,
    // Narrower than a phone and no wider than a comfortable read.
    maxWidth: `min(calc(100vw - ${2 * MARGIN}px), 34em)`,
    maxHeight: `min(${TIGHT_ROW_HEIGHT * 11}px, 60vh)`,
  },
  [`${LIST} > ul > li`]: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: "12px",
    boxSizing: "border-box",
    minHeight: `${TIGHT_ROW_HEIGHT}px`,
    padding: `6px ${PADDING_X}px`,
  },
  [`${LIST} > ul > li[aria-selected]`]: { background: "none", color: "var(--lp-content)" },
  // The lit row, inside the row's edges, as a menu's is.
  [`${LIST} > ul > li[aria-selected]::before`]: {
    content: '""',
    position: "absolute",
    inset: `3px ${PADDING_X - ROW_REACH}px`,
    borderRadius: `${radii.control}px`,
    background: "var(--lp-line)",
    zIndex: "0",
  },
  [`${LIST} > ul > li + li::after`]: {
    content: '""',
    position: "absolute",
    top: "0",
    left: `${PADDING_X}px`,
    right: `${PADDING_X}px`,
    height: "1px",
    background: "var(--lp-line)",
  },
  [`${LIST} > ul > li:has(.cm-choice-icon)::after`]: { left: `${TEXT_AT}px` },
  [`${LIST} > ul > li > *`]: { position: "relative", zIndex: "1" },
  ".cm-choice-icon": { flex: "none", width: `${ICON_SIZE}px`, height: `${ICON_SIZE}px`, color: "var(--lp-accent)" },
  /*
    A ROW STAYS INSIDE THE EDITOR, and it took a plugin to find out that it did
    not. A plugin's suggestion is whatever its own `renderSuggestion` drew, and
    Bible Reference's is the verse: two hundred characters on one unwrapped
    line, so the list ran off the right of the screen. Wrapped and clamped
    rather than ellipsised: a verse cut off at one line is a suggestion nobody
    can tell from the next one, and three lines is enough to choose by.
  */
  [`${LIST} > ul > li > .cm-completionLabel`]: {
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: "3",
    overflow: "hidden",
    whiteSpace: "normal",
    overflowWrap: "anywhere",
  },
  ".cm-completionDetail": {
    marginLeft: "auto",
    minWidth: "0",
    flexShrink: "0",
    fontStyle: "normal",
    fontSize: `${pointerType.label}px`,
    color: "var(--lp-soft)",
    // Beside a long name, which wraps: the folder is what tells two of them apart.
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    maxWidth: "17em",
  },
  // Half a row at the foot says there is more under it.
  [TOUCH]: {
    [`${LIST} > ul`]: { fontSize: `${touchType.ui}px`, lineHeight: "22px", maxHeight: `${TOUCH_ROW_MIN_HEIGHT * 5.5}px` },
    [`${LIST} > ul > li`]: { minHeight: `${TOUCH_ROW_MIN_HEIGHT}px` },
    ".cm-choice-typed > .cm-completionDetail": { display: "none" },
  },
});

export const completionList: Extension = [
  tooltips({ tooltipSpace: seen }),
  pointer,
  EditorState.phrases.of({ Completions: "Suggestions" }),
  theme,
];

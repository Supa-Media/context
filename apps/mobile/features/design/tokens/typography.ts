import { Platform } from "react-native";
import { pointerType } from "./typeScale";

/**
 * Font families.
 *
 * On web these are CSS font stacks — the faces themselves are served from our
 * own origin (see `fonts.web.ts` and `public/index.html`): Instrument Sans
 * and JetBrains Mono as Google Fonts serves them, and Libron. On native we deliberately hand back `undefined` so the platform
 * default is used: passing a comma-separated stack to a native text node is
 * meaningless on iOS and can throw on Android, and there are no bundled font
 * binaries to point at yet. Native is a later surface; see the report.
 */
const webStack = (primary: string, fallback: string) => `${primary}, ${fallback}`;

export const fonts = {
  /**
   * The display voice.
   *
   * It was Onest, a second sans bought and shipped alongside the body face —
   * and nothing in a console is set large enough to tell two humanist sans
   * apart. The two faces differed by about a point and a half of width per
   * hundred pixels and by nothing a reader would name, so the second webfont
   * was a download that bought no identity.
   *
   * `display` stays as a token because the *role* is real: a wordmark, a hero,
   * a pane title and a legal page's headings want one voice and the interface
   * wants another, and keeping the name means that distinction can be given a
   * face again later without touching a call site. It just resolves to the
   * body face now, and the difference between display and interface is carried
   * by size, weight and tracking instead.
   */
  display: Platform.select({
    web: webStack(
      "Instrument Sans",
      "ui-sans-serif, system-ui, -apple-system, sans-serif",
    ),
    default: undefined,
  }),
  body: Platform.select({
    web: webStack(
      "Instrument Sans",
      "ui-sans-serif, system-ui, -apple-system, sans-serif",
    ),
    default: undefined,
  }),
  /**
   * The text inside a note: Libron, a serif made for long reading on screens
   * (decided by the owner, 2026-10-11 — notes only; the interface stays in
   * `body`). Served from our own origin, see `fonts.web.ts`. Its stand-in is a
   * serif too, so a slow load never swaps between two kinds of letter. Native
   * has no bundled font binaries yet, so it keeps the platform default there.
   */
  reading: Platform.select({
    web: webStack("Libron", "ui-serif, Georgia, serif"),
    default: undefined,
  }),
  mono: Platform.select({
    web: webStack("JetBrains Mono", "ui-monospace, SFMono-Regular, Menlo, monospace"),
    default: Platform.select({ ios: "Menlo", default: "monospace" }),
  }),
} as const;

export { pointerType } from "./typeScale";

/**
 * The in-app Tex chat's scale (`features/tex/chat`): the sizes of the mock Dev2
 * approved on 2026-11-20 (in-app Tex, section B), as `texPageType` is the Tex
 * page's. The chat reads as a messaging app, so its body is 14, between the
 * console's `ui` and `lede`.
 */
export const texChatType = {
  /** A bubble's words, the header's name. */
  bubble: 14,
  /** The composer's words. */
  composer: 14.5,
  /** A note card's title. */
  cardTitle: 13,
  /** A reply quote, a reply chip, inline code, a tapback badge, "Open". */
  small: 12,
  /** The header's status, a note card's folder. */
  status: 11.5,
  /** A tapback in the hover bar. */
  tapback: 15,
} as const;

/**
 * The settings rows' one size off the console scale: the board Dev approved on
 * 2026-12-22 sets a row's value, and its button's word, at 14 on a phone, beside its 16 name. A pointer
 * uses the console's own `ui`, and the names are `lede` and `body`.
 */
export const settingsRowType = {
  /** What a settings row says now, and its button's word, on a phone. */
  touchValue: 14,
} as const;

/**
 * The Areas board's one size off the console scale (`folderPage/areas`): the
 * mock Dev approved on 2026-11-24 ("E Trend") as "EXACTLY like the mock" sets
 * an area's name, its metric's value and the folder view switch at 14, between
 * `ui` and `lede`. Its other sizes are the console's own roles.
 */
export const areasType = {
  /** A row's area name and metric value, a sub-area's name, the view switch's words. */
  value: 14,
} as const;

/**
 * The Tex page's scale (`features/tex/page`): the sizes of the mock Dev2
 * approved on 2026-11-02 as "it must look exactly like this mock", in the
 * page's own voice, as `siteType` is the website's. Its prose sizes are the
 * mock's (`T`'s `size`); these are the two a stylesheet names.
 */
export const texPageType = {
  /** The address bar over the small live look at Tex's browser. */
  miniAddress: 9,
} as const;

/**
 * The one-page settings home's scale (`features/console/settings/home`): the
 * section heading of mockup v5, which Dev2 approved on 2026-11-12 ("nice,
 * build") after asking for smaller type than the console's `h2`. Every other
 * size on that page is a console role.
 */
export const settingsHomeType = {
  /** A section's serif heading ("Your account", "Workspace"). */
  heading: 21,
} as const;

/**
 * The published website's scale — a different voice from the console's.
 *
 * A visitor reading somebody's site is reading, not operating an app, so the
 * body is 18 and the headings are serif and large (the approved public-site
 * spec). Only `features/site` and the `site` look of `NoteBody` draw from it;
 * nothing in the console does.
 */
export const siteType = {
  /** The footer line. */
  foot: 13,
  /** Code blocks and the smallest heading. */
  code: 14,
  /** The header menu. */
  nav: 15,
  /** The header menu on a wide screen. */
  navDesktop: 16,
  /** Inline code inside an 18px line. */
  inlineCode: 15,
  h5: 16,
  /** The site's name, and the phone menu's rows. */
  name: 17,
  /** A page's prose. */
  body: 18,
  /** The site's name, and a page's prose, on a wide screen. */
  nameDesktop: 19,
  bodyDesktop: 19,
  h3: 21,
  h2: 26,
  h2Desktop: 30,
  /** A page's heading on a phone, where 44 wraps a short title. */
  h1Phone: 36,
  /** A page's title, in Instrument Serif. */
  h1: 44,
  /** A page's title on a wide screen. */
  h1Desktop: 64,
} as const;

/**
 * The homepage's scale (`features/landing/StoryPage.web`): a page read from
 * across a desk, on a stage scaled to fit the screen. Its headings are sized
 * with the stage, in `storyLayout.ts`.
 */
export const storyType = {
  /** A name over somebody's cursor. */
  cursorPhone: 11,
  cursor: 13,
  /** The footer, the map's labels on a phone. */
  small: 15,
  /** The nav, the line beside the sign-up. */
  nav: 16,
  /** A button, and the words under a heading on a phone. */
  action: 17,
  field: 18,
  label: 19,
  answerPhone: 20,
  lede: 21,
  brand: 22,
  answer: 23,
  /** The name the page closes on. */
  wordPhone: 78,
  word: 218,
} as const;

/**
 * The iPhone keyboard a cast draws while somebody types a comment on a phone
 * (`CastKeyboard`). Apple's sizes, not ours: the keyboard is the phone's, and
 * the cast scales them with the window it is drawn in.
 */
export const castKeyboardType = {
  /** A letter on its key. */
  key: 20,
  /** shift, delete, 123, space and send. */
  fn: 14,
  /** The letter that pops up over a pressed key. */
  pop: 30,
} as const;

export type TypeScale = Readonly<Record<keyof typeof pointerType, number>>;

export const touchType: TypeScale = {
  label: 11,
  meta: 12,
  ui: 16,
  lede: 16,
  body: 17,
  h3: 20,
  h2: 22,
  title: 28,
  noteTitle: 28,
  display: 46,
};

/**
 * The scale for a density.
 *
 * `compact` is the phone — see `features/app/frame.ts`, which owns the word.
 * The two wider densities are pointer densities and share one scale: a medium
 * window is a narrower desktop, not a larger phone.
 */
export function typeFor(density: "compact" | "medium" | "wide"): TypeScale {
  return density === "compact" ? touchType : pointerType;
}

/**
 * CSS letter-spacing is in `em`; React Native's is in points. Convert against
 * the size the text is actually rendered at so tracking scales with the type.
 */
export function tracking(fontSize: number, em: number): number {
  return fontSize * em;
}

/**
 * CSS `line-height: 1.55` is a multiplier; RN wants points.
 */
export function leading(fontSize: number, multiple: number): number {
  return Math.round(fontSize * multiple * 100) / 100;
}

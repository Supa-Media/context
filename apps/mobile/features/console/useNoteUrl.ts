import { useNavigation, useRouter } from "expo-router";
import { useCallback, useRef } from "react";
import { Platform } from "react-native";
import { isLocalSlug, noteFragment, noteInFragment } from "./localAddress";
import { browseHref, noteHref } from "./nav";
import type { CleanPathIndex } from "@context/shared/src/cleanUrls.cjs";

type AddressParams = Readonly<Record<string, string | string[] | undefined>>;

/**
 * What a console address may carry and still be about its note alone: the note,
 * a thread to open once, and a note link's card title and signature (`?t=`,
 * `?k=`, `infra/router/src/noteLinkCards.ts`), which mean nothing for the next
 * note and are dropped when the address moves on.
 */
const NOTE_PARAMS: ReadonlySet<string> = new Set(["note", "slug", "comment", "t", "k"]);

export function onlyNamesNote(params: AddressParams): boolean {
  // A local workspace names its note after the `#` (`localAddress.ts`), and one cleared from there is left `undefined`.
  return Object.entries(params).every(([key, value]) => NOTE_PARAMS.has(key) || (key === "#" && (value === undefined || noteInFragment(value) !== undefined)));
}

/** The parameters beside the note, as a query string: a string, so it is the same value on every render. */
function restOf(params: AddressParams): string {
  return Object.entries(params)
    .filter(([key]) => !NOTE_PARAMS.has(key))
    .flatMap(([key, value]) =>
      (Array.isArray(value) ? value : value === undefined ? [] : [value]).map(
        (one) => `${encodeURIComponent(key)}=${encodeURIComponent(one)}`,
      ),
    )
    .join("&");
}

/** `href` with `rest` in its query: before an anchor, after a query it already has. */
function withRest(href: string, rest: string): string {
  if (rest === "") return href;
  const [address, anchor] = href.split("#");
  return `${address}${address!.includes("?") ? "&" : "?"}${rest}${anchor === undefined ? "" : `#${anchor}`}`;
}

/** The parameters that are not about the note, as they are. An anchor (`#`) is a place in the note, so it goes too. */
function keptParams(params: AddressParams): AddressParams {
  return Object.fromEntries(
    Object.entries(params).filter(([key, value]) => key !== "#" && value !== undefined && !NOTE_PARAMS.has(key)),
  );
}

/** What `/console/<workspace>/<note-path>` is made of, or `null` for an address of another shape (`?note=`). */
function noteSegments(href: string): { slug: string; note: string[] } | null {
  if (/[?#]/.test(href)) return null;
  const [slug, ...note] = href.split("/").slice(2);
  return slug === undefined || note.length === 0 ? null : { slug, note };
}

/**
 * Write the open note into `/console/@slug?note=…`.
 *
 * The other half of `useNoteAddress`, kept in its own module so that one stays
 * free of expo-router: the rule is what needs testing, and it is tested against
 * the real `useFileBrowser` in a suite that mounts no router at all.
 *
 * ## `setParams` for a correction, a real push for a navigation
 *
 * `setParams` is the same screen with a different selection: it does not
 * remount `BrowsePane`, so the tree's scroll position and the editor's survive
 * every note somebody opens. It is also **not a history entry**, and for a
 * long time that was stated here as a feature — "what keeps Back meaning the
 * page before the console rather than the note before this one".
 *
 * That was the wrong way round, and it is the whole of "the browser's back
 * button does not work in the console". Every note is its own URL, by design
 * (`nav.ts`: "the back button has to mean something"); a console address is
 * something you can send to somebody; the app writes those addresses as you
 * move. Then it replaced each one with the next, so the address bar was a
 * label on the current screen rather than a record of where anybody had been,
 * and the browser's back button left the console from the third note as
 * surely as from the first.
 *
 * So a **navigation** — somebody opened a note — is `router.push`, which is a
 * history entry. A **correction** — a rename moving the path under an open
 * note, a refused close being put back — stays `setParams`: nobody went
 * anywhere, and an entry for it is a back button that returns to a place
 * nobody chose, or to a path that no longer exists. `noteAddress.ts` decides
 * which of the two this is; this only carries it out.
 *
 * On a clean address (`/console/<workspace>/<note-path>`) the note is path
 * segments, and a correction writes those the same way, with `replaceParams`.
 * It was `router.replace`, which is a new screen in the old one's place: a
 * note named while somebody typed in it lost the editor, the cursor and every
 * letter after (SUPA-439). `replace` is left for what this screen cannot show:
 * the workspace's root, and a note with no clean path, which are another route.
 *
 * **Web only.** A push on a native stack is a *screen*, so following four
 * links would be four panes stacked on each other and the OS back gesture
 * would unwind them one remount at a time. There is no browser back button
 * there to serve, either: the phone's own `‹` reads `history.ts`, which is
 * where that platform's answer has always lived.
 *
 * ## What the push costs, stated rather than discovered
 *
 * `Slot` is a `StackRouter`, so a push is a new route entry and the pane
 * **remounts**. What that loses is this route's own local state — the note
 * scroller's offset (which is being replaced anyway, since the note is
 * changing) and the editor view, which is rebuilt from a draft that lives
 * above the route in `useFileBrowser` and so survives. What it does *not*
 * touch is the file tree, the listings, the tab strip or the open draft: all
 * of those are the console layout's, and the layout does not remount. The
 * same call is already what a meeting's note makes (`onOpenNote`), so this is the route's established behaviour
 * rather than a new one — it is now simply what every navigation does.
 *
 * ## `useNavigation`'s `setParams`, not `useRouter`'s
 *
 * Not stylistic. `router.setParams` goes to the navigation container and lands
 * on whatever route is **focused**. Settings is pushed over Browse and leaves
 * it mounted, so a selection cleared underneath — the open note deleted from a
 * menu, a move that lands while the sheet is up — would write `?note=` onto
 * `/console/@slug/settings`. This one is scoped to the route that called it,
 * which is the route the parameter belongs to.
 *
 * ## `undefined`, not `""`
 *
 * Expo Router's query serializer skips undefined values, so `undefined` removes
 * the parameter. An empty string would leave a bare `?note=` in the address
 * bar — which `noteFromQuery` reads as "no note", so it would work, and would
 * put a fragment of machinery in every URL anybody copies.
 */
/**
 * An anchor never goes stale here, and it does not need its own clearing
 * logic to say so.
 *
 * `noteHref`'s anchor is embedded in the `note` value itself — `path#anchor`,
 * one query key, split back apart by `noteFromQuery`/`anchorFromQuery` — so
 * this hook's `note ?? undefined` fully **replaces** whatever `?note=` held
 * before, anchor included, the same way writing a new value to any other
 * single key would. That is different from two independent params, where
 * `setParams` merging rather than replacing would leave one behind when only
 * the other changed; there is only one key here; there is nothing to leave
 * behind. This is the *reconciliation* path — the browser's own selection
 * moved (a tapped row, a wikilink, an unsaved-changes guard settling) and the
 * URL is catching up with a fresh navigation, always to a plain path with no
 * anchor of its own. An address that names a specific message is built by
 * `noteHref(slug, path, anchor)` and arrives as a URL, never through this
 * hook.
 */
export function useNoteUrl(
  /**
   * The context this route is showing, for the pushed address.
   *
   * `null` — a route that has not resolved its slug yet — can still address a
   * note through `setParams`, which needs no href, so a push simply degrades
   * to the write this hook has always made rather than being skipped.
   */
  slug: string | null,
  /**
   * Whether a push may rebuild the address, or must degrade to `setParams`.
   *
   * `false` when the URL is carrying something besides the note — the settings
   * overlay's `?settings=`, the palette's `?q=` — because a push builds a
   * fresh address from the context and the note alone and would drop them.
   * Closing the settings panel as a side effect of the open note changing
   * underneath it is exactly the defect that overlay exists to avoid.
   */
  pushable: boolean,
  /** Enable Clean URLs (`/console/<workspace>/<note-path>`, no `?note=`). Off by default. */
  cleanUrls = false,
  /** The workspace's clean path map, so a pushed address is the note's own clean path. */
  index: CleanPathIndex | null = null,
  /**
   * The address's own parameters, for a clean address that is not `pushable`.
   *
   * There the note is path segments, not a query key, so `setParams` cannot
   * clear it: Expo Router fills the missing segment with the word, and a note
   * link with a card title landed on `/console/<workspace>/undefined?t=…`
   * (2026-12-22). The address is rebuilt instead, with the rest put back.
   */
  params: AddressParams = {},
): (note: string | null, mode: "push" | "replace") => void {
  /*
    Typed to the two methods used. `useNavigation`'s default is React
    Navigation's whole navigation object against the app's (empty) global param
    list, whose `setParams` therefore takes `undefined` — so the alternative to
    naming the shape here is importing `@react-navigation/native`'s types for
    two calls.
  */
  const navigation = useNavigation<{
    setParams: (params: { note?: string; "#"?: string }) => void;
    replaceParams: (params: AddressParams) => void;
  }>();
  const router = useRouter();
  const rest = restOf(params);
  // The catch-all route hands the note over as a list; `?note=` is a string, on a route of its own.
  const onNotePath = Array.isArray(params.note);
  // Read when an address is written: a new object every render, so it can't be one of the callback's dependencies.
  const paramsRef = useRef(params);
  paramsRef.current = params;
  return useCallback(
    (note: string | null, mode: "push" | "replace") => {
      const local = Platform.OS === "web" && slug !== null && isLocalSlug(slug);
      if (local && !(mode === "push" && pushable)) {
        navigation.setParams({ note: undefined, "#": note === null ? undefined : noteFragment(note) });
        return;
      }
      if (!local && cleanUrls && Platform.OS === "web" && slug !== null) {
        const href =
          note === null
            ? browseHref(slug, { cleanUrls: true })
            : noteHref(slug, note, undefined, { cleanUrls: true, index });
        const segments = mode === "replace" && onNotePath && note !== null ? noteSegments(href) : null;
        if (segments !== null) {
          navigation.replaceParams({ ...keptParams(paramsRef.current), ...segments });
        } else if (!pushable) {
          router.replace(withRest(href, rest));
        } else if (mode === "push") {
          router.push(href);
        } else {
          router.replace(href);
        }
        return;
      }
      if (mode === "push" && Platform.OS === "web" && pushable && slug !== null) {
        router.push(note === null ? browseHref(slug) : noteHref(slug, note));
        return;
      }
      navigation.setParams({ note: note ?? undefined });
    },
    [cleanUrls, index, navigation, onNotePath, pushable, rest, router, slug],
  );
}

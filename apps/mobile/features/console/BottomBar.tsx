import { Fragment, useState, type JSX } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { FocusRing } from "../design/components/FocusRing";
import { Icon, type IconName } from "../design/components/Icon";
import { Text } from "../design/components/Text";
import { bottomBarGeometry, layout, pointerType as t, radii } from "../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import { LONG_PRESS_MS } from "./files/rowInteractionContract";

/**
 * The compact toolbar: the verbs, within thumb reach.
 *
 * At `compact` the frame renders a `bottomBar` and **no** status bar — the
 * bottom edge is one or the other, never both (`features/app/frame.ts`). This
 * is what goes in that slot: the phone's answer to the right-click menu and the
 * keyboard chord. There is no keyboard here and no hover: if a *verb* is not on
 * this strip, on a phone it does not exist. That is why the shape is copied
 * from Obsidian mobile rather than invented: it is the arrangement the people
 * most likely to arrive at this product already have muscle memory for. The
 * console's row is five keys — back, browse, search, new, recent — in a short
 * centred capsule (`ConsoleBottomBar`, and the `bar` style below).
 *
 * ## "Navigation is not its job" is amended, and here is how far
 *
 * This file used to say that flatly, and gave its reason: the top bar's
 * switcher pulled the rail in as a sheet, and the rail was where the app-level
 * panes, the other contexts and sign-out lived. Both halves of that premise are
 * gone. There is no sheet and no rail on a phone at all
 * (`features/app/frame.ts`), the contexts moved to the context strip along the
 * top, and the app's other places had nowhere left to be reached from.
 *
 * So this bar takes **one** of them, and the boundary is worth stating exactly,
 * because a boundary this vague is one a later change walks through. It does
 * not carry the contexts: those are a list that grows as somebody joins
 * workspaces, and a list belongs on a strip that scrolls rather than on a row
 * whose whole value is that a thumb can aim at a fixed position without
 * looking. It carries one **destination**, in the last position, behind a
 * separator — so the note's verbs still read as a group and the seventh key
 * does not join it.
 *
 * **This file does not know what that destination is.** `separated` says where
 * the group ends and nothing here says what comes after it; which route the
 * last key opens is decided by whoever builds the list, exactly as every other
 * action here is. A toolbar that named a feature would be a second place that
 * feature's placement is decided, and the first one would stop being the only
 * one.
 *
 * ## Drawn flat now (guide section 5, phone chrome)
 *
 * The shape below was the pill this bar was first drawn as. The phone's look is
 * flat: no fill, no radius and no shadow here, and the paper ground with a
 * hairline on top comes from the frame's bottom slot (`appFrame/bottomEdge.tsx`).
 * The geometry (targets, the inset, the rule) is unchanged and is what the prose
 * below still describes.
 *
 * ## It is a pill lying on the note, not a bar ruled off from it
 *
 * The shape was copied and the *drawing* was not: this was a full-bleed strip
 * with a hairline along its top and a fill behind it, which is a desktop status
 * bar in a phone's position. Obsidian's is an object — inset from all three
 * edges, fully rounded, with a shadow under it — and that difference is most of
 * what makes one look like a phone application and the other like a window
 * that got narrow.
 *
 * The first pass at that inset it from the edges by ten points, which is a
 * 420pt plank on a 440pt screen: near enough to the full width that it still
 * reads as an edge, just one with rounded corners. The reference, measured off
 * a 1320x2868 screenshot (440x956pt at @3x):
 *
 *   - x from 52.0pt to 387.7pt — **52pt of note showing on each side**, a bar
 *     336pt wide rather than 420;
 *   - y from about 865pt to 931pt — **66pt tall**, and about **25pt above the
 *     bottom of the glass**;
 *   - the extent narrows symmetrically at both ends (87.7→352 at the top edge,
 *     52→387.7 at the middle), which is a **full pill**: corner radius half the
 *     height, about 33pt, not a rounded rectangle;
 *   - white fill, no border. The pale falloff at the edges is a soft shadow.
 *
 * **The 52 is the measurement; the 336 is what follows from it.** The pass
 * before this had it the other way round — the bar was sized to its own targets
 * and the inset was whatever was left over — which made the gap depend on how
 * many actions the current route offers. On a context somebody was invited into
 * there is no New note, so five targets put the pill at 78→362: the same bar in
 * a different place on the screen, on a device where it is supposed to be in
 * one. `AppFrame` insets the slot by `layout.bottomBarInset` now and the bar
 * fills it; the targets divide what is inside.
 *
 * **And the inset is 24 rather than 52, which is what the seventh key cost.**
 * The measurement above is still the measurement; what changed is that the
 * sliver of note it buys is worth less than a destination. On a 390pt phone —
 * the narrow case, not the reference's 440 — seven targets inside a pill inset
 * by 52 are 37.29pt wide against a 44pt floor, and six are 43.5, which is under
 * it too. At 24 they are 45.29 — 317 divided seven ways, not 318, because the
 * separator is a child of the same row and takes its point off the targets.
 *
 * **390 is not the narrow case, and treating it as one is what broke this.**
 * The paragraph above was written at 390 and at 440 and at no other width, and
 * both of them fit. Below 381 none of them did: 43.14pt a target at 375 (SE
 * 2/3, 12/13 mini, 8/7/6s), 41.00 at 360 (most Android), 35.29 at 320 — and
 * because `minWidth` holds the floor rather than letting them shrink, the row
 * did not squeeze, it **spilled past the pill's rounded edge**. So the two
 * edges are a *function* now rather than two constants: `bottomBarGeometry`
 * spends the pill's own padding first and the sliver second, touches nothing
 * at 381pt or above, and answers `fits: false` below 309 where no arrangement
 * exists at all. `bottomRowWidth.test.ts` solves the flex row at eight real
 * device widths rather than dividing one of them by seven.
 *
 * That is deliberately **not** the flush, hairline-topped bar an earlier plan
 * called for. The reference is unambiguous on this point — reading view and
 * editing view both show a floating rounded pill with a shadow, well clear of
 * all three edges — and where a written instruction and the screenshot
 * disagree, the screenshot is the specification.
 *
 * The frame still *reserves* the room (`AppFrame`'s `bottomBar` slot, plus
 * `layout.floatingInset` above and `layout.floatingGap` below) rather than
 * letting the document run beneath it. Obsidian overlays and pays for it with bottom padding inside its
 * scroller; four different things land in this slot here — a note, a folder
 * listing, a settings document, a map — so overlaying would mean getting that
 * padding right in four places instead of once.
 *
 * ## Why this component knows nothing
 *
 * It takes a list of actions and draws them. It does not import the console's
 * data, the tab model or the frame, which is what lets it be mounted in a test
 * without a Convex subscription behind it — and, more importantly, what stops a
 * second copy of any rule living here. Whether a command is available, what it
 * does, and what it is called are decided by whoever builds the list; the only
 * thing decided in this file is that the result is reachable by a thumb.
 *
 * ## Three rules, each of which is a bug if it is broken
 *
 *  - **Every target is at least `MIN_TOUCH_TARGET` on both axes.** This is the
 *    one strip of the phone layout a thumb must hit reliably, and a toolbar
 *    whose targets are the size of their icons is a toolbar that fires the
 *    wrong command. The bar itself is taller than the minimum
 *    (`layout.bottomBarHeight`, 66) and each target is wider than it
 *    (`layout.bottomBarTarget`, 52), so every one clears the floor with room to
 *    spare; the floor is exported rather than typed twice so the test asserts
 *    the same constant the styles use.
 *
 *  - **The icon is decorative; the name comes from `label`.** An icon carries
 *    nothing to a screen reader, and unlike the desktop there is no menu and no
 *    keymap to reach these commands by instead. So `Icon` is `aria-hidden` and
 *    `label` is mandatory, not optional-with-a-fallback: a fallback is how one
 *    ships unlabelled.
 *
 *  - **A disabled action is dimmed, not removed.** The positions on this bar
 *    are fixed, and people aim at them by position long before they read them.
 *    An item that vanishes when it is unavailable moves every item to its right
 *    under a thumb already travelling, so "back is greyed out" becomes "I just
 *    deleted a note". It stays in the tree, keeps its label, and says it is
 *    disabled.
 *
 * ## Two things this deliberately does not do
 *
 * **It adds nothing to its own edges.** `AppFrame` owns all four: it applies
 * `max(insets.bottom, floatingGap)` below and `layout.bottomBarInset` either
 * side of the slot this renders into, so the pill clears the home indicator on
 * a notched phone, still has the reference's 25pt gap on one without, and sits
 * `bottomBarInset` in from each edge whatever is on it — 24 at rest, not the 52
 * this sentence used to name, which is the margin the seventh key was bought
 * with and is argued for above. Setting anything *vertical* here as well would
 * stack, which is a bar floating 68px above the home indicator, and — because
 * the frame is `100dvh` and clips — pushes the icons off the bottom of the
 * editor's space rather than growing the frame.
 *
 * **This used to say "sets nothing", and the horizontal half of that is now
 * "adds nothing".** The vertical edges are unchanged and untouchable: nothing
 * here reads a safe-area inset and nothing here may. Horizontally the pill
 * carries a `marginHorizontal` that is **zero or negative, never positive** —
 * it can ask for part of the frame's own sliver back on a phone too narrow to
 * hold the row otherwise, and it is clamped so it can reach the edge of the
 * glass and no further. That is subtraction from one number owned in one place
 * (`layout.bottomBarInset`, read by both files), not a second inset stacked on
 * top of the first, which is what the original rule exists to forbid. A
 * *positive* margin or outer padding here is still a bug.
 *
 * **It drew a tab count once, and no longer does.** A `count` prop rendered a
 * number inside an outlined square — Obsidian's, Safari's, Chrome's — in place
 * of the icon, and a `badge` drew one on the corner before that. Both are gone
 * with the control they existed for: nothing on a phone could open a second
 * tab, so the number was always `1` (see `files/RecentSheet.tsx`). `marker` is
 * what survives, because Save still has something momentary to say. A row of
 * icons is what this bar draws.
 */

/**
 * The smallest target a thumb can be asked to hit, in points.
 *
 * Exported because the test asserts it: a rule enforced by a number typed into
 * a stylesheet and a different number typed into a test is a rule that passes
 * after somebody changes one of them.
 *
 * The number itself lives in `design/tokens` — it governs every control a phone
 * offers, not only this bar, and the frame's own navigation control is held to
 * it too.
 */
export const MIN_TOUCH_TARGET = layout.minTouchTarget;

export interface BottomBarAction {
  id: string;
  /**
   * The accessible name. Always present — see the file comment. It is a
   * sentence a person could act on ("Open the file tree"), not a noun, because
   * it is the entire description of a control whose icon says nothing.
   */
  label: string;
  icon: IconName;
  /**
   * A short visible caption under the icon — "Files", "Search".
   *
   * Distinct from `label`, which is the full accessible name ("Open the file
   * tree") and is often too long to draw.
   *
   * **This used to be strongly preferred and is now the exception.** The
   * argument for it was measured and specific: the app shipped no icon set, so
   * these were Unicode characters whose optical sizes are wildly inconsistent
   * — measured in Chromium at 19px, `☰` is 17px wide, `＋` is 19, and `⌕` is
   * **10.6** — and a bare-glyph toolbar "reads as three buttons and a smudge".
   * A caption normalised the row.
   *
   * `design/components/Icon` removes the cause: every icon is drawn in the same
   * box at the same stroke weight, so the row is even without captions. What is
   * left is the cost — a caption is a second line of 10px type under a control
   * whose name a screen reader already has, and a toolbar of five of them is
   * the thing that reads as a 2011 tab bar. Obsidian's carries none. Keep this
   * for a control whose icon genuinely cannot say which of two similar things
   * it is; do not put one under every button again.
   */
  title?: string;
  onPress: () => void;
  /**
   * A second, held gesture on the same target.
   *
   * Exactly one control uses it — `‹`, held, opens the Recent sheet, the way
   * every browser on every platform opens its history from the back button —
   * and it is here rather than in the console's own wiring so the accessible
   * name can carry it. A gesture a screen reader is never told about is one
   * only sighted people have.
   *
   * **Never the only route to something.** The same sheet has its own target in
   * this row; this is the convention arriving where a thumb already is, not a
   * feature hidden behind a hold. `hint` is what the row says about it, and it
   * is required alongside this for that reason.
   */
  onLongPress?: () => void;
  /**
   * What the held gesture does, as a phrase ("Hold for recent").
   *
   * Announced after `label`, and mandatory whenever `onLongPress` is set: the
   * pair is one control with two verbs, and a second verb nobody is told about
   * does not exist. Drawn nowhere — a toolbar has no room for it and a hold has
   * no visual state to attach it to.
   */
  hint?: string;
  /**
   * A dot on the leading top corner — Save, while there is something to save.
   *
   * The last of three overlays this bar drew. It is also the one that is still
   * honest: a `marker` says a control has something momentary to tell you,
   * which is what a dot is for, and the caller puts the same fact in `label`
   * so it is not a state only sighted people get.
   */
  marker?: boolean;
  disabled?: boolean;
  /**
   * Draw a hairline immediately **before** this action.
   *
   * The row holds two kinds of thing that a person should not have to read the
   * icons to tell apart: verbs that act on the note in front of them, and — in
   * the last position — one destination that leaves it. Six of one and one of
   * the other, undivided, is a seven-icon row where the last one silently does
   * something categorically different from its neighbours.
   *
   * A rule is the cheapest possible answer: no gap (which would cost width the
   * targets need — see `bottomBarInset`'s arithmetic, where seven targets clear
   * 44pt by 1.29 on a 390pt phone, the rule's own point already deducted), no
   * heading, and nothing that has to be announced. It is
   * `aria-hidden`, because a screen reader is already told each control's whole
   * name and a decoration between two of them adds nothing but noise.
   *
   * Optional, and there is deliberately no "how many groups" model: this row is
   * seven items wide. One boundary is a rule; two would be a toolbar pretending
   * to be a menu bar.
   */
  separated?: boolean;
}

/**
 * Rows this process has already complained about, so it complains once.
 *
 * Keyed by the two things that decide it. A render loop must not turn one
 * layout that cannot be drawn into a console nobody reads.
 */
const complained = new Set<string>();

/**
 * There is no width at which this row can be drawn honestly, so say so.
 *
 * The two things left to do are both bugs — a target under the floor, which
 * nobody can see, or a key off the edge of the pill, which is what was
 * happening — and the person who can fix either of them is a developer, not
 * the person holding the phone. A warning is where they will hear it.
 */
function reportUnfittable(width: number, keys: number): void {
  if (process.env.NODE_ENV === "production") return;
  const key = `${width}x${keys}`;
  if (complained.has(key)) return;
  complained.add(key);
  console.warn(
    `BottomBar: ${keys} targets cannot clear ${layout.minTouchTarget}pt at ${width}pt — ` +
      "the pill has spent its padding and the whole inset and is still short. " +
      "Either the row is too long for this width or the width is below what the app supports.",
  );
}

export function BottomBar({ actions }: { actions: BottomBarAction[] }): JSX.Element {
  const styles = useThemedStyles(makeStyles);
  /*
    The window, not this view.

    Measuring the band with `onLayout` would be the more careful-looking
    answer and is the wrong one twice: it lands a frame late, so the first
    paint would draw the pill at the resting geometry and then move it, and
    jsdom fires no layout events, so the thing deciding whether the row fits
    would be the one thing no test could reach.

    It is also exactly right at the only density this renders: `regionsFor`
    turns `bottomBar` on at `compact` and nowhere else, and a compact frame
    has no rail and no explorer column — the band is `left: 0, right: 0` on a
    full-window frame. The window width *is* the band's width, less the inset
    `AppFrame` pads it by, which is the number both files read.
  */
  const { width } = useWindowDimensions();

  /*
    The row's edges are a function of the window and of what is on the row —
    see `bottomBarGeometry`, which carries the whole of why. The rules count
    because a `flexShrink: 0` hairline takes its width off the targets; the
    leading one is dropped rather than drawn (below), so it does not.
  */
  const rules = actions.filter((action, index) => action.separated === true && index > 0).length;
  const geometry = bottomBarGeometry(width, actions.length, rules);
  if (!geometry.fits) reportUnfittable(width, actions.length);

  return (
    <View
      style={[
        styles.bar,
        {
          paddingHorizontal: geometry.pad,
          /*
            Zero at every width that has room, which is every phone from 381pt
            up: the frame's inset stands and this component still sets nothing
            on its own edges. Below that the pill asks for part of the sliver
            back — never more than `AppFrame` inset it by, so it can reach the
            edge of the glass and no further.
          */
          marginHorizontal: geometry.inset - layout.bottomBarInset,
        },
      ]}
      role="toolbar"
      aria-label="Console actions"
      testID="bottom-bar"
    >
      {actions.map((action, index) => (
        <Fragment key={action.id}>
          {/*
            A separator before the first action would be a rule against the
            pill's own leading edge, which is a mistake in a list somebody
            reordered rather than a boundary anybody meant. It is dropped
            rather than drawn, and the flag on the action is left alone — the
            caller said where its group ends and being first is not a
            disagreement with that, it is the same statement with nothing on
            the other side of it.
          */}
          {action.separated && index > 0 ? (
            <View style={styles.separator} aria-hidden testID="bottom-bar-separator" />
          ) : null}
          <BottomBarButton action={action} />
        </Fragment>
      ))}
    </View>
  );
}

/**
 * One target.
 *
 * `flex: 1` with a floor of `MIN_TOUCH_TARGET` is what "evenly distributed"
 * means here: the targets share the width equally, and if there are ever enough
 * of them that an equal share would fall below the floor, they stop shrinking
 * instead — an overflowing toolbar is a visible problem, and a row of 30pt
 * targets is an invisible one.
 */
function BottomBarButton({ action }: { action: BottomBarAction }): JSX.Element {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const {
    label,
    icon,
    title,
    onPress,
    onLongPress,
    hint,
    marker,
    disabled = false,
  } = action;
  const [focused, setFocused] = useState(false);

  return (
    <Pressable
      role="button"
      // The hold is part of the name, not an `accessibilityHint`: a hint is
      // announced late, is suppressed entirely by a common VoiceOver setting,
      // and this one describes a second action rather than elaborating on the
      // first. `hint` is required whenever `onLongPress` is — see the type.
      accessibilityLabel={onLongPress !== undefined && hint !== undefined ? `${label}. ${hint}` : label}
      // Written as an ARIA attribute rather than through `accessibilityState`.
      // react-native-web 0.21 dropped the mapping for parts of that prop — the
      // codebase has already been bitten once by `accessibilityState.selected`
      // rendering *nothing*, silently — and the disabled state of a control
      // that stays on screen precisely so it can be announced is not something
      // to leave to a mapping that may or may not still exist.
      aria-disabled={disabled || undefined}
      // The refusal itself is `Pressable`'s: a press on a disabled control must
      // not reach `onPress`, and dimming without that is a control that looks
      // unavailable and fires anyway.
      disabled={disabled}
      onPress={onPress}
      // `LONG_PRESS_MS`, the same 400ms the file rows hold to — React Native's
      // 500ms default is long enough that a person lets go first and reports
      // the gesture as absent.
      onLongPress={onLongPress}
      delayLongPress={onLongPress === undefined ? undefined : LONG_PRESS_MS}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        styles.target,
        pressed && !disabled && styles.targetPressed,
        disabled && styles.targetDisabled,
      ]}
      testID={`bottom-bar-${action.id}`}
    >
      <View style={styles.mark}>
        <Icon name={icon} size={title === undefined ? 22 : 20} color={colors.text2} />

        {marker ? (
          <View style={styles.marker} aria-hidden testID={`bottom-bar-${action.id}-marker`} />
        ) : null}
      </View>

      {/*
        `aria-hidden`, like the icon: `label` is already the accessible name,
        and announcing "Search, Search notes" is worse than announcing neither.
        This caption is for eyes.
      */}
      {title !== undefined ? (
        <Text
          style={styles.title}
          numberOfLines={1}
          aria-hidden
          testID={`bottom-bar-${action.id}-title`}
        >
          {title}
        </Text>
      ) : null}

      {/* Web is a first-class surface: this bar is reachable by Tab there. */}
      <FocusRing visible={focused && !disabled} radius={radii.control} />
    </Pressable>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  bar: {
    // The height is the token, not a number typed in here: `frame.ts` reserves
    // this much room along the bottom edge and the two must agree.
    height: layout.bottomBarHeight,
    flexDirection: "row",
    alignItems: "stretch",
    /*
      No `paddingHorizontal` here, and no `marginHorizontal`: both are set from
      `bottomBarGeometry` at render, because both are a function of the window
      width and of how many keys are on the row. A constant here would be a
      second writer of the number that decides whether this row fits, and a
      constant is exactly what it used to be — see the geometry's own comment
      for the three phones that cost.
    */
    /*
      An object lying on the note, not a slab across the glass.

      This used to stretch to the full width minus `floatingInset`, which on a
      440pt screen is a 420pt white plank with six icons spread across it: an
      object so nearly the width of its container that it reads as an *edge*
      with rounded corners rather than as something lying on the note. Measured
      off the reference, Obsidian's runs 52.0→387.7 on that screen — 336pt, with
      52pt of note showing on each side. That gap is most of what makes one look
      like it is floating, and it is now `layout.bottomBarInset`, spent by the
      frame on the slot this renders into.

      Both edges belong to `AppFrame` for the same reason: it is the one that
      knows the safe-area inset. See the file comment.
    */
    /*
      A short capsule, centred, sized by its keys.

      It filled the slot the frame insets for it, on the argument that a
      content-sized bar moved with the number of actions on the route — six on
      your own context, five on one you were invited into. That argument was
      about a row whose length varied; the phone's row is five keys now (Back,
      Browse, Search, New, Recent) on every route that draws it, and the owner
      chose the short centred capsule over the plank (2026-09-27, the phone
      artboards, screen 1): five 52pt targets plus the padding is 284pt, with
      53pt of note showing each side of a 390pt phone — Obsidian's own sliver.
      The frame's `bottomBarInset` is still the most the capsule may use; the
      targets shrink toward the touch floor only when a screen is too narrow
      for their natural width.
    */
    alignSelf: "center",
    maxWidth: "100%",
    /*
      Flat, as the approved mock draws the phone's bottom edge (guide section 5):
      no pill, no fill, no shadow. The paper ground and the hairline above it
      come from the frame's own bottom slot (`bottomEdge.tsx`), so this row
      draws nothing of its own.
    */
    backgroundColor: "transparent",
  },

  /**
   * One target, sharing the bar evenly.
   *
   * The bar's width is the screen's now — `layout.bottomBarInset` either side —
   * so the targets divide what is inside it rather than deciding it.
   * `flexBasis: bottomBarTarget` is what they each *want*, and 52 is that
   * because six of them plus the bar's own padding is exactly the 336pt the
   * reference measures on a 440pt screen. A route with one action fewer spreads
   * the same width between the ones that are left rather than moving the bar's
   * edges, which is what a toolbar does — the pill is in the same place on
   * every screen and the icons stay evenly spaced inside it.
   *
   * **What it wants is no longer what it gets, and this paragraph described the
   * bar as though it were.** It said six targets plus the padding land a full
   * toolbar on the reference, and spoke of a route with one action fewer as
   * five. A full row is **seven** — six note verbs and one destination — and
   * the inset is 24 rather than 52, both of which the head of this file
   * retired. So the pill at 440 is 392 wide, not 336, and the targets are
   * `flexGrow: 1` into it: the 336 survives as the *reason 52 is 52* and
   * nothing else. `bottomBar.test.ts` asserts that identity between the three
   * tokens, because nothing did and `52 → 60` survived the whole suite.
   *
   * `minWidth` is the floor and is why `flexShrink` is allowed at all: a narrow
   * phone with every action present would otherwise squeeze the targets below
   * what a thumb can hit, and this stops them at `MIN_TOUCH_TARGET`.
   *
   * **What it does when it stops them is overflow, and that was the bug rather
   * than the design.** "An overflowing toolbar is a problem somebody sees" is
   * true of a developer looking for one and false of everybody else: seven keys
   * spilled off the pill on every phone under 381pt for the life of this
   * branch, on the widest-selling screens there are, and nobody saw it. The
   * floor is still the floor — nothing here draws a 41pt target — but making
   * room for it is `bottomBarGeometry`'s job now, done before the row is laid
   * out rather than discovered by it. Overflow is what is left below 309pt,
   * where no arrangement exists, and it comes with a warning rather than in
   * silence.
   */
  /*
    `flexGrow: 0` since the capsule sizes itself by its keys (see `bar`): each
    target is its natural `bottomBarTarget` and the pill is exactly as wide as
    the row, rather than the row stretching to fill a pill the frame sized.
  */
  target: {
    flexGrow: 0,
    flexShrink: 1,
    flexBasis: layout.bottomBarTarget,
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.control,
  },
  targetPressed: { backgroundColor: colors.chromePressed },

  /**
   * The rule between the note's verbs and the key that leaves the note.
   *
   * **It consumes width.** `flexShrink: 0` in the same flex row as the targets
   * means its `layout.bottomBarRule` point is subtracted from what the seven of
   * them divide, not painted over them: 317 ÷ 7 = 45.29 on a 390pt phone, not
   * 318 ÷ 7 = 45.4. This comment said 45.4 and was the one place that should
   * have caught the omission, since the width it was forgetting is the width it
   * is describing. `bottomBarGeometry` subtracts it explicitly for that reason.
   *
   * It stays a hairline and stays unshrinkable — a hairline that shrinks is a
   * hairline that disappears — and a *gap* instead of a rule is what there is
   * no room for; the targets are what absorb a narrow screen.
   *
   * Inset vertically rather than run edge to edge: a rule the full 66pt height
   * of a floating pill reads as a seam splitting the object in two, and what is
   * meant is a boundary *between two controls inside* one object.
   */
  separator: {
    flexGrow: 0,
    flexShrink: 0,
    width: layout.bottomBarRule,
    alignSelf: "center",
    height: 22,
    backgroundColor: colors.line,
  },
  /** Dimmed rather than hidden — the position is load-bearing. */
  targetDisabled: { opacity: 0.38 },

  /**
   * The icon's own box, which the marker hangs off. Without it the dot would be
   * positioned against the target, which is as wide as the screen divided by
   * the number of actions — so it would drift further from its icon on every
   * phone that is not the one it was eyeballed on.
   */
  mark: {
    minWidth: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },

  title: {
    fontSize: t.label,
    lineHeight: 13,
    marginTop: 1,
    color: colors.muted,
    textAlign: "center",
  },

  marker: {
    position: "absolute",
    top: -1,
    left: -7,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.accent,
  },
});

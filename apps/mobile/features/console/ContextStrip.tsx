import { Fragment, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { ContextRowMenu } from "./ContextRowMenu";
import { WorkspaceMark } from "./WorkspaceMark";
import { useWorkspaceIcons } from "./useWorkspaceIcons";
import { Icon } from "../design/components/Icon";
import { SketchBox } from "../design/components/sketch/SketchBox";
import { useMenuAnchor } from "../design/components/menuAnchor";
import type { Anchor } from "../design/components/popoverPlacement";
import { Text } from "../design/components/Text";
import { gradient } from "../design/css";
import { layout, pointerType as t, radii, space } from "../design/tokens";
import { useColors, useThemedStyles, type Colors, type Shadows } from "../design/theme";
import { offerOwnContext } from "../onboarding/route";
import { stripEntries, toneForKind } from "./strip";
import { atName } from "./format";
import type { ConsoleRoute } from "./nav";
import type { ConsoleContext } from "./types";

/**
 * The contexts, along the top of a phone.
 *
 * ## Why this exists at all
 *
 * A phone used to reach its other contexts through the rail, as a sheet the top
 * bar pulled in over the editor. That worked and cost more than it looked like:
 * every switch was a press to open a panel, a press to choose, and a scrim over
 * the note in between — and the panel was also the only route to the app's
 * other places, so one control carried two unrelated jobs and a person had to
 * know which. `features/app/frame.ts` has the whole argument and the invariant
 * it retired; the short version is that a phone now has **no left panel at
 * all**, and this row is half of what replaced it.
 *
 * The other half is the seventh key on the bottom row. Between them nothing
 * about navigating a phone is behind a control any more: the contexts are on
 * the glass, and so is the way to the app's other places.
 *
 * **On the glass, and no longer *over* the note.** This row was a slot in the
 * floating top bar, which meant the document ran behind it at every scroll
 * position — and it named the current context one line above a breadcrumb that
 * named it again. It is the first row of `NavBand` now, inside whatever
 * scroller the surface owns, with the path under it: it scrolls away with the
 * document and comes back by scrolling up. See that file for the whole
 * argument, and for why the lit pill is the way up.
 *
 * ## What is on it, and what is deliberately not
 *
 * Every context the viewer can reach, personal and shared undivided, ordered
 * by `strip.ts` — current first, then most recently visited. The kind is
 * the dot's colour rather than a heading, the strip carries no storage status,
 * and both of those are decisions with costs written down in that file.
 *
 * At the end sit the same two entries the rail keeps at the end of its groups,
 * under the same conditions and drawn the same way round: **"Claim your @name"
 * accented**, because the person it is for arrived through somebody else's
 * invitation and has no reason to suspect the product does anything else, and
 * it stops existing the moment it is used; **"New workspace" quiet**, because
 * it is a permanent verb and an accent on it would be an advertisement on every
 * screen of every session. `rail.ts` and `app-and-console.md` argue both; this
 * is the same decision on a second surface, not a new one.
 *
 * ## Plain words, not pills
 *
 * The contexts are drawn as words on the row, with no filled capsule behind
 * them (UI guide 4, "The account menu": no pill, no chip, no dot on a
 * workspace). Where you are is the same name in semibold; a pill that is a
 * control (the breadcrumb's head, `CurrentContextPill`) keeps its own surface.
 * The target stays 44pt, so the words are as easy to hit as the pills were.
 *
 * ## Three things about the drawing that are rules rather than styling
 *
 * **It scrolls and never wraps.** A second row of pills is a second band of
 * chrome, on the surface with the least room for one, appearing and
 * disappearing as somebody joins a workspace. `ScrollView horizontal` with
 * `flexShrink: 0` pills is the whole of it, and the fade at the trailing edge
 * is what says there is more — a pill cut in half by a hard edge reads as a
 * rendering bug, and the same pill under a falloff reads as a list.
 *
 * **Nothing truncates.** A pill is as wide as its name. `@acme-engineering`
 * ellipsised to `@acme-eng…` is two contexts that look identical, on the one
 * control whose entire job is telling them apart — so the row gets longer and
 * the scroll absorbs it. This is why there is no `numberOfLines` anywhere in
 * this file, and why adding one is a bug rather than a tidy-up.
 *
 * **Every pill has a real accessibility label.** The rail's own comment records
 * what this rule is for: "a rail that becomes a row of unlabelled glyphs to a
 * screen reader is not collapsed, it is broken", which is what killed an
 * earlier icon-only collapse. A pill here has visible text, but the dot beside
 * it does not and the current pill's state is a colour — so the name is spelled
 * out rather than left to be concatenated from whatever the platform finds
 * inside.
 *
 * ## The menu is outside the scroller, and that is not a detail
 *
 * A long press opens `ContextRowMenu` from the pill that was pressed: the pill
 * measures its own rect and the shared `Menu` hangs from it. The menu is
 * portalled out of the pills' horizontal scroller by `Menu` itself, so nothing
 * here has to lift it out of the scroller any more.
 */
export function ContextStrip({
  contexts,
  currentSlug,
  recent,
  loading,
  onOpen,
  onSelect,
  onLeaveContext,
  onClaimContext,
  onCreateWorkspace,
}: {
  contexts: readonly ConsoleContext[];
  /** The context being read right now. Pinned first, and lit. */
  currentSlug: string | null;
  /**
   * Most recently visited first — `useContextPlaces()`.
   *
   * Bare slugs by type, so this component imports no store. Empty until the
   * device answers, which orders the strip by the control plane's list for a
   * tick rather than drawing nothing.
   */
  recent: ReadonlyArray<{ slug: string }>;
  /** True while the context list's first round trip is outstanding. */
  loading: boolean;
  /**
   * Open a context.
   *
   * A slug rather than a route, because **where a context opens is not this
   * component's decision**: it is the path this device last had open there
   * (`contextHrefFor`), resolved by the layout at press time. A route worked
   * out when the strip rendered is the answer to where somebody was two
   * contexts ago.
   */
  onOpen: (slug: string) => void;
  /** A destination chosen from the long-press menu. */
  onSelect: (route: ConsoleRoute) => void;
  /** Leave a context. Receives the workspace id, like the rail's. */
  onLeaveContext?: (contextId: string) => void;
  /**
   * Claim a name, and make a workspace. Absent where there is nowhere to send
   * anybody — the landing page's picture of the console, the read-only demo —
   * which is also what makes a one-context strip disappear there. See
   * `stripEntries`.
   */
  onClaimContext?: () => void;
  onCreateWorkspace?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  // One menu at a time: opening a second closes the first, which is what every
  // menu bar does. The rail holds the same one answer for the same reason.
  const [menu, setMenu] = useState<{ slug: string; anchor: Anchor } | null>(null);

  const claim =
    onClaimContext !== undefined && offerOwnContext({ contexts, loading });
  const create = onCreateWorkspace !== undefined;
  const ordered = stripEntries(contexts, currentSlug, recent, { claim, create });
  if (ordered === null) return null;

  const menuContext = menu === null ? null : contexts.find((context) => context.slug === menu.slug) ?? null;

  /*
    A landmark, because on a phone this is *the* navigation and nothing else is.

    `AppFrame` declares `role="navigation"` on the rail column and on the rail
    sheet. Neither is rendered at compact — a phone has no rail
    (`features/app/frame.ts`) — and neither this strip nor `BottomBar` declared
    one, so a phone-width browser window had **zero** navigation landmarks: a
    screen-reader user rotoring by landmark, or a browser extension jumping to
    `<nav>`, found the whole of this console's navigation unreachable that way.
    Every pill has a real `aria-label`, which is what makes each *control*
    usable and is not the same capability as being able to find the group.

    `Contexts` rather than the rail's `Console`, because that is what this list
    is, and because the two are never on screen together — the rail is hidden at
    compact and this slot is only rendered there — so the names do not have to
    disambiguate anything, only describe.

    The bottom row keeps `role="toolbar"` and is deliberately not a second
    landmark: six of its seven keys are verbs about the open note, and calling a
    row of verbs "navigation" because one destination sits at the end of it
    behind a separator would make the landmark mean less, not more.
  */
  return (
    <View
      style={styles.strip}
      role="navigation"
      aria-label="Contexts"
      testID="context-strip"
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        /*
          The row is what scrolls; the strip is what is 34pt tall. Without this
          the ScrollView takes its own height from the tallest thing in it and
          the pills float in a band of their own making.
        */
        style={styles.scroll}
        testID="context-strip-scroll"
      >
        {ordered.map((context) => (
          <Fragment key={context.id}>
            {/*
              The divider before the pinned pill, and the whole of what a phone
              can spend on saying "the next one is not yours".

              A phone gets no hairline-and-a-line-of-prose: this row is 34pt on
              a 390pt screen and there is nowhere to put a sentence. So the
              separation is carried by two things that cost no height — this
              1pt rule, and the pill's own colour — and by one that costs
              nothing at all, which is that `stripOrder` puts the pinned context
              last unconditionally. That ordering is what makes the divider
              mean anything: "everything after this is different" is only true
              while exactly one pill follows it.
            */}
            {context.pinned === true ? (
              <View style={styles.pinnedDivider} aria-hidden />
            ) : null}
            <Pill
              label={atName(context.slug)}
              accessibilityLabel={
                context.slug === currentSlug
                  ? `${atName(context.slug)}, the context you are in`
                  : context.pinned === true
                    ? // Spelled out, because the divider and the colour that
                      // say this to everybody else say nothing here. The rail's
                      // rule: a mark with no text is not a mark to a screen
                      // reader.
                      `Open ${atName(context.slug)}, Context's own read-only workspace`
                    : `Open ${atName(context.slug)}`
              }
              current={context.slug === currentSlug}
              pinned={context.pinned === true}
              onPress={() => onOpen(context.slug)}
              onLongPress={(anchor) => setMenu({ slug: context.slug, anchor })}
              testID={`context-strip-${context.slug}`}
            />
          </Fragment>
        ))}

        {/*
          The claim entry, accented, at the end — the rail's rule and the rail's
          reason. It is a gap in the list rather than a verb about the
          application, so it sits after the contexts it is a gap among.
        */}
        {claim ? (
          <Pill
            label="Claim your @name"
            accessibilityLabel="Claim your name and create your own workspace"
            accented
            leading={<Icon name="plus" size={13} />}
            onPress={onClaimContext!}
            testID="context-strip-claim"
          />
        ) : null}

        {create ? (
          <Pill
            label="New workspace"
            accessibilityLabel="Create a new shared workspace"
            leading={<Icon name="plus" size={13} />}
            onPress={onCreateWorkspace!}
            testID="context-strip-create"
          />
        ) : null}
      </ScrollView>

      {/*
        The falloff at the trailing edge, over the scroller rather than in it.

        `pointerEvents="none"` because it lies across the pills at that end and
        a gradient that ate a press would make the last reachable context
        unpressable — which is the failure a decoration is allowed least of all.
        Native gets nothing from `gradient()` on some platforms and simply has
        no fade; the row still scrolls, which is the part that matters.
      */}
      <View style={styles.fade} pointerEvents="none" aria-hidden testID="context-strip-fade" />

      {menuContext === null || menu === null ? null : (
        <ContextRowMenu
          slug={menuContext.slug}
          anchor={menu.anchor}
          // The role, not the row's position: every workspace is "shared" under
          // this arrangement and some of them are yours, so a section-derived
          // answer offers Leave on a workspace you own and the press comes back
          // `OWNER_CANNOT_LEAVE`. Same rule as the rail's.
          canLeave={menuContext.role !== "owner"}
          // Open and nothing else, for the reasons in `contextMenuItems`.
          pinned={menuContext.pinned === true}
          onSelect={(target) => {
            setMenu(null);
            onSelect(target);
          }}
          onLeave={
            onLeaveContext
              ? () => {
                  setMenu(null);
                  onLeaveContext(menuContext.id);
                }
              : undefined
          }
          onDismiss={() => setMenu(null)}
        />
      )}
    </View>
  );
}

/**
 * The context you are in, at the head of the breadcrumb.
 *
 * ## Why it is here and not on the strip
 *
 * It was on the strip, lit and first, and the path line under it named the same
 * context again — `@seyi` twice in consecutive rows on a 390pt screen. The fix
 * shipped once as "drop the segment from the path", which removed the
 * duplication and the **way up** with it: a top-level folder has no ancestors,
 * so the path bar had nothing on it at all and there was no route back to the
 * root of your own context. That is the defect this replaces, and the owner's
 * own description of the shape is the specification:
 *
 * > when I'm on a workspace, the button for that workspace should essentially
 * > move to the breadcrumb… that workspace button removes from the workspace
 * > column, but is put in the breadcrumbs column. So I'm still able to get to
 * > the root.
 *
 * So the strip is the contexts you can switch **to** (`stripOrder` drops the
 * current one), and this is where you are, drawn as the same pill, at the head
 * of the path it is the root of. One context, one place, and the press does
 * something: it opens the context's root.
 *
 * ## The long-press menu came with it, and that is not a nicety
 *
 * Settings for a context is reached on a phone through this menu and nowhere
 * else — `contextMenu.ts`'s Settings row, held by `routeReachability`. Moving
 * the pill off the strip without its menu would have taken
 * `/console/[slug]/settings` off the phone entirely, which is the class of
 * regression the reachability registry exists for. Same menu, same rules about
 * when Leave is offered, hung from this row's rect like the strip's.
 */
export function CurrentContextPill({
  context,
  onOpenRoot,
  onSelect,
  onLeaveContext,
}: {
  /** The context being read. Never `null` here — the caller omits the pill. */
  context: ConsoleContext;
  /** Open this context at its root. The way up, and the reason for the press. */
  onOpenRoot: () => void;
  /** A destination chosen from the long-press menu. */
  onSelect: (route: ConsoleRoute) => void;
  onLeaveContext?: (contextId: string) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [menu, setMenu] = useState<Anchor | null>(null);
  /*
    A read of the shared cache, so the photo the foot row already fetched is
    drawn here without asking for it again.
  */
  const iconFor = useWorkspaceIcons();

  return (
    <View style={styles.currentAnchor} testID="nav-current-context">
      <Pill
        label={atName(context.slug)}
        /*
          It says where you are AND what pressing it does, because those are two
          facts and the pill's text carries one. "the context you are in" alone
          was true on the strip, where the press went nowhere somebody could
          see; here it opens the root and a screen reader has to be told that.
        */
        accessibilityLabel={`${atName(context.slug)}, the context you are in — open its root`}
        current
        /*
          `head`, and a mark with it.

          **No `leading` here used to mean no dot**, and that argument still
          holds exactly as written: the dot is `toneForKind`'s answer to "tell
          these contexts apart in a list", and a list of the one context you
          are standing in tells nothing apart.

          A mark is not a dot. It carries the workspace's own letter, so it
          answers *which* rather than *how is it* — which is the one question
          this control exists for, and the same reversal the pointer layout's
          switcher chip made when its `Dot` became a `WorkspaceMark`. The
          canvas draws it on both: `Phone-Note` opens with `[S] @seyi`.

          `toneForKind`'s answer is still in here, because `WorkspaceMark`
          takes a tone and paints itself with it — so a workspace whose storage
          is in trouble is still the thing your eye lands on.
        */
        leading={
          <WorkspaceMark
            label={atName(context.slug)}
            tone={toneForKind(context)}
            icon={iconFor(context)}
          />
        }
        head
        onPress={onOpenRoot}
        onLongPress={(anchor) => setMenu(anchor)}
        testID={`nav-context-${context.slug}`}
      />
      {menu === null ? null : (
        <ContextRowMenu
          slug={context.slug}
          anchor={menu}
          // The role, not a position: every workspace is "shared" and some are
          // yours, so a section-derived answer offers Leave on one you own and
          // the press comes back `OWNER_CANNOT_LEAVE`. Same rule as the strip's.
          canLeave={context.role !== "owner"}
          onSelect={(target) => {
            setMenu(null);
            onSelect(target);
          }}
          onLeave={
            onLeaveContext
              ? () => {
                  setMenu(null);
                  onLeaveContext(context.id);
                }
              : undefined
          }
          onDismiss={() => setMenu(null)}
        />
      )}
    </View>
  );
}

/**
 * One pill — a switcher mark, or the breadcrumb's quieter `head` variant.
 *
 * `flexShrink: 0` is the rule rather than the styling: a flex child in a row
 * shrinks by default, so without it the pills would compress to fit the strip's
 * width instead of overflowing it — every name ellipsised, nothing scrolling,
 * and the more contexts somebody has the less legible all of them get. The
 * scroller is what absorbs the width.
 *
 * **Exported, because the breadcrumb draws one too.** The context you are in is
 * the button at the head of the path (`CurrentContextPill` below), and it has to
 * be the *same component* as the ones on the strip — same target, same file, one
 * set of rules about truncation and labels — or the two rows come to disagree
 * about what a context looks like, which is how one of them silently drops a
 * rule the other keeps. `head` is that pill drawn smaller rather than a second
 * implementation: the two are no longer styled identically (see below), and the
 * fix for that was a variant on this component, not a fork of it.
 *
 * ## Why the head stopped being sized like the switcher
 *
 * They were the same object — `stripPill` 34, `radii.md`, `shadows.floating`,
 * `wsSwitch` 13px — for as long as the head *was* a switcher pill, moved down a
 * row when the contexts moved into the scroller (`docs/decisions/app-and-console.md`,
 * "The contexts moved into the scroller"). That stopped being the right size the
 * moment the two rows stopped meaning the same thing: row one is "go there", row
 * two's head is "you are here", and a control for the first drawn identically for
 * the second reads as the same kind of button in two colours rather than as two
 * different facts. Measured at 390×844: the head's mark was 68.1×34, 43% of that
 * width chrome, with a 13px label beside an 11px leaf it was supposed to be part
 * of the same line as.
 *
 * `head` therefore differs from the switcher mark in every way that made it read
 * as a second switcher: `layout.crumbPill` (26) rather than `stripPill` (34), no
 * `boxShadow` (the shadow's own justification — "the top row has no surface of
 * its own" — expired when the strip moved inside the scroller; see `NavBand`'s
 * header), `radii.xs` rather than `radii.md`, and an 11px mono label matching the
 * leaf's own size and weight rather than `wsSwitch`'s 13px body face — so colour
 * is what says "this is the context" and the row reads as one line. And no
 * `leading`: `toneForKind`'s dot exists to tell contexts apart *in a list*, and a
 * list of the one context you are standing in has nothing to tell apart.
 *
 * **What does not change**: `styles.target` — the pressable stays
 * `minTouchTarget` on both axes regardless of which mark is inside it, so a
 * two-character slug's head is still held at 44 by `minWidth` exactly as a
 * switcher pill is. Nothing truncates, `flexShrink: 0` is unchanged, and
 * `docs/decisions/app-and-console.md`'s "A context pill's target is not its
 * mark" is not reversed by any of this — that decision is about the *switcher*
 * pill, which keeps its 34pt mark and its shadow untouched.
 */
export function Pill({
  label,
  accessibilityLabel,
  current = false,
  accented = false,
  head = false,
  pinned = false,
  leading,
  onPress,
  onLongPress,
  testID,
}: {
  label: string;
  accessibilityLabel: string;
  /** The context being read. Lit, and always first. */
  current?: boolean;
  /**
   * The pinned context — Context's own workspace, which everybody reaches.
   *
   * Tinted whether or not it is the one being read, which is the opposite of
   * every other pill on this row: `current` is a *state* and this is a *fact
   * about the context*, so it must not go away when you walk into it. A pill
   * that only looked different while you were elsewhere would stop saying
   * "these notes are not yours" exactly when somebody is reading them.
   */
  pinned?: boolean;
  /** The claim entry, and only that one. See the file comment. */
  accented?: boolean;
  /**
   * The breadcrumb's own mark, not a switcher pill drawn a second time. See
   * the file comment for the whole argument; only `CurrentContextPill` passes
   * this.
   */
  head?: boolean;
  leading?: React.ReactNode;
  onPress: () => void;
  /** Receives this pill's rect, which the context menu hangs from. */
  onLongPress?: (anchor: Anchor) => void;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  // The rect is what the context menu hangs from, so the pill measures itself
  // on a long press and hands that over.
  const trigger = useMenuAnchor();
  // The strip's words carry no surface; the breadcrumb's head keeps its own.
  const plain = !head;
  return (
    <Pressable
      ref={trigger.ref}
      role="button"
      accessibilityLabel={accessibilityLabel}
      // The lit pill is a *selected* control rather than a differently coloured
      // one, so a screen reader is told the same thing the colour says.
      aria-selected={current || undefined}
      onPress={onPress}
      onLongPress={onLongPress === undefined ? undefined : () => trigger.measure(onLongPress)}
      testID={testID}
      /*
        The **target**, which draws nothing. `accountAvatar`'s rule — "what a
        thumb hits is the pressable around it, and the caller pads to the floor"
        — finally applied here: the mark inside is what somebody sees, and this
        is what they hit. Collapsing the two is how "make the pills smaller"
        becomes navigation a phone misses. Unaffected by `head`: a quieter mark
        still needs the same floor under it.
      */
      style={styles.target}
    >
      {({ pressed }) => (
      <View
        style={[
          styles.pill,
          plain && styles.plain,
          !plain && styles.raised,
          /*
            Before `current`, deliberately. The lit treatment has to win the
            background when you are standing in the pinned context, or the row
            stops answering "where am I" for the one context most likely to be
            mistaken for somewhere else. What survives either way is the border
            and the label colour, which `pillPinned` sets and `pillCurrent`
            does not touch — so the pill still reads as violet while lit.
          */
          pinned && !plain && styles.pillPinned,
          current && !plain && styles.pillCurrent,
          accented && !plain && styles.pillAccent,
          pressed && (plain ? styles.plainPressed : styles.pillPressed),
          /*
            Last, though it does not have to win over anything here to be
            correct: `pillHead` sets size, radius and shadow, `pillCurrent`
            sets only `backgroundColor`, and the two never touch the same
            property (checked — swapping this order changes nothing
            `navBand.test.ts` or any other suite can see). Kept last anyway so
            a future property added to either one fails safe: `head`'s own
            sizing is the one this pill is actually drawn for.
          */
          head && styles.pillHead,
        ]}
        testID={testID === undefined ? undefined : `mark-${testID}`}
      >
      {leading}
      {/*
        No `numberOfLines`. A truncated context name is two contexts that look
        the same on the control whose job is telling them apart — see the file
        comment.
      */}
      {plain && current ? (
        // Where you are, on the strip: the blue highlighter swipe behind the
        // name (UI guide 4, "The account menu"), seeded by the name so it keeps
        // one drawing.
        <SketchBox look="marker" color={colors.here} seed={`here:${label}`}>
          <Text variant="wsSwitch">
            {label}
          </Text>
        </SketchBox>
      ) : (
      <Text
        variant={head ? "mono" : "wsSwitch"}
        style={[
          // Before `current` for the reason the fill is: being lit changes the
          // ground, and this is what keeps the violet reading after it has.
          pinned && styles.pillPinnedLabel,
          current && styles.pillCurrentLabel,
          accented && styles.pillAccentLabel,
          head && styles.pillHeadLabel,
        ]}
      >
        {label}
      </Text>
      )}
      </View>
      )}
    </Pressable>
  );
}

const makeStyles = (colors: Colors, shadows: Shadows) => StyleSheet.create({
  /**
   * The band, which is the first row of the navigation band.
   *
   * **It was the flexible middle of the phone's top row, and `flex: 1` was the
   * whole of it.** That is where the two paragraphs below come from, and both
   * are kept because each records a measurement rather than a preference.
   *
   * The first: the obvious second half of `flex: 1` is a no-op here. In CSS a
   * flex child's automatic minimum size is its content, so the reflex is
   * `minWidth: 0` to stop a strip holding six long names from pushing the
   * trailing capsule off the glass. That line was written, and sabotaging it
   * changed nothing: react-native-web puts `min-width: 0` (and
   * `min-height: 0`) in the **base style of every `View`**, and Yoga has no
   * `min-width: auto` to begin with, so there is nothing on either platform for
   * it to override. It is gone, along with the assertion that was passing over
   * its absence.
   *
   * The second: what kept the capsule safe while this lived in the top bar was
   * that `flex: 1` — the strip took what the pinned account mark and the
   * trailing capsule left, and no more. **There is no capsule beside it any
   * more**: the strip is the
   * first row of `NavBand`, inside the scroller, where the only thing along
   * that axis is the width of the surface. So the width rule is `stretch` and
   * the height is the pills', and a `flex: 1` here would now be a child of a
   * *column* asking for the remaining height of a container that has none —
   * which is a row that collapses to nothing.
   */
  strip: {
    alignSelf: "stretch",
    justifyContent: "center",
    position: "relative",
  },
  /**
   * `CurrentContextPill`'s root. Its menu is portalled by the shared `Menu`, so
   * it needs no positioned ancestor here.
   *
   * `flexShrink: 0` for the pills' own reason: this sits in a
   * scrolling row beside the path segments and must not compress when the path
   * is long.
   */
  currentAnchor: { flexShrink: 0 },
  scroll: { flexGrow: 0 },
  /** Tighter than `space.x2`: the gap is the other half of "more of them fit". */
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },

  /**
   * What a thumb hits. It draws nothing.
   *
   * `minTouchTarget` on **both** axes with the mark centred inside it, so the
   * pill can be as small as the design wants without the target following it
   * down. `contextStrip.test.ts` holds both halves and they fail separately.
   *
   * The width half was claimed here and not written, which was harmless while
   * the pill was a stadium and stopped being harmless in the change that made
   * it "smaller and squarer": the horizontal saving is where that was actually
   * paid, so a short slug's target came out about 31pt wide on the phone's only
   * way between contexts.
   *
   * `minWidth`, so a long slug's pill stays wider than the floor rather than
   * being clamped to it, and `alignItems` so the mark stays centred inside a
   * target the mark is narrower than.
   *
   * (A docblock about the *pill* — `chrome` fill, floating shadow, full radius,
   * `chromeButton` for the height — stood above this one describing a rule two
   * declarations further down. It is on `pill` now, where the values it
   * explains are.)
   */
  target: {
    flexShrink: 0,
    height: layout.minTouchTarget,
    minWidth: layout.minTouchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  /**
   * What somebody sees: smaller than the target and squarer than a stadium.
   *
   * A pill lying on the note, the same object the toggle and the capsule beside
   * it are: `chrome` fill, a floating shadow, a full radius. **"The top row has
   * no surface of its own, so anything on it that is not drawn as an object has
   * nothing behind it" was true of this row when it floated in `AppFrame`'s own
   * `topBarCompact`, and it stopped being true when the strip moved inside the
   * scroller** (`docs/decisions/app-and-console.md`, "The contexts moved into
   * the scroller") — row one now sits above the pane's own surface, which is
   * why `head` (below) can drop this shadow without floating over nothing. The
   * switcher pill keeps it regardless: it is still read at a glance while
   * scrolling past whatever is under it, which is exactly the case a floating
   * mark is for.
   *
   * The owner asked for both, off a real recording — "smaller and squarer" so
   * more workspaces are on screen at once — and the horizontal saving is where
   * that is actually paid: `space.x2` of padding instead of `space.x3`, and a
   * tighter gap on the row, which is what puts another context on the glass at
   * 390pt rather than the two points of height.
   *
   * `radii.md` rather than `radii.pill` is the "squarer" half. A stadium reads
   * as a *button*; a rounded rectangle reads as a tab, which is what this is.
   */
  pill: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: layout.stripPill,
    paddingHorizontal: space.x2,
    borderRadius: radii.md,
    backgroundColor: colors.chrome,
  },
  /** The lift a switcher pill has. Not on `plain`, which is words on the glass. */
  raised: { boxShadow: shadows.floating },
  pillPressed: { backgroundColor: colors.chromePressed },
  /**
   * The strip's words: no surface, no radius, no shadow. The row is plain
   * text on the glass, and a press dims the word rather than filling it.
   */
  plain: {
    backgroundColor: "transparent",
    borderRadius: 0,
    paddingHorizontal: space.x1,
  },
  plainPressed: { opacity: 0.6 },
  /**
   * The breadcrumb's head — the same pill, drawn quieter. See `Pill`'s file
   * comment for the measurement and the full argument; this is the four
   * property changes it comes down to. Applied last in the style array so it
   * wins over `pill`'s own sizing rather than merging with it.
   */
  pillHead: {
    height: layout.crumbPill,
    paddingHorizontal: 6,
    borderRadius: radii.xs,
    // Not merely omitted: `pill` sets one, and a later array entry must say
    // "none" to actually remove it rather than leaving it standing.
    boxShadow: "none",
  },
  /** 11px mono, matching the leaf beside it — see `Pill`'s file comment. */
  pillHeadLabel: { fontSize: t.label, fontWeight: "600", color: colors.accentText },
  /**
   * Where you are.
   *
   * Filled rather than outlined, because the strip is read at a glance while
   * scrolling and a border is the first thing that stops being visible at that
   * speed. It is also always the first pill (`stripOrder`), so the two signals
   * agree and neither has to carry it alone.
   */
  pillCurrent: { backgroundColor: colors.accentDim },
  pillCurrentLabel: { color: colors.accentText },
  /** The claim entry only. See the file comment for why not "New workspace". */
  pillAccent: { backgroundColor: colors.accentDim },
  pillAccentLabel: { color: colors.accentText },

  /**
   * The pinned context's pill, in the palette's existing "somebody else's
   * access" pair rather than in a colour invented for it.
   *
   * `sharedWash`/`sharedText` are the violet `ContinuityDemo` and the map
   * already use for exactly this meaning, and `tokens.ts` carries both in each
   * palette — which is the whole reason this needed no new token: a hardcoded
   * `#D8C9FF` is legible on the dark ground and invisible on the light one, and
   * that mistake is already recorded there.
   *
   * A border as well as a fill, because the fill is the half that loses: a lit
   * pinned pill takes `pillCurrent`'s accent ground on top of this one, and the
   * border and the label are what go on saying whose context it is.
   */
  pillPinned: {
    borderColor: colors.sharedBorder,
  },
  pillPinnedLabel: { color: colors.sharedText },

  /**
   * The rule before the pinned pill. A phone's whole separation budget.
   *
   * `alignSelf: "stretch"` with vertical inset rather than a fixed height, so
   * it is as tall as the pills beside it however the type scales — a 1×12pt
   * bar next to a pill that has grown to 40 reads as a stray mark.
   */
  pinnedDivider: {
    width: StyleSheet.hairlineWidth,
    alignSelf: "stretch",
    marginVertical: space.x1,
    marginHorizontal: space.x1,
    backgroundColor: colors.lineStrong,
  },

  /**
   * The trailing falloff.
   *
   * To the editor's surface rather than to the chrome, because the compact top
   * row draws no surface of its own and what is behind the strip at that edge
   * is the document. 24pt is about a pill's leading padding plus its dot —
   * enough that a half-visible pill reads as continuing rather than as clipped,
   * and narrow enough not to dim a whole name.
   */
  fade: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    width: 24,
    ...gradient(`linear-gradient(to right, ${colors.surfaceClear}, ${colors.surface})`),
  },
});

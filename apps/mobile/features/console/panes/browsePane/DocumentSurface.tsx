import { useCallback, useMemo, useRef, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFlagWhereConnected } from "../../../flags/useFlag";
import { ScreenViewport, type useSurfacePadding } from "../../../app/Screen";
import { PageSlide } from "../../../design/components/PageSlide";
import { useThemedStyles } from "../../../design/theme";
import { computerSlideDirection } from "../../home/computerHistory";
import { slideDirection } from "../../home/phoneBack";
import { EdgeSwipeHome } from "../../home/EdgeSwipeHome";
import { projectsFolderNow } from "../../files/jobIcons/jobFoldersNow";
import { barRoomFor } from "../../phoneShell/barRoom";
import { usePhoneShell } from "../../phoneShell/PhoneShellContext";
import type { classifyCommsPath } from "../../communications/paths";
import type { entryAt } from "../../files/tree";
import { makeStyles } from "./styles";
import { leftAt, rememberScroll, usePageScroll } from "./pageScroll";

/** The phone slide's key for the map: no path can be it (`phoneBack.ts` reads it). */
export const MAP_PAGE_KEY = "\u0000map";

/** A page the phone's bar of tabs opens: Home, or Projects. */
const isTabRoot = (key: string) => key === "" || key === projectsFolderNow();

/**
 * Where the document goes: into its own scroller, into the phone's page
 * scroller with the path and the notices above it, or into the pointer
 * layout's page scroller. What the document is, is `BrowseDocument`'s.
 */
export function DocumentSurface({
  selected,
  compact,
  commsRoute,
  padding,
  openDocument,
  notices,
  fill = false,
  flush = false,
  onSwipeHome,
  home,
  topPage = "",
  noteComing = null,
  centred = false,
  grows = false,
}: {
  selected: ReturnType<typeof entryAt>;
  compact: boolean;
  commsRoute: ReturnType<typeof classifyCommsPath> | null;
  padding: ReturnType<typeof useSurfacePadding>;
  openDocument: ReactNode;
  notices: ReactNode;
  /**
   * A page that fills the slot edge to edge and scrolls nothing (the live
   * map): no page scroller, no reading margin. On a phone it is still one
   * slide, and it stops at the top bar and the toolbar rather than passing
   * under them, since a canvas cannot pay for chrome in content padding.
   */
  fill?: boolean;
  /** A pointer layout's written note, whose editor brings the page's padding itself. */
  flush?: boolean;
  /** A phone's swipe in from the left edge: straight Home. Absent on Home. `false` when the page would not be left. */
  onSwipeHome?: () => boolean;
  /** The phone's Home, drawn under a page a finger is pulling off it (`EdgeSwipeHome`). */
  home?: ReactNode;
  /** The page key when nothing is selected: Inbox (`""`) or Folders (`FOLDERS_PAGE`). */
  topPage?: string;
  /**
   * The note on its way, with a row or without one yet. The page wears the note's colour and, on a phone, clears the
   * top bar for the loading bars, which bring no scroller of their own; the slide counts it as the note's page already.
   */
  noteComing?: string | null;
  /** A page of a few words in the middle of the pane (`DidntOpenNote`): it fills the region, and scrolls only on a screen too short for it. */
  centred?: boolean;
  /** On a phone, what is under the notices is as tall as what is left of the screen, so a few words sit in its middle (`LayingOutPage`). */
  grows?: boolean;
}) {
  const fixesOn = useFlagWhereConnected("mobile.small-page-fixes");
  const keepPageReturn = useFlagWhereConnected("app.page-return-memory");
  const styles = useThemedStyles(makeStyles);
  // There a swipe right is the files, from anywhere on the page.
  const shell = usePhoneShell();
  const inShell = shell !== null;
  const insets = useSafeAreaInsets();
  // Projects has the bar of tabs over its foot; Home's list leaves that room itself.
  const workTab = shell?.work.at === "projects";
  const foot = workTab && shell?.workPage?.back == null ? barRoomFor(insets.bottom) : padding.content.bottom;
  /**
   * Whether whatever `openDocument` is about to draw brings its own scroller.
   *
   * ## Why the pane has to answer this
   *
   * A phone puts the whole region in one scroller and every document rides it.
   * A pointer layout cannot: `NoteEditor` owns a scroller *because* it does —
   * `NoteAccessory` is positioned against the bottom of the region and inside a
   * scroll container would ride away with the content — and a scroller nested
   * in a scroller is two scrollbars and a wheel event that goes to the wrong
   * one. So the pointer branch supplies a page scroller only where the document
   * does not have one, and that is a question only this file can answer,
   * because this file is where the branch that picks the document lives.
   *
   * ## What it was before
   *
   * `<View style={styles.body}>{openDocument}</View>`, for everything. A note
   * was fine and so was a conflict; **a folder listing, the Inbox, a channel
   * and a contact page had no scroller at all** — and neither did anything
   * above them, so there was nothing on the screen that could scroll. Measured
   * in Chromium at 1440×900 on a fifty-row `4-archive`: the last row laid out
   * at y≈1850, and walking up from it to the document found no ancestor with a
   * scrolling overflow. The rows past the fold were drawn and simply
   * unreachable — no scrollbar, no wheel, no keyboard, and no hint that the
   * listing went on. Reported 2026-09-18 against exactly that folder.
   *
   * ## Why it is one expression and not a flag per branch
   *
   * It is derived from the same two values the chain below switches on, in the
   * same order, so the two cannot drift into disagreeing about which surface is
   * on screen. Read it against `openDocument`:
   *
   *  - no selection — the empty state, or the phone's landing listing: neither
   *    scrolls itself;
   *  - a comms route — `ChannelDayView` owns a scroller (it scrolls to the
   *    anchored message on open, which is the whole reason it has one); the
   *    Inbox, a channel and a contact page do not;
   *  - otherwise a file — `ConflictResolver` and `NoteEditor` both own one, and
   *    they are the only two things a `file` selection can draw, besides a
   *    chat's history file, which opens as its history (`HistoryFileView`)
   *    and owns one too, so its title and filters stay above the lines and
   *    it can open at the newest (Dev, 2026-11-03).
   */
  const documentOwnsScroller = selected !== null && (commsRoute === null ? selected.kind === "file" : commsRoute.kind === "channel-day");

  const pageKey = selected?.path ?? noteComing ?? topPage;
  // A page back from a full-page slot (Mail, the map): where it was left is put back, while the flag is on (SUPA-527).
  const previousFill = useRef(fill);
  const returnToPage = previousFill.current && !fill;
  previousFill.current = fill;
  const restoredOffset = usePageScroll(pageKey, returnToPage && keepPageReturn);
  // One object per offset: a fresh one each render could set the offset again under a scrolling thumb.
  const startAt = useMemo(() => ({ x: 0, y: restoredOffset }), [restoredOffset]);
  // A swipe has already carried Home into place, so it does not slide in as well.
  const landed = useRef(false);
  // From one of the phone's tabs to another is no step in or out either.
  const tabs = useRef(inShell);
  tabs.current = inShell;
  const arrives = useCallback((from: string, to: string) => (landed.current || (tabs.current && isTabRoot(from) && isTabRoot(to)) ? "none" : slideDirection(from, to)), []);

  if (fill) {
    return compact ? (
      <PageSlide pageKey={MAP_PAGE_KEY} directionOf={slideDirection} testID="page-slide">
        <ScreenViewport padding={padding}>
          <View style={[styles.fill, { paddingTop: padding.content.top, paddingBottom: padding.content.bottom }]}>
            {openDocument}
          </View>
        </ScreenViewport>
      </PageSlide>
    ) : (
      <>
        {notices}
        <View style={styles.fill}>{openDocument}</View>
      </>
    );
  }

  return (
    <>
      {/*
        The document, and the one full-bleed scroll surface it lives on.

        On a phone nothing here is a band the note is kept out of. The region
        runs from the top of the glass to the bottom, the toolbar and the top
        bar lie over it, and the scroller pays for both in **content padding**
        with matching `scrollIndicatorInsets` — so the first line and the last
        can each be brought out from under the chrome and everything between
        passes behind it. Padding the content rather than shrinking the viewport
        is the whole difference: a scroller that stops where the toolbar begins
        has a hard edge across the glass and can never scroll its last line
        clear of anything.

        A note brings its own scroller rather than sitting in this one, and that
        is not a preference. `NoteAccessory` rides above the keyboard by being
        absolutely positioned at the bottom of the *region*; inside a scroll
        container it would anchor to the bottom of the content instead and ride
        away with it. So `NoteEditor` owns a scroller with the accessory bar as
        its sibling, and takes the notices as a prop so they scroll with the
        document rather than pinning a band above it.
      */}
      {compact ? (
        /*
          One slide for every page a phone shows, so going from a folder into
          a note — two different branches below — is still one navigation the
          slide can see (`PageSlide`).
        */
        <EdgeSwipeHome
          onHome={inShell || pageKey === "" ? undefined : onSwipeHome}
          home={
            <ScreenViewport padding={padding} style={styles.statusBand}>
              <ScrollView
                contentOffset={{ x: 0, y: leftAt("") }}
                showsVerticalScrollIndicator={false}
                style={styles.scroll}
                contentContainerStyle={{ paddingTop: padding.content.top, paddingBottom: padding.content.bottom }}
              >
                <View style={styles.bodyCompact}>{home}</View>
              </ScrollView>
            </ScreenViewport>
          }
          pageKey={pageKey}
          landed={landed}
        >
          <PageSlide pageKey={pageKey} directionOf={arrives} testID="page-slide">
            {centred ? (
              <ScreenViewport padding={padding} style={styles.statusBand}>
                <ScrollView
                  key={pageKey}
                  style={styles.scroll}
                  contentContainerStyle={{ flexGrow: 1, paddingTop: padding.content.top, paddingBottom: padding.content.bottom }}
                >
                  {openDocument}
                </ScrollView>
              </ScreenViewport>
            ) : selected !== null && selected.kind === "file" && noteComing === null ? (
              openDocument
            ) : (
              /*
              The status bar's band goes on the box *around* the scroller and our
              own chrome inside it — see `SurfacePadding` in `app/frame.ts`. Spent
              together on the content, the whole inset scrolled away with the
              listing and the folder's rows rode up under the clock.
            */
              <ScreenViewport padding={padding} style={[styles.statusBand, workTab && styles.onGround]}>
                <ScrollView
                  /*
                    One scroller per page. It was one for every page, so a
                    folder opened from halfway down Home arrived halfway down
                    itself and then jumped to the top as it filled in. A page
                    gone back to is where it was left (`pageScroll`).
                  */
                  key={pageKey}
                  contentOffset={startAt}
                  onScroll={(event) => rememberScroll(pageKey, event.nativeEvent.contentOffset.y)}
                  scrollEventThrottle={64}
                  style={[styles.scroll, workTab && styles.onGround]}
                  contentContainerStyle={{
                    ...(fixesOn || grows ? { flexGrow: 1 } : {}),
                    paddingTop: padding.content.top,
                    paddingBottom: foot,
                  }}
                  scrollIndicatorInsets={{
                    top: padding.content.top,
                    bottom: padding.content.bottom,
                  }}
                  testID="browse-scroll"
                >
                  {notices}
                  {/* Notes has a ground of its own, which a short list brings down to the bottom of the screen; a folder's page stays as long as its rows. */}
                  <View style={[styles.bodyCompact, (grows || (fixesOn && pageKey === "")) && styles.bodyGrows]}>{openDocument}</View>
                </ScrollView>
              </ScreenViewport>
            )}
          </PageSlide>
        </EdgeSwipeHome>
      ) : (
        /*
          A computer's page arrives too: a small nudge and a fade, where a
          phone's crosses a third of the screen (`pageArrival`). One slide
          around both branches below, so going from a folder into a note is
          one navigation it can see.
        */
        <PageSlide pageKey={pageKey} directionOf={computerSlideDirection} testID="page-slide">
          {documentOwnsScroller && !centred ? (
            <>
              {notices}
              <View style={flush ? styles.bodyFlush : styles.body}>{openDocument}</View>
            </>
          ) : (
            /*
              The pointer layout's page scroller, for the documents that do not
              bring one — see `documentOwnsScroller` for which and why.

              The padding is the content container's rather than the box's, for the
              same reason the phone's scroller pays its chrome in content padding: a
              scroller inset by its parent has a hard edge and a track that floats
              away from the pane. `flexGrow: 1` on the content keeps a short page
              filling the region, which is what `FolderView`'s own `flexGrow`
              needs — its right-click background is the whole area, not a strip
              under the last row, and a content container that hugged its children
              would shrink that target to the height of the listing.
            */
            <>
              {notices}
              <ScrollView style={styles.page} contentContainerStyle={styles.pageContent} testID="document-scroll">
                {openDocument}
              </ScrollView>
            </>
          )}
        </PageSlide>
      )}
    </>
  );
}

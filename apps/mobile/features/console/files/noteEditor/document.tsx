import { lengthInFrontMatter } from "../transcript/model";
import { Platform, View } from "react-native";
import { noteGutterFor } from "../../../app/frame";
import { layout } from "../../../design/tokens";
import { DrawingEditor } from "../DrawingEditor";
import { SourceSheetView } from "../data/SourceSheetView";
import { PageView } from "../pageView/PageView";
import { ActivityPage } from "../../activity/ActivityPage";
import { ACTIVITY_PATH } from "../../activity/activity";
import { lastChangeOf } from "../../activity/lastChange";
import { LockedNoteView } from "../../encryption/LockedNoteView";
import { LiveEditor } from "../LiveEditor";
import { displayName } from "../paths";
import { splitForEditing } from "../frontmatter";
import { withoutVisibility } from "./Properties";
import { StarterLinePlacement } from "./StarterLinePlacement";
import { StarterAskPlacement } from "./StarterAskPlacement";
import { StarterAsk } from "./StarterAsk";
import { isAskStarter, onlyStarterMark, starterLineWords } from "./starterLine";
import { changeProperty, propertyRows } from "./propertyEdit";
import { NoteRoutineBar, type NoteEdit } from "../../routines/RoutineBar";
import { ContactHeader } from "../../communications/ContactHeader";
import { RecentRunsSection } from "../../routines/RecentRuns";
import { editChangesTitle } from "../linkedTitle";
import { ChipsPlacement } from "./chips/ChipsPlacement";
import { chipsFit } from "./chips/chipModel";
import { dataFolderNow } from "../jobIcons/jobFoldersNow";
import { isMetricNotePath } from "../data/metrics";
import { MetricNoteView } from "../data/MetricNoteView";
import type { NoteView } from "./view";

/**
 * How long after the note comes to rest a focus still counts as part of the
 * swipe rather than as a press, in milliseconds.
 *
 * The trailing half of the rule in `NoteEditor`'s `moving`/`settledAt`, for the
 * two cases the flag itself cannot see: a slow drag that ends with no fling,
 * and the web, where only `onScroll` is forwarded. A quarter of a second —
 * long enough to cover a touch-up landing a frame or two after the last scroll
 * event, short enough that somebody who scrolls, stops, and then taps to type
 * gets their keyboard. Named here rather than typed at the call site because it
 * is the whole of the judgement.
 */
const SCROLL_GRACE_MS = 250;

/**
 * The document column: the Properties row over whichever of the four things
 * this note is drawn as — the activity list, a drawing, a locked envelope, or
 * the editor. Called from `noteFlow`, during `NoteEditor`'s render.
 */
export function noteDocument(view: NoteView) {
  const {
    compact,
    styles,
    setDocWidth,
    docRef,
    passphraseLocked,
    frontmatter,
    docWidth,
    activityList,
    activity,
    activityShared,
    openedAt,
    state,
    onOpenNote,
    drawing,
    sheet,
    pageView,
    padding,
    canEdit,
    onChange,
    drawingCollaboration,
    visibility,
    say,
    encryption,
    presence,
    bodyOnly,
    recordingHere,
    body,
    editable, typingSoon,
    collaborativeChange,
    collaborativeVersionedChange,
    onSave,
    controls,
    titleHint,
    itemHint,
    setLineState,
    holdLink,
    moving,
    settledAt,
    setFocused,
    scroller,
    offset,
    notePaths,
    notePathsWhole,
    onOpenLink,
    onOpenTag,
    onMissingNote,
    onSuggest,
    onPickSuggestion,
    voice,
    setDictateAsked,
    onPreviewLinks,
    noteScroll,
    onSubmitForm,
    onReadFormResponses,
    onVoteForm,
    onUpdateFormResponse,
    onRetractFormResponse,
    onLoadImage,
    onStoreImage,
    commenter,
    commentModerator,
    onSignInToComment,
    texInNote,
    onImageProblem,
    folderLists,
    people, sheetRow,
    onTitleCaret,
    titleNote,
    chipHost,
    askHost,
    addAsked,
    trashed,
    onTrash,
  } = view;
  /*
    The native editor says focus and nothing finer, so there "in the title"
    starts with a local edit that changed the title and ends when the keyboard
    goes away — the rename runs then. Focus alone does not count: a
    collaborator's title arriving while this person types in the body is
    theirs to rename (`editChangesTitle`). The web editor reports the caret
    itself.
  */
  /*
    The whole note, changed through the same `onChange` a keystroke takes, so a
    property change or a pause saves, merges into a collaborator's typing and
    shows in the editor exactly as if it had been typed into the YAML.
    `undefined` where the note can't be changed here.
  */
  const wholeEdit: NoteEdit | undefined =
    editable && !drawing && !activityList
      ? (change) => {
          const shared = presence?.collaboration;
          const current = shared?.text ?? state.draft;
          const changed = change(current);
          if ("error" in changed) return changed.error;
          if (changed.text === current) return null;
          // Against the snapshot this text was read from, so an edit
          // that arrived since this render is merged, never undone.
          if (shared !== undefined) shared.onVersionedChange(changed.text, shared.revision);
          else collaborativeChange(changed.text);
          return null;
        }
      : undefined;
  /*
    The note's details line under its name (`chips/PropertyChips.tsx`): its
    owner, day and status, how many more properties it has, and who changed it
    last. On every note somebody writes in, a new one included; a website page
    or `privacy.md` gets it only for the properties it has (`chipsFit`). Not on
    a drawing, a sheet, the activity list, or a locked or encrypted note.
  */
  const adding = addAsked > 0 && wholeEdit !== undefined;
  /*
    A metric note in the Data folder's `metrics/` opens as board 12: its
    front matter drawn as the metric's properties and its readings worked out
    as it is read, in place of the folded Properties row
    (`data/MetricNoteView.tsx`). The body under it stays the person's text.
  */
  const metricNote = !passphraseLocked && !state.encrypted && isMetricNotePath(state.path, dataFolderNow());
  /*
    Who changed this note last, when it was not the reader's own hand (board 3,
    option A, owner 2026-10-17): Recent lists only what they did, so their
    agents' work is said here, where the note is.
  */
  const changed = activity === undefined ? null : lastChangeOf(activity.entries, state.path, activity.me ?? null, Date.now());
  const lastChange =
    changed === null
      ? null
      : { text: changed.text, onOpen: onOpenNote === undefined ? undefined : () => onOpenNote(ACTIVITY_PATH) };
  /*
    Not on a starter note whose only property is its starter mark, unless
    somebody else changed it last (SUPA-205): its plain line sits under the name
    where this one would. ••• → Add property still opens the rows.
  */
  const rows = metricNote ? [] : withoutVisibility(propertyRows(frontmatter));
  const chipsOn =
    state.path !== null &&
    !passphraseLocked &&
    !state.encrypted &&
    !drawing &&
    !sheet &&
    !activityList &&
    (chipsFit(state.path) || rows.length > 0 || adding) &&
    !(onlyStarterMark(frontmatter) && lastChange === null && !adding);
  // A starter note's plain line, first in the same place (`starterLine.ts`).
  const starterWords = metricNote ? null : starterLineWords(frontmatter, state.path ?? null);
  // The Ask Tex starter's one button, under its first paragraph (`StarterAskPlacement`).
  const askStarter = isAskStarter(presence?.collaboration?.text ?? state.draft, state.path ?? null);
  // Where the note's own first character is — see the Properties call below.
  const gutter = compact ? layout.noteMargin : noteGutterFor(docWidth);
  const localTitleEdit = (text: string) => {
    if (Platform.OS === "web") return;
    if (editChangesTitle(presence?.collaboration?.text ?? state.draft, text)) onTitleCaret?.(true);
  };
  return (
    <View
      ref={docRef}
      style={compact ? undefined : styles.document}
      /*
        The column's width, so the Properties row can start where the note's
        own first character does. Measured rather than derived from the
        window for `BrowsePane`'s reason: this is inside the editor region,
        and how much of the window that region gets depends on a tree
        somebody drags.
      */
      onLayout={
        compact ? undefined : (event) => setDocWidth(event.nativeEvent.layout.width)
      }
    >
        {/*
          A contact page's name, identifiers and "Contact" mark, over its
          Properties and body (`communications/ContactHeader.tsx`). Nothing
          for any other note.
        */}
        {/*
          A page opens as nothing but the page (owner, 2026-10-27: "no
          properties, no floating buttons, nothing but the page please"): no
          contact header, Properties or routine bar over it. "Edit as text" is
          a row in the ••• sheet (`pageView/pageText.ts`).
        */}
        {passphraseLocked || drawing || sheet || activityList || pageView ? null : (
          <ContactHeader path={state.path} text={presence?.collaboration?.text ?? state.draft} gutter={gutter} />
        )}
        {/*
          Nor over a drawing: the canvas is the whole page (owner,
          2026-10-30), and its front matter is the Excalidraw plugin's
          bookkeeping, not anything a person filed.
        */}
        {metricNote ? (
          <MetricNoteView
            path={state.path!}
            text={presence?.collaboration?.text ?? state.draft}
            source={folderLists}
            compact={compact}
            gutter={gutter}
            {...(onOpenNote === undefined ? {} : { onOpen: onOpenNote })}
          />
        ) : null}
        {/*
          A routine note's schedule, last run, Run now and Pause, and on a
          medium window its recent runs folded under it (`routines/`). Nothing
          for any other note, and nothing where there is no control plane.
          Pause writes `paused: yes` through `wholeEdit`, the Properties
          panel's own path, so the file stays the whole truth.
        */}
        {passphraseLocked || drawing || sheet || activityList || pageView ? null : (
          <>
            <NoteRoutineBar text={presence?.collaboration?.text ?? state.draft} onEdit={wholeEdit} gutter={gutter} />
            <RecentRunsSection where="top" gutter={gutter} />
          </>
        )}
        {activityList ? (
          /*
            The activity file opens as a list, and the pencil opens its
            Markdown.

            Not the drawing's trade below, and the difference matters. A
            drawing *must* not reach a text editor: one keystroke in that
            base64 and the diagram is gone. Nothing here is destroyed by
            typing — the region between the markers is rebuilt from
            `.context/audit/` on the next change and everything either side
            is kept forever (`renderFile` splices) — so refusing the editor
            would be the product deciding somebody may not look at their own
            file, on nothing but taste.

            What is true is that a dated list is a thing to *read*, and a
            text editor shows it with a machine comment after every line. So
            the list is the default and the source is a press away: `Open in
            new tab` works, a link to it works, and Obsidian draws it as the
            document it is.
          */
          <ActivityPage
            activity={activity!}
            shared={activityShared}
            now={openedAt}
            source={state.draft}
            onOpen={onOpenNote ?? (() => {})}
          />
        ) : pageView ? (
          /*
            A `.page.md` note, drawn as the page it is written to be, in the
            sealed page runtime (`pageView/`). Its edits go through `wholeEdit`,
            the Properties panel's path, so a word typed on the page merges into
            a collaborator's typing and saves exactly as if it were typed in the
            editor. The ••• sheet's "Edit as text" swaps in the editor over the same file.
          */
          <PageView
            source={presence?.collaboration?.text ?? state.draft}
            editable={wholeEdit !== undefined}
            author={commenter ?? null}
            onEdit={wholeEdit}
            onOpenNote={onOpenLink === undefined ? undefined : (target) => onOpenLink(target, "foreground")}
            onLoadImage={onLoadImage}
            scrolls={!compact}
            // A phone's page runs up under the floating ‹ and •••; the page keeps its words clear of them (`noteEditor/scroller.tsx`).
            topInset={compact ? padding.content.top : 0}
          />
        ) : drawing ? (
          /*
            A drawing gets a drawing editor, never a text editor.

            `LiveEditor` would happily open a `.excalidraw.md` file — it is
            Markdown — and hand somebody a buffer of LZ-String base64 with a
            caret in it. One stray keystroke in that buffer and a save writes
            a payload no reader can decompress: the diagram is gone, and the
            file still looks like a file. So this branch comes before the
            editor rather than beside it, and there is no way past it.

            What `DrawingEditor` is depends on the platform, and each half
            says why in its own header: on web it is Excalidraw itself, loaded
            on demand; on native it is the read-only view, because the editor
            is React DOM and the `WebView` route that would carry it is not
            built yet. Both write through `serializeDrawing`, which splices
            rather than regenerates — the same rule `toolWriteNote` enforces
            against an agent, reached from the other side of the product.
          */
          <DrawingEditor
            path={state.path!}
            source={state.draft}
            canEdit={canEdit}
            /*
              A save goes through the same draft the rest of this screen
              writes, so a drawing is saved by the console's ordinary autosave
              and conflict handling rather than by a path of its own.

              `onChange` unwrapped, not `frontmatter + next` as the compact
              branch below does for `LiveEditor`: that split exists because
              the editor there is handed only the body, and this one is handed
              `state.draft` — the whole file — and returns the whole file.
              Adding the frontmatter back would write it twice.
            */
            onChange={onChange}
            /*
              The room this canvas is shared with, when there is one. Absent
              on the demo console and on a drawing nobody else has open, and
              the editor is then exactly what it was before collaboration
              existed — including an undo that behaves the ordinary way.
            */
            collaboration={drawingCollaboration}
            fill={!compact}
          />
        ) : sheet ? (
          /*
            A sheet gets the grid, never the text editor: CSV is not Markdown, and
            a stray keystroke in a cell is a cell, not a heading.

            Its text goes through `wholeEdit` — the same path a page's edits take —
            so a save, the merge with a collaborator's typing and the autosave are
            the ordinary ones, and a read-only viewer gets the grid without a way
            to change it (`readOnly` is `wholeEdit === undefined`).
          */
          /*
            On a phone the page draws its own title and the grid gets the
            screen's 16pt gutter and room under it for the floating buttons.
          */
          /*
            A pointer layout's pane does not scroll around a sheet: the grid runs to the
            pane's bottom and scrolls its rows inside (Dev2, 2026-11-26, a 199-row sheet
            stopped at 14 rows with half the pane empty under it).
          */
          <View style={[{ width: "100%", alignSelf: "stretch" }, compact ? { paddingHorizontal: 16, paddingBottom: 96 } : { flex: 1, minHeight: 0 }]}>
          <SourceSheetView
            key={sheetRow ?? ""} {...(sheetRow ? { sheetRow } : {})}
            fill={!compact}
            source={folderLists}
            {...(onOpenNote === undefined ? {} : { onOpenFolder: onOpenNote })}
            path={state.path!}
            compact={compact}
            text={presence?.collaboration?.text ?? state.draft}
            readOnly={wholeEdit === undefined}
            // The workspace's members, so Owner offers everybody, not only who has the note open now.
            people={people ?? presence?.members.map((member) => member.name)}
            visibility={visibility}
            say={say}
            onChangeText={(next) => {
              wholeEdit?.(() => ({ text: next }));
            }}
            // A cell's comments and Tex, as a note's words have them: the same signer, owner rule and Tex.
            commenter={commenter ?? null}
            commentModerator={commentModerator === true}
            tex={texInNote?.host ?? null}
          />
          </View>
        ) : passphraseLocked ? (
          <LockedNoteView
            path={state.path!}
            stored={state.draft}
            etag={state.etag}
            canEdit={canEdit}
            controller={encryption!.controller}
            onWritten={encryption!.onWritten}
          />
        ) : (
        <>
        {starterWords === null ? null : (
          <StarterLinePlacement
            host={chipHost}
            gutter={gutter}
            words={starterWords}
            onTrash={canEdit && trashed === undefined ? onTrash : undefined}
            followed={chipsOn}
          />
        )}
        {chipsOn ? (
          <ChipsPlacement
            // The starter line and the chips share a host, which keeps them in the order they arrived: a line that arrives late brings the chips after it.
            key={`${starterWords === null ? "" : "starter:"}${state.path}`}
            host={chipHost}
            gutter={gutter}
            compact={compact}
            text={presence?.collaboration?.text ?? state.draft}
            path={state.path!}
            now={openedAt}
            edit={wholeEdit}
            source={folderLists}
            offers={chipsFit(state.path!)}
            keepsRoom={!(compact && state.madeHere === true)}
            rows={rows}
            addAsked={adding ? addAsked : 0}
            onSet={
              wholeEdit === undefined
                ? undefined
                : (key, value, adding) => wholeEdit((current) => changeProperty(current, key, value, adding))
            }
            lastChange={lastChange}
          />
        ) : null}
        <LiveEditor
          /*
            The body alone on a phone, and the whole file everywhere else.

            **The file is not changed by this.** `frontmatter` is the exact
            prefix `splitNote` removed, so re-attaching it on every edit
            reassembles the original bytes — `frontmatter + body === draft`
            holds for every input by construction, which is the property
            `frontmatter.ts` is built around and `frontmatter.test.ts` asserts
            over a table. A save writes `state.draft` untouched, exactly as it
            always did.

            It also does not fight either editor — and on native there is now
            an editor to not fight. Both write an incoming `value` into
            themselves only when it differs from what they already hold, and
            after a keystroke it does not — the parent re-splits the very
            draft the editor just produced. No dispatch, so no caret jump.

            **A phone gets the body; a pointer layout gets the file.** That
            asymmetry is deliberate and it is about *editing*, not about
            room. `Properties` above changes a value one line at a time, but
            only the lines it can draw faithfully — a nested map or a list is
            still the editor's — so handing the editor the body at a pointer
            density would take those away on the one surface that had them.
            
            What the pointer layout does instead is hide the block until the
            caret is in it (`livePreview.ts`, `frontmatterHidden`), which is
            the same live-preview rule every other mark follows: out of the
            way while you read, there the moment you go to it.
          */
          value={bodyOnly ? body : state.draft}
          savedText={bodyOnly ? splitForEditing(state.baseline).body : state.baseline}
          editable={editable}
          typingSoon={typingSoon}
          presence={presence}
          scrollMemory={compact ? null : noteScroll}
          /*
            The accessory bar's keys go out through *this* `onChange`, which
            is the whole reason they are the editor's own commands rather than
            string surgery in the bar itself: pressing B on a phone has to
            re-attach the frontmatter exactly as typing a character does.
            `noteAccessory.test.ts` presses B and asserts the YAML block is
            still in front of what arrives.
          */
          onChange={(next) => {
            const text = bodyOnly ? frontmatter + next : next;
            localTitleEdit(text);
            collaborativeChange(text);
          }}
          onVersionedChange={
            collaborativeVersionedChange === undefined
              ? undefined
              : (next, base) => {
                  const text = bodyOnly ? frontmatter + next : next;
                  localTitleEdit(text);
                  collaborativeVersionedChange(text, base);
                }
          }
          documentRevision={presence?.collaboration?.revision}
          onSave={onSave}
          controls={(api) => {
            controls.current = api;
            api?.titleHint(titleHint);
            api?.itemHint(itemHint);
          }}
          onLineState={setLineState}
          /*
            A press takes the caret; a swipe hands it straight back.

            See `moving`/`settledAt` above: on native the editable surface
            *is* the document, so scrolling the note focuses it and the app
            answered a reader's swipe by opening an editor. `blur()` is
            `EditorControls`' own, so the caret is released the way every
            other command reaches the editor — over the bridge, rather than
            by this file reaching for a native input it no longer has.
          */
          onFocus={() => {
            if (moving.current || Date.now() - settledAt.current < SCROLL_GRACE_MS) {
              controls.current?.blur();
              return;
            }
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
            if (Platform.OS !== "web") onTitleCaret?.(false);
          }}
          onTitleCaret={onTitleCaret}
          titleNote={titleNote}
          propertyHost={chipsOn || starterWords !== null ? chipHost : null}
          starterAskHost={askStarter ? askHost : null}
          /*
            Native's wide layout: the editor fills its region and scrolls itself,
            so the button goes over the room it keeps under the first paragraph
            (A-P25). At compact `StarterAskPlacement` draws it after the
            content-sized editor, and the web portals it into `askHost`.
          */
          starterAsk={
            askStarter && !compact && Platform.OS !== "web" ? (
              <StarterAsk
                text={presence?.collaboration?.text ?? state.draft}
                path={state.path ?? null}
                gutter={0}
                compact={false}
              />
            ) : undefined
          }
          /*
            The caret went under the keyboard and the editor cannot reach it.
            Compact only, because the editor scrolls itself everywhere else —
            passing it there would be a page scroller moving underneath an
            editor that had already handled the same problem.
          */
          onScrollBy={
            compact
              ? (delta) =>
                  scroller.current?.scrollTo({ y: offset.current + delta, animated: true })
              : undefined
          }
          accessibilityLabel={state.path === null ? "Note" : `${displayName(state.path.slice(state.path.lastIndexOf("/") + 1))}, note`}
          notePath={state.path}
          earlierPaths={state.earlierPaths}
          notePaths={notePaths}
          notePathsWhole={notePathsWhole}
          /*
            A click and a tap go to the note; a ⌘-click opens it behind. The
            asymmetry is the gesture's, not the destination's — see
            `noteLinks.ts`. Absent when the caller gave us nowhere to go,
            which is what stops the editor underlining text it cannot act on.
          */
          onOpenNote={onOpenLink === undefined ? undefined : onOpenLink}
          onOpenTag={onOpenTag}
          onMissingNote={onMissingNote}
          onLinkHold={holdLink}
          onSuggest={onSuggest}
          onPickSuggestion={onPickSuggestion}
          /*
            The voice row on the note's right-click menu. Absent where there
            is nothing behind it — no voice host is no microphone — and
            `editorMenuItems` then draws no row rather than one that does
            nothing.

            The caret the menu was opened at is deliberately dropped: the
            dictation this starts inserts at the live caret, which the menu
            has already moved to the click (see `LiveEditor.web.tsx`), so
            carrying the number would be a second answer to a question that
            is already settled.
          */
          onDictate={voice === null ? undefined : () => setDictateAsked(Date.now())}
          onPreviewLinks={onPreviewLinks}
          onSubmitForm={onSubmitForm}
          onReadFormResponses={onReadFormResponses}
          onVoteForm={onVoteForm}
          onUpdateFormResponse={onUpdateFormResponse}
          onRetractFormResponse={onRetractFormResponse}
          onLoadImage={onLoadImage}
          onStoreImage={onStoreImage}
          onImageProblem={onImageProblem}
          folderLists={folderLists}
          commenter={commenter}
          commentModerator={commentModerator}
          meetingLength={recordingHere ? "So far" : bodyOnly ? lengthInFrontMatter(frontmatter) : null}
          onSignInToComment={onSignInToComment}
          texInNote={texInNote?.host ?? null}
        />
        {/* The Ask Tex starter's one button, which opens Tex in the side panel (`StarterAsk.tsx`). */}
        {askStarter ? (
          <StarterAskPlacement
            host={askHost}
            text={presence?.collaboration?.text ?? state.draft}
            path={state.path ?? null}
            gutter={gutter}
            compact={compact}
          />
        ) : null}
        </>
        )}
      </View>
  );
}

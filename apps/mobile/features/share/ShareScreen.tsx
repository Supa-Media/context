/**
 * `/s/<token>` — the page a shared link actually opens.
 *
 * Deliberately **not** under the `(app)` group, for exactly the reason
 * `/invite/<token>` is not: that group's gate bounces a signed-out visitor to a
 * bare `/login`, and this token exists in one message and nowhere else. There
 * is no rail entry that could reproduce it, so losing it loses the share. This
 * screen owns its gate so it can send people to `/login?next=/s/<token>` and
 * bring them back to the note.
 *
 * ## What the reader is allowed to learn
 *
 * The note, and the notes it links to. Nothing else about the context exists
 * from here — no listing, no search, no path guessing — and **every refusal is
 * the same screen**. Revoked, expired, addressed to somebody else, note made
 * private, target not linked: the server answers all of them with
 * nothing, and `resolveShareView` must not undo that by inferring a
 * reason. Somebody who can tell "revoked" from "made private" has learned two
 * things about a context they are not in.
 *
 * ## No live updates
 *
 * The link is opened once, by asking (`openLink.ts`): a note edited while somebody is reading it does not change under
 * them, which is the right behaviour for a document somebody was handed.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useConvexAuth } from "convex/react";
import { Text } from "../design/components/Text";
import { useThemedStyles, type Colors } from "../design/theme";
import { FlowGroup, FlowNote, FlowPage, type FlowBar } from "../flow/Flow";
import { FlowEnd, FlowWait } from "../flow/FlowEnd";
import { RowButton, SettingsRow } from "../console/settings/rows/SettingsRow";
import { noteHref } from "../console/nav";
import { PLATFORM_ORIGIN } from "../site/host";
import { NoteBody } from "./NoteBody";
import { SharedConsole } from "./SharedConsole";
import { openLink, openLinkPicture, useLinkReader, type LinkAddress, type Opened } from "./openLink";
import { sharedImageLoader } from "./sharedImages";
import { ReportPageLink, currentAddress } from "../report/ReportLink";
import { loginHref } from "../auth/redirect";
import { ShareForm, collectAddress, type CollectAddress } from "./ShareForm";
import { fenceAsForm } from "./collectForm";
import { noteTitle, parseNote } from "./markdown";
import {
  firstParam,
  shortLinkHref,
  shareTokenFromSegment,
  linkLabel,
  onwardLinks,
  resolveShareView,
  shareHref,
  shareSignInHref,
  type SharedNote,
  type ShortLinkAddress,
} from "./share";

/**
 * The same page at two addresses.
 *
 * `/s/<segment>` carries the token; `/@seyi/intake` carries a name the server
 * resolves to the same share row and **does not** hand back. So the screen is
 * parameterised by which address it was opened at rather than duplicated: one
 * view-resolution, one uniform refusal, one set of onward links. A second copy
 * of this screen reachable by a guessable address is precisely the copy that
 * would drift in the wrong direction.
 */
/**
 * Served at a customer's domain (`features/site/SiteRoot.tsx`) rather than at
 * one of ours. The page is the same page; what differs is where it keeps its
 * address — the site's own location, not the router's — and that it never
 * sends anybody to a sign-in on the customer's origin.
 */
export interface SiteContext {
  /** `?path=` inside a folder link, read from the site's own location. */
  path: string | null;
  /** The address this link is served at on the domain: `/` or `/intake`. */
  entry: string;
  navigate: (href: string) => void;
  /** Continue on context.lc, where a session can exist. */
  signIn: (path?: string) => void;
}

export function ShareScreen({
  shortLink,
  site,
}: { shortLink?: ShortLinkAddress; site?: SiteContext } = {}) {
  const styles = useThemedStyles(makeStyles);
  const params = useLocalSearchParams<{ token?: string | string[]; path?: string | string[] }>();
  // The URL segment as the reader has it — `Chapter-transition-<64 hex>`, or a
  // bare token on a link minted before slugs existed. The segment is what
  // onward navigation is built from, so the readable URL survives following a
  // link inside the share; the token is what the server is asked with.
  const segment = firstParam(params.token);
  const token = segment === null ? null : shareTokenFromSegment(segment);
  const requestedPath = site !== undefined ? site.path : firstParam(params.path);
  const auth = useConvexAuth();
  const router = useRouter();

  // Null until auth has settled, so a signed-in reader's first ask is not sent as nobody's.
  const reader = useLinkReader(auth.isLoading ? undefined : auth.isAuthenticated);
  const [opened, setOpened] = useState<Opened | Error | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const asked = useRef(0);
  const [trying, setTrying] = useState(false);
  // One of the two, never both: a short link's token never reaches this screen.
  const shortHandle = shortLink?.handle;
  const shortSlug = shortLink?.slug;
  // A page of the site may hold the link's own name while the link is served elsewhere, as at `/`.
  const shortRoute = site?.entry;
  const address = useMemo<LinkAddress | null>(
    () => (shortHandle !== undefined && shortSlug !== undefined ? { handle: shortHandle, slug: shortSlug, ...(shortRoute === undefined ? {} : { routePath: shortRoute }) } : token === null ? null : { token }),
    [shortHandle, shortRoute, shortSlug, token],
  );

  /** The URL to come back to, at whichever address this page was opened. */
  const hrefFor = useCallback(
    (path?: string) => {
      if (site !== undefined) {
        return path === undefined ? site.entry : `${site.entry}?path=${encodeURIComponent(path)}`;
      }
      if (shortLink !== undefined) return shortLinkHref(shortLink, path);
      return segment === null ? null : shareHref(segment, path);
    },
    [segment, shortLink, site],
  );

  useEffect(() => {
    // Not gated on being *authenticated*: an unlisted link's reader never is.
    if (reader === null || address === null) return;
    let cancelled = false;
    // Another try keeps the page it was pressed on, so the button keeps focus. Anything else resets,
    // so navigating between notes shows the loading state rather than the previous note's text.
    if (asked.current !== attempt) setTrying(true);
    else setOpened(undefined);
    asked.current = attempt;
    openLink({ ...address, ...(requestedPath === null ? {} : { path: requestedPath }) }, reader)
      .then((answer) => {
        if (!cancelled) setOpened(answer);
      })
      .catch((error: unknown) => {
        // Carried as it arrived: `resolveShareView` reads only whether to sign in or to try again off it.
        if (!cancelled) setOpened(error instanceof Error ? error : new Error("unavailable"));
      })
      .finally(() => {
        if (!cancelled) setTrying(false);
      });
    return () => {
      cancelled = true;
    };
    // `reader` changes with the session, so signing in or out mid-view asks again.
  }, [address, attempt, requestedPath, reader]);
  const place = opened !== undefined && !(opened instanceof Error) && opened.kind === "place" ? opened : null;
  const note = opened === undefined || opened instanceof Error ? opened : opened.kind === "content" ? opened.note : undefined;

  // `token` rather than `segment`: a segment whose tail is not a token is not a
  // share link at all, and it must reach the same screen a spent one does
  // rather than a different one — the rule this page is built around.
  const view = resolveShareView({
    token,
    auth,
    note,
    requestedPath,
    segment,
    ...(shortLink === undefined ? {} : { shortLink }),
  });

  const open = useCallback(
    (path: string) => {
      const href = hrefFor(path);
      if (href === null) return;
      if (site !== undefined) site.navigate(href);
      else router.push(href);
    },
    [hrefFor, router, site],
  );

  const backToEntry = useCallback(() => {
    const href = hrefFor();
    if (href === null) return;
    if (site !== undefined) site.navigate(href);
    else router.push(href);
  }, [hrefFor, router, site]);

  // The pictures the note on screen embeds, asked for through the same link (`sharedImages.ts`).
  const imageCache = useMemo(() => new Map<string, string>(), [address]);
  const notePath = view.kind === "ready" ? view.note.path : null;
  const entryPath = view.kind === "ready" ? view.note.entryPath : null;
  const loadImage = useMemo(() => {
    if (address === null || reader === null || notePath === null || entryPath === null) return async () => null;
    return sharedImageLoader((picture) => openLinkPicture(picture, reader), address, notePath, entryPath, imageCache);
  }, [address, entryPath, imageCache, notePath, reader]);

  /**
   * Leave the share page for the console, where the note is editable.
   *
   * `push` rather than `replace`: the reader arrived on a link somebody sent
   * them and Back has to still work. `noteHref` is the console's own builder,
   * so the two cannot disagree about what a note URL looks like.
   */
  const edit = useCallback(
    (slug: string, path: string) => {
      // The slug undecorated: `noteHref` runs it through `contextSegment`,
      // which is what puts the `@` on. Adding one here would be a second
      // helper doing the same job.
      router.push(noteHref(slug, path));
    },
    [router],
  );

  const signIn = useCallback(() => {
    if (site !== undefined) return site.signIn(requestedPath ?? undefined);
    const back =
      shortLink !== undefined
        ? loginHref(shortLinkHref(shortLink, requestedPath ?? undefined))
        : shareSignInHref(segment, requestedPath ?? undefined);
    router.push(back);
  }, [requestedPath, router, segment, shortLink, site]);

  // "Report" under the page: the server is handed the token (or the short
  // link's handle) and forwards ids only; a signed-out reader gets an email.
  const reportTarget =
    shortLink !== undefined
      ? { kind: "public_page" as const, handle: shortLink.handle, path: `/${shortLink.slug}` }
      : token !== null
        ? { kind: "public_page" as const, token }
        : null;
  const report =
    reportTarget === null ? undefined : (
      <ReportPageLink
        target={reportTarget}
        address={() => currentAddress(`${PLATFORM_ORIGIN}${hrefFor() ?? ""}`)}
        style={styles.reportText}
      />
    );

  // The team's own link is the way to the note where they already read it, by their own rules there.
  if (place !== null && auth.isAuthenticated) return <Redirect href={noteHref(place.workspace, place.path)} />;
  if (view.kind === "wait") return <View style={styles.ground} />;
  if (view.kind === "signIn" || view.kind === "setup") {
    // Never a sign-in on a customer's origin: continue on ours instead.
    if (site !== undefined) return <SiteSignIn onContinue={() => site.signIn(requestedPath ?? undefined)} />;
    return <Redirect href={view.href} />;
  }

  /*
    A link opened on context.lc is the console (Dev2, 2026-10-09), with two
    exceptions that keep the old page. A link served at a customer's domain is
    their website, not our app. A link taking answers to a form keeps the page
    whose Send button submits through the link (`ShareForm`), the one write a
    share page may make.

    A reader who can already edit the note in their own workspace is sent
    there: they are a member, and the note is theirs to work on, not a copy
    behind glass. `editableInContext` is the server's answer, never ours.
  */
  if (view.kind === "ready" && site === undefined && !view.note.collecting) {
    if (view.note.kind === "note" && view.note.editableInContext !== null) {
      return <Redirect href={noteHref(view.note.editableInContext, view.note.path)} />;
    }
    return (
      <SharedConsole
        note={view.note}
        signedIn={auth.isAuthenticated}
        onOpen={open}
        onSignIn={signIn}
        loadImage={loadImage}
        report={report}
      />
    );
  }

  const onSite = site !== undefined;
  if (view.kind === "loading") return <FlowWait bare={onSite} words="Opening the note…" testID="share-page" />;
  if (view.kind === "unreached") return <Unreached bare={onSite} trying={trying} onRetry={() => { if (!trying) setAttempt((count) => count + 1); }} />;
  if (view.kind !== "ready") return <Unavailable bare={onSite} />;

  const foot = (
    <>
      {onSite ? <PublishedWith /> : null}
      {report !== undefined ? <View style={styles.report}>{report}</View> : null}
    </>
  );
  // On a customer's own domain the page is their website, so no bar of ours.
  const back = view.awayFromEntry ? { label: linkLabel(view.note.entryPath), onPress: backToEntry } : undefined;
  const bar = back !== undefined ? { back } : onSite ? null : {};
  return view.note.kind === "folder" ? (
    <Folder note={view.note} bar={bar} onOpen={open} foot={foot} />
  ) : (
    <Note note={view.note} bar={bar} onOpen={open} onEdit={edit} address={collectAddress(token, shortLink)} foot={foot} />
  );
}

/** A members-only link reached at a customer's domain. */
function SiteSignIn({ onContinue }: { onContinue: () => void }) {
  return (
    <FlowEnd bare icon="lock" title="Members only" testID="share-site-sign-in" action={{ label: "Continue on Context", onPress: onContinue }}>
      This page is shared with the members of a Context workspace. Sign in on Context to read it.
    </FlowEnd>
  );
}

/**
 * One quiet line under a page served at a customer's domain, so a reader can
 * tell who is serving it. No logo, and not a setting.
 */
function PublishedWith() {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => void Linking.openURL(PLATFORM_ORIGIN)}
      style={styles.publishedWith}
      testID="share-published-with"
    >
      <Text variant="foot">Published with Context</Text>
    </Pressable>
  );
}

/**
 * One screen for every refusal.
 *
 * The copy says what the reader can do — ask the person who sent it — and
 * nothing about which of the six reasons applies, because the server
 * deliberately does not know either by the time it answers.
 */
export function Unavailable({ bare = false }: { bare?: boolean }) {
  return (
    <FlowEnd bare={bare} icon="link" title="This note is not available" testID="share-page">
      The link may have been taken back, or shared with a different account. Ask whoever sent it to share it again.
    </FlowEnd>
  );
}

/** Nobody could say what the link opens, so the page doesn't say it is gone. */
export function Unreached({ bare, trying = false, onRetry }: { bare: boolean; trying?: boolean; onRetry: () => void }) {
  return (
    <FlowEnd bare={bare} icon="link" title="This note didn't open" testID="share-unreached" action={{ label: "Try again", onPress: onRetry }}>
      {trying ? "Trying again…" : "The link may still work."}
    </FlowEnd>
  );
}

/**
 * A shared folder: what is directly inside it, and a way in.
 *
 * ## Why this is a list and not a rendered document
 *
 * A folder has no body. The page a reader wants is the one Drive and other file apps
 * give them — the names, each openable, subfolders enterable — and every entry
 * here has already been through the privacy engine at `team` scope on the
 * server, so what is drawn is exactly what may be read. There is no filtering
 * in this component and there must not be: a second place deciding what a
 * reader sees is a second place for it to be wrong.
 *
 * ## An empty folder says so
 *
 * A subfolder whose every note is private lists nothing, and so does one that
 * genuinely holds nothing. The server serves both as an empty listing on
 * purpose — refusing on emptiness would tell a reader that a folder they can
 * see the name of has something inside they may not read — so this says "nothing
 * here", which is true of both and claims neither.
 *
 * No edit affordance, deliberately. `editableInContext` names a note the reader
 * may edit in their own console; a folder is not a document and there is
 * nothing to open in an editor.
 */
export function Folder({ note, bar, onOpen, foot }: { note: SharedNote; bar: FlowBar | null; onOpen: (path: string) => void; foot: ReactNode }) {
  const folders = note.entries.filter((entry) => entry.kind === "folder");
  const files = note.entries.filter((entry) => entry.kind === "file");

  return (
    <FlowPage title={linkLabel(note.path)} bar={bar} testID="share-page">
      <FlowGroup>
        <SettingsRow icon={note.openToAnyone ? "link" : "people"} title={sharedHow(note)} value="To read. Nothing can be changed here" />
      </FlowGroup>
      {note.entries.length === 0 ? (
        <FlowNote testID="share-folder-empty">Nothing here.</FlowNote>
      ) : (
        <FlowGroup testID="share-folder-entries">
          {/* Folders first, then notes — the order a file browser uses. */}
          {[...folders, ...files].map((entry) => (
            <SettingsRow
              key={entry.path}
              icon={entry.kind === "folder" ? "folder" : "note"}
              title={entry.kind === "folder" ? entry.name : linkLabel(entry.path)}
              opens={{ label: entry.name, onPress: () => onOpen(entry.path), testID: `share-folder-entry-${entry.path}` }}
            />
          ))}
        </FlowGroup>
      )}
      {foot}
    </FlowPage>
  );
}

/**
 * Which kind of link this is, because the two are read differently: somebody
 * sent an unlisted link is holding something forwardable.
 */
function sharedHow(note: SharedNote): string {
  return note.openToAnyone ? "Shared by link" : "Shared with you";
}

export function Note({
  note,
  bar,
  onOpen,
  onEdit,
  address,
  foot,
}: {
  note: SharedNote;
  bar: FlowBar | null;
  onOpen: (path: string) => void;
  onEdit: (slug: string, path: string) => void;
  /** How this page's link is addressed on the wire, for a form on it. */
  address: CollectAddress | null;
  foot: ReactNode;
}) {
  /*
    `?? ""` and not a cast. `text` is null only for a folder, and a folder is
    rendered by `Folder` above — but a component that threw on the impossible
    case would take the whole page down over a server that grew a third kind,
    and an empty document is the failure a reader can act on.
  */
  const parsed = useMemo(() => parseNote(note.text ?? ""), [note.text]);
  // The note's own H1 if it has one, and the filename otherwise — a reader
  // wants the document's name, not a path.
  const title = noteTitle(parsed.blocks) ?? linkLabel(note.path);
  // …and if the title came *from* the note's first heading, that heading is
  // dropped from the body. Otherwise the page says the same words twice, one
  // above the other, which is what a screenshot showed.
  const body = useMemo(
    () =>
      noteTitle(parsed.blocks) === null ? parsed.blocks : parsed.blocks.slice(1),
    [parsed.blocks],
  );
  const links = onwardLinks(note);

  /*
    A FORM FENCE BECOMES A FORM ONLY WHEN THE SERVER SAID THIS LINK COLLECTS.

    `note.collecting` and nothing else. A note carrying a form block is not the
    same thing as a link its owner published to collect through — a read link
    over the same note shows the block as what it is, because a Send button
    that the server is going to refuse is worse than no Send button.

    `address` is the other half: with no token and no short name there is
    nothing to submit through, which is a URL that never resolved and reached
    a different screen anyway. Guarded rather than asserted, because an
    unreachable branch that renders a crash is worse than one that renders the
    block.
  */
  const collecting = note.collecting && address !== null;
  const renderForm = useCallback(
    (block: { text: string; language?: string }) => {
      const form = fenceAsForm(block, { collecting });
      if (form === null || address === null) return null;
      return <ShareForm form={form} address={address} />;
    },
    [address, collecting],
  );

  /*
    This page is read-only by construction — it draws rendered markdown and
    there is no write action anywhere in the feature. That is right for the
    person a link was sent to and wrong for the person who *wrote* the note and
    opened their own link, so the way out is offered only to a reader whose own
    membership already lets them edit, decided by the server
    (`editableInContext`) and never here: a client that worked it out for itself
    would, when wrong, name somebody else's context to a stranger holding a link.
  */
  const editable = note.editableInContext;
  return (
    <FlowPage title={title} bar={bar} testID="share-page">
      <FlowGroup>
        <SettingsRow
          icon={note.openToAnyone ? "link" : "people"}
          title={sharedHow(note)}
          value={editable === null ? "A copy to read. It can't be edited here" : "You can edit it in your workspace"}
          {...(editable === null ? { valueTestID: "share-read-only" } : {})}
          wrap
          control={
            editable === null ? undefined : <RowButton label="Edit" accessibilityLabel="Open in your workspace to edit" onPress={() => onEdit(editable, note.path)} testID="share-edit" />
          }
        />
      </FlowGroup>

      <NoteBody blocks={body} renderCode={renderForm} />

      {parsed.truncated ? <FlowNote>This note is longer than what is shown here.</FlowNote> : null}

      {links.length > 0 ? (
        <FlowGroup title="Also shared with you">
          {links.map((path) => (
            <SettingsRow key={path} icon="note" title={linkLabel(path)} opens={{ label: linkLabel(path), onPress: () => onOpen(path) }} />
          ))}
        </FlowGroup>
      ) : null}
      {foot}
    </FlowPage>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  ground: { flex: 1, backgroundColor: colors.noteSheet },
  publishedWith: { alignSelf: "center", paddingVertical: 18 },
  report: { alignSelf: "center", paddingVertical: 12 },
  reportText: { color: colors.muted },
});

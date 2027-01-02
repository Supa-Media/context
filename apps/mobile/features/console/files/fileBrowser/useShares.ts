/**
 * Share links and team links: minting, copying, renaming and revoking them.
 *
 * Part of `useFileBrowser`, moved out of that file verbatim. The facade calls
 * each part in the order the code used to run, so every hook is still called
 * in the same order with the same dependency lists; what a part reads from an
 * earlier one arrives in `deps`, and is the same value the code closed over
 * before.
 */
/* eslint-disable react-hooks/exhaustive-deps -- Every dependency list in this
   file was moved unchanged from `useFileBrowser.ts`, where the rule accepted
   it. What it reports here is refs, state setters and `dispatch` that now
   arrive through `deps` instead of from a `useRef`, `useState` or `useReducer`
   in the same function, so the rule can no longer see they are stable. */
import { useCallback, useEffect, useMemo, useRef } from "react";
import { toFileError } from "../browser";
import { shareUrlFor } from "../shares";
import { copyDeferred } from "../../../design/clipboard";
import { consoleOrigin } from "../shareOrigin";
import { noteHref } from "../../nav";
import { cleanPathIndexOf, useCleanUrls } from "../../../urls/cleanUrls";
import { nextLinkPaths } from "../linkPaths";
import { during } from "../../../observability/timing/stalls";
import { createPublications } from "../publications";
import { canShare } from "../../capabilities";
import type { FileBrowserOptions } from "./types";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { OfflineQueueValues } from "./useOfflineQueue";
import { useWorkspaceLinks } from "../../shares/useWorkspaceLinks";

type SharesDeps =
  & { options: FileBrowserOptions }
  & Pick<FileActionsValues, "slug" | "workspaceId">
  & Pick<BrowserStateValues, "indexedPaths" | "setNotice">
  & Pick<OfflineQueueValues, "deviceNames" | "listings">;

export function useShares(deps: SharesDeps) {
  const { options, deviceNames, indexedPaths, listings, setNotice, slug, workspaceId } = deps;
  const cleanUrls = useCleanUrls();

  /* ------------------------------- sharing ------------------------------- */

  const mayShare = canShare({
    canEdit: options.canEdit,
    isOwner: options.isOwner === true,
  });

  /**
   * Links and shares by path are the cloud's, so none is read, made or copied for notes on a Mac: they are shared
   * through `macSharing`, by id.
   */
  const mayLink = mayShare && options.device === undefined;

  /** An owner's own list, asked for by nobody else; `undefined` while it is not known, which is never "none". */
  const links = useWorkspaceLinks(mayLink ? workspaceId : null);
  const shares = links.links;
  /*
    The live rows, where a sequence that is already running can reach them.

    `setScope` runs several steps and the subscription can tick between two of
    them, so a closed-over `shares` is the set as it was when the press was
    made — which is exactly the staleness the queue beside it exists to remove.
    Same pattern, and the same reason, as `listingsRef`.
  */
  const sharesRef = useRef(shares);
  sharesRef.current = shares;

  /**
   * Run a change to a link and put whatever it says in the notice line.
   *
   * The refusals here are ones the person can act on — a malformed `@name`, a
   * path that is not a note, too many shares outstanding — so the server's own
   * message is shown rather than replaced with a generic one. `toFileError` is
   * the same reader every other operation in this file uses.
   */
  const runShare = useCallback(
    async (work: () => Promise<unknown>, done: string | null): Promise<boolean> => {
      // Answers whether the work landed, because `setScope` runs steps in
      // sequence and must not carry on past a refusal — see `stepsTo`. A
      // caller that only wants the notice can ignore it, which every existing
      // one does.
      if (!mayLink || workspaceId === null) return false;
      try {
        await work();
        if (done !== null) setNotice(done, "done");
        return true;
      } catch (error) {
        setNotice(toFileError(error).message);
        return false;
      }
    },
    [mayLink, workspaceId],
  );

  /**
   * Somebody is given a note by going on its own list of people (`useShareGrants`), never by a link made for them. The
   * dialog asks this only while it has no list to write to.
   */
  const share = useCallback(
    (_path: string, _recipient: string) => setNotice("Nobody was added: the note's list of people couldn't be read. Try again."),
    [setNotice],
  );

  /**
   * The notes that currently have a link anybody can open.
   *
   * Derived from the same list the dialog reads, so the
   * lock and the share list cannot disagree about what is published — a second
   * source for that would be a second place to be wrong, and the direction it
   * would fail is a control saying less is out there than is.
   *
   * `undefined` while the subscription is in flight is deliberately *not*
   * distinguished from "none": an owner whose shares have not loaded sees the
   * padlock they had before, and it corrects itself a tick later. The
   * alternative — a third icon state for "we do not know yet" — is a flicker on
   * every cold load of a control people press without looking.
   */
  const openLinkPaths = useMemo(() => {
    const paths = new Set<string>();
    for (const share of shares ?? []) {
      if (share.audience === "anyone") paths.add(share.entryPath);
    }
    return paths;
  }, [shares]);

  /** Public links asked for and not in `shares` yet, so Copy link can wait for them (`publications.ts`). */
  const publications = useRef(createPublications()).current;
  useEffect(() => publications.seen(openLinkPaths), [openLinkPaths, publications]);

  /**
   * Every note path this browser can offer the editor for link resolution:
   * `knownNotePaths(listings)` — the folders somebody has actually expanded,
   * which is always current — unioned with the search index's docmap, which
   * is complete but can be behind or entirely absent. See "L1" in
   * `docs/decisions/app-and-console.md`.
   *
   * A union rather than "prefer the index": a note created a moment ago and
   * visible in an expanded folder is real *now*, and the index has not
   * necessarily caught up with it yet — the same "the listing you can see
   * beats a derivative that has not" rule the rest of this file follows.
   */
  const keptPaths = useRef<ReturnType<typeof nextLinkPaths> | null>(null);
  const named = useMemo(() => (deviceNames.paths.length === 0 ? indexedPaths : [...deviceNames.paths, ...(indexedPaths ?? [])]), [deviceNames, indexedPaths]);
  const linkPaths = useMemo(() => {
    keptPaths.current = during("links", () => nextLinkPaths(keptPaths.current, listings, named));
    return keptPaths.current.paths;
  }, [listings, named]);

  const copyShareLink = useCallback(
    async (
      target:
        | { kind: "team"; path: string }
        | { kind: "link"; path: string }
        | { kind: "share"; url: string },
    ): Promise<{ ok: boolean; message: string | null }> => {
      /**
       * Started inside the press, finished whenever the round trip is.
       *
       * `copyDeferred` calls this *once*, and calls it after it has already
       * asked the browser for the clipboard — which is the whole point, and
       * why minting cannot be hoisted out to an `await` above. See the
       * clipboard module for what iOS does to the alternative.
       */
      let refused: string | null = null;
      const refuse = (words: string): null => {
        refused = words;
        setNotice(words);
        return null;
      };
      const produce = async (): Promise<string | null> => {
        if (target.kind === "share") return target.url;
        if (!mayLink || workspaceId === null || slug === null) return null;

        /*
          "Create link" may still be running, or its link may not be in the list the caller chose from. Wait for it,
          so the link copied is the public one the owner just asked for and never the members-only one.
        */
        const asked = await publications.settled(target.path);
        if (asked === "failed") {
          return refuse("The public link wasn't created, so nothing was copied. Choose “Anyone with the link” again.");
        }
        const kind = asked === "public" ? "link" : target.kind;

        /**
         * The unlisted link, minted inside the copy like every other one.
         *
         * Making one over a note that has one answers with **that link**, so pressing this twice is one link rather than two — and
         * pressing it on a note that already has one copies the link that is
         * already out there rather than replacing it, which is the difference
         * between Copy link and Revoke.
         *
         * A note the team cannot read is refused here, in the server's own
         * words, rather than silently producing a URL that resolves to "not
         * available" for everybody who opens it.
         */
        if (kind === "link") {
          try {
            // Its words come from the link itself: the slug in this URL and the name on the card have to be one string.
            return shareUrlFor(await links.make({ path: target.path, audience: "anyone" }), consoleOrigin());
          } catch (error) {
            return refuse(toFileError(error).message);
          }
        }

        try {
          await links.make({ path: target.path, audience: "members" });
        } catch (error) {
          return refuse(toFileError(error).message);
        }
        /**
         * The **readable** URL, not `/s/<token>`.
         *
         * A link pasted into a document or a chat should say what it points at,
         * and a 64-character token says nothing. The share row still exists —
         * it is what renders the card and what makes the preview *opt-in*, so a
         * note nobody linked unfurls as plain product branding — but the URL
         * people see and send is the one with the note's name in it.
         *
         * Access is unchanged either way: the console decides by membership.
         * The token is a locator for the card, never a grant.
         */
        return `${consoleOrigin()}${noteHref(slug, target.path, undefined, {
          cleanUrls,
          // Built at copy time from the same tree the console resolves against,
          // so the copied clean path opens this note and no other.
          index: cleanUrls ? cleanPathIndexOf(listings, linkPaths) : null,
        })}`;
      };

      const { ok, text } = await copyDeferred(produce);
      /*
        A link that could not be made answers with why, in the server's own
        words: the notice line is behind the share dialog, where nobody can
        read it. Saying "couldn't copy" instead would replace a real refusal
        with a symptom of it.
      */
      if (text === null) return { ok: false, message: refused };

      /*
        A copy that worked says nothing (Sayo, 2026-12-15): the line stayed
        above the note until it was dismissed. Not "copy failed" either: the
        clipboard is the only part that did not work, and the person still
        wants the link, so it is printed where the press happened.
      */
      const message = ok ? null : `Couldn't reach the clipboard. The link is ${text}`;
      return { ok, message };
    },
    [cleanUrls, linkPaths, links.make, listings, mayLink, publications, slug, workspaceId],
  );

  /**
   * Claim or release the name in `context.lc/@seyi/intake`.
   *
   * Answers whether it landed, unlike `revokeShare` beside it, because the
   * dialog's field has to decide whether to clear itself — and the notice this
   * sets is behind the modal, so a refusal it could not see would leave
   * somebody pressing Claim on a button that appears to do nothing.
   *
   * The name is lowercased here and nowhere else in the client.
   */
  const setShareSlug = useCallback(
    (shareId: string, slug: string | null): Promise<boolean> =>
      runShare(
        () => links.name(shareId, slug === null ? null : slug.trim().toLowerCase()),
        slug === null
          ? "Short link released. That name is free again."
          : "Short link claimed. Anyone who types it gets what this link gives.",
      ),
    [links.name, runShare],
  );

  /**
   * Turn a link's answer-taking on or off.
   *
   * A change to the link, never a new one. The object refuses a members link and a
   * folder link with its own sentence, which is what this reports — nothing
   * here decides who may collect.
   *
   * Answers whether it landed, like `setShareSlug` beside it and for the same
   * reason: the notice is behind the modal, so a switch that flipped back has
   * to be able to flip back.
   */
  const setShareCollecting = useCallback(
    (shareId: string, collecting: boolean): Promise<boolean> =>
      runShare(
        () => links.collect(shareId, collecting),
        collecting
          ? "This link now takes answers. Anyone holding it can fill in the form without an account."
          : "This link no longer takes answers. It still opens the note.",
      ),
    [links.collect, runShare],
  );

  const revokeShare = useCallback(
    (shareId: string) => {
      void runShare(
        () => links.end(shareId),
        "Access revoked. That link no longer works.",
      );
    },
    [links.end, runShare],
  );

  return {
    mayShare, shares, sharesRef, links, runShare, share, openLinkPaths, linkPaths, copyShareLink, publications,
    notePathsIndexed: indexedPaths !== null,
    setShareSlug, setShareCollecting, revokeShare,
  };
}

export type SharesValues = ReturnType<typeof useShares>;

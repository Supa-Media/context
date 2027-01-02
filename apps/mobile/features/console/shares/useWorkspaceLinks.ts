/**
 * A workspace's share links, as its owner reads and changes them: from the workspace object that holds them
 * (`apps/mcp/src/workspaceStore/shareLinks.js`), over the socket the access screens share (`useObjectAccess`).
 *
 * There is no other copy to read. While the object cannot be reached the list is `undefined`, which is "not known",
 * never "none", and a change says it could not be made.
 */

import { useMemo } from "react";
import { ConvexError } from "convex/values";
import type { Id } from "@context/convex/_generated/dataModel";
import { SHARE_LINK_REFUSALS } from "@context/shared/src/shareLinkRefusals.cjs";
import { shortLinkSlugRejection } from "@context/shared/src/shortLinkSlug.cjs";
import { AccessRefusal } from "../../access/objectAccess";
import { useObjectAccess } from "../../access/useObjectAccess";
import type { NoteShare } from "../files/shares";

/** One link as the object tells its owner of it. */
interface HeldLink {
  shareId: string;
  token: string;
  audience: "members" | "anyone" | "named";
  recipient: string | null;
  entryPath: string;
  sharedBy: string;
  createdAt: number;
  expiresAt: number | null;
  title: string | null;
  showTitle: boolean;
  slug: string | null;
  collecting: boolean;
}

export type WorkspaceLink = NoteShare & { createdBy: string; expiresAt?: number };

export interface NewLink {
  path: string;
  audience: "members" | "anyone";
  /** Said for a public link, so one is never made over a folder by somebody who pointed at a note. */
  kind?: "note" | "folder";
  showTitle?: boolean;
}

export interface LinkChanges {
  make: (link: NewLink) => Promise<WorkspaceLink>;
  end: (shareId: string) => Promise<void>;
  /** Claim the name in `@handle/<slug>`, or give it up. */
  name: (shareId: string, slug: string | null) => Promise<void>;
  collect: (shareId: string, on: boolean) => Promise<void>;
}

export interface WorkspaceLinks extends LinkChanges {
  links: readonly WorkspaceLink[] | undefined;
  /** Still waiting for the first answer. */
  pending: boolean;
}

const LABELS = { members: "Anyone with access", anyone: "Anyone with the link" } as const;
/** The socket opens again on its own every few minutes: a press that lands in between is asked once more. */
export const ASK_AGAIN_MS = 1_200;

export function linkFrom(held: HeldLink): WorkspaceLink {
  const recipient = held.recipient ?? "One person";
  return {
    shareId: held.shareId,
    token: held.token,
    recipient: held.audience === "named" ? recipient : LABELS[held.audience],
    audience: held.audience !== "named" ? held.audience : recipient.startsWith("@") ? "name" : "email",
    entryPath: held.entryPath,
    titleInPreview: held.showTitle,
    ...(held.title === null ? {} : { previewTitle: held.title }),
    ...(held.slug === null ? {} : { slug: held.slug }),
    collecting: held.collecting,
    createdBy: held.sharedBy,
    createdAt: held.createdAt,
    ...(held.expiresAt === null ? {} : { expiresAt: held.expiresAt }),
  };
}

/** What a refusal says on screen: the one shape `toFileError` shows. */
function refusal(op: string, error: unknown): ConvexError<{ code: string; message: string }> {
  const code = error instanceof AccessRefusal ? error.code : "";
  const known = Object.hasOwn(SHARE_LINK_REFUSALS, code) ? SHARE_LINK_REFUSALS[code] : undefined;
  // "No note at that path" is about making one; a name or a switch is set on a link that has since gone.
  if (code === "not_found" && op !== "share_link_make") return new ConvexError({ code: "NOT_FOUND", message: "That link is gone." });
  return new ConvexError({ code: known === undefined ? "UNREACHED" : code.toUpperCase(), message: known ?? "Your links couldn't be reached just now. Try again." });
}

const codeOf = (error: unknown) => (error instanceof ConvexError ? (error.data as { code?: unknown }).code : undefined);

export function useWorkspaceLinks(workspaceId: string | null): WorkspaceLinks {
  const object = useObjectAccess<HeldLink[]>("workspace", workspaceId as Id<"workspaces"> | null, "share_links");
  const { rows, run } = object;
  const links = useMemo(() => rows?.map(linkFrom), [rows]);
  const changes = useMemo<LinkChanges>(() => {
    const ask = async (op: string, args: Record<string, unknown>): Promise<HeldLink> => {
      const once = async () => ((await run(op, args)) as { link: HeldLink }).link;
      try {
        return await once().catch(async (error: unknown) => {
          // Unsent, or lost with the socket before its answer: each of these ends the same done twice.
          if (!(error instanceof AccessRefusal) || error.code !== "not_served") throw error;
          await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
          return await once();
        });
      } catch (error) {
        throw refusal(op, error);
      }
    };
    return {
      make: async (link) => linkFrom(await ask("share_link_make", { link })),
      // A link that is already gone is what was asked for.
      end: async (shareId) => void (await ask("share_link_end", { shareId }).catch((error: unknown) => {
        if (codeOf(error) !== "NOT_FOUND") throw error;
      })),
      name: async (shareId, slug) => {
        const rejected = slug === null ? null : shortLinkSlugRejection(slug);
        if (rejected !== null) throw new ConvexError({ code: "BAD_NAME", message: rejected });
        await ask("share_link_name", { shareId, slug });
      },
      collect: async (shareId, on) => void (await ask("share_link_collect", { shareId, on })),
    };
  }, [run]);
  return useMemo(() => ({ links, pending: object.pending === true, ...changes }), [links, object.pending, changes]);
}

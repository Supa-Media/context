/**
 * Opening a share link: the app's own asks to the gateway, which has the workspace object that holds the link judge it
 * (`apps/mcp/src/http/shareLinks.js`). Nothing here decides what a link opens.
 *
 * Somebody signed in is asked for as themselves, with the app's own sign-in for a workspace of theirs; anybody else, and
 * somebody that sign-in could not be made for, as nobody, as a public link opens either way. An answer of nothing is the
 * one refusal there is. Who was asked for says what it means: a sign-in for a reader who has none, as the link may be
 * their team's; a workspace first for one who has none; another try where the sign-in failed; else "not available".
 */

import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { openShareLink, shareLinkPicture } from "@context/sdk/operations";
import type { GrantRefresh } from "../agent/consoleGrantCache";
import { useConsoleGrant } from "../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../console/placeholderData";
import { gatewayOriginFrom } from "../meetings/gateway";
import type { SharedNote, ShortLinkAddress } from "./share";

export type LinkAddress = { token: string } | ShortLinkAddress;
export type LinkAsk = LinkAddress & { path?: string };

/** What a link opened: something to read here, or the place in a workspace of the reader's own where it is. */
export type Opened = { kind: "content"; note: SharedNote } | { kind: "place"; workspace: string; path: string };

/** The reader's sign-in. `again` names one the gateway has just refused. */
export type SignIn = (again?: GrantRefresh) => Promise<string>;
/** Who is reading. Without a `signIn`, somebody signed in has no workspace to be signed in to. */
export interface Reader { signedIn: boolean; signIn: SignIn | null }

const TIMEOUT_MS = 20_000;
const unavailable = () => new ConvexError({ code: "SHARE_UNAVAILABLE", message: "This note is not available." });
const signInFirst = () => new ConvexError({ code: "NOT_AUTHENTICATED", message: "Not authenticated" });
const workspaceFirst = () => new ConvexError({ code: "NO_WORKSPACE", message: "Set up your workspace to open this note." });
/** Nothing could say, which is not a link that is gone. */
const unreached = () => new ConvexError({ code: "UNREACHED", message: "The note couldn't be opened just now." });

/** The gateway's transport for a link's two reads (`@context/sdk`), with the reader's sign-in where there is one. */
const through = ({ signIn }: Reader, fetchImpl: typeof fetch = globalThis.fetch) => async (path: string, body: object): Promise<{ answer: Response; asReader: boolean }> => {
  const origin = gatewayOriginFrom(MCP_ENDPOINT);
  if (origin === null) throw unreached();
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
  const send = async (token: string | null) => {
    const answer = await fetchImpl(`${origin}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token === null ? {} : { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify(body),
      signal: stop.signal,
    });
    return { answer, asReader: token !== null };
  };
  const minted = async (again?: GrantRefresh) => (signIn === null ? null : await signIn(again).catch(() => null));
  try {
    const token = await minted();
    const first = await send(token);
    return token !== null && first.answer.status === 401 ? await send(await minted({ rejected: token })) : first;
  } catch {
    throw unreached();
  } finally {
    clearTimeout(timer);
  }
};

interface View {
  opens: "content" | "place";
  kind: "note" | "folder";
  path: string;
  entryPath: string;
  text: string | null;
  entries: SharedNote["entries"];
  openToAnyone: boolean;
  collecting: boolean;
  mayEdit: boolean;
  workspace: string | null;
}

export async function openLink(link: LinkAsk, reader: Reader): Promise<Opened> {
  const { answer, asReader } = await openShareLink.call(through(reader), link);
  const view = answer.ok ? ((await answer.json().catch(() => undefined)) as { view?: View | null } | undefined)?.view : undefined;
  if (view === undefined) throw unreached();
  if (view === null) {
    if (!reader.signedIn) throw signInFirst();
    throw asReader ? unavailable() : reader.signIn === null ? workspaceFirst() : unreached();
  }
  if (view.opens === "place") {
    // Theirs to open, but not among the workspaces this sign-in reaches: there is no address to send them to.
    if (view.workspace === null) throw unavailable();
    return { kind: "place", workspace: view.workspace, path: view.path };
  }
  const { path, text, kind, entries, entryPath, openToAnyone, collecting } = view;
  return { kind: "content", note: { path, text, kind, entries, entryPath, openToAnyone, collecting, links: [], editableInContext: view.mayEdit ? view.workspace : null } };
}

export async function openLinkPicture(picture: LinkAsk & { leaf: string }, reader: Reader): Promise<{ bytes: ArrayBuffer; contentType: string }> {
  const { answer } = await shareLinkPicture.call(through(reader), picture);
  if (!answer.ok) throw unavailable();
  return { bytes: await answer.arrayBuffer(), contentType: answer.headers.get("Content-Type") ?? "application/octet-stream" };
}

const NO_QUERIES: RequestForQueries = {};
const MINE: RequestForQueries = { mine: { query: api.functions.workspaces.listMyWorkspaces, args: {} } };

/** Who is reading, for `openLink`, or null until that is known. Any workspace of theirs signs them in: what it says to a link is who they are. */
export function useLinkReader(signedIn: boolean | undefined): Reader | null {
  const mint = useConsoleGrant();
  const held = useRef(mint);
  useEffect(() => void (held.current = mint), [mint]);
  const mine: unknown = useQueries(signedIn === true ? MINE : NO_QUERIES).mine;
  const rows = Array.isArray(mine) ? (mine as { workspaceId: string; kind: string; role: string }[]) : [];
  const workspaceId = (rows.find((row) => row.kind === "personal" && row.role === "owner") ?? rows[0])?.workspaceId ?? null;
  // A list that could not be read is no sign of having none.
  const unread = signedIn === true && mine !== undefined && !Array.isArray(mine);
  const signIn = useCallback<SignIn>(
    async (again) => {
      if (workspaceId === null) throw unreached();
      return (await held.current({ workspaceId: workspaceId as Id<"workspaces"> }, again ?? false)).accessToken;
    },
    [workspaceId],
  );
  const settled = signedIn !== undefined && !(signedIn && mine === undefined);
  return useMemo(
    () => (settled ? { signedIn: signedIn === true, signIn: signedIn === true && (workspaceId !== null || unread) ? signIn : null } : null),
    [settled, signIn, signedIn, unread, workspaceId],
  );
}

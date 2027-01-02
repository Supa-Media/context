import type { MailData } from "./places";

/** Mail only checks that a room is present and gives it back to the editor intact. */
export type Presence = object;
export interface AudienceContext {
  slug: string | null;
  kind: "personal" | "shared" | null;
  viewerIsOwner: boolean;
}
export function audienceContextOf(slug: string | undefined, kind: null, owner: boolean): AudienceContext;
export function audienceSource(exception: boolean, kind: "file"): string;
export function contextHandle(slug: string | null): string;

export interface Position {
  id: string;
  title?: string;
  parent?: string | null;
  actor: string | null;
  kind: string;
  areas: string[];
}
export function positionsFrom(body: unknown): { positions: readonly Position[] } | null;
export function usePeopleNames(): ReadonlyMap<string, string>;

/** A vote names both the revision shown and the key that identifies a retry. */
export type Request =
  | { action: "chart" }
  | { action: "owed" }
  | { action: "claim"; id: string }
  | { action: "read"; id: string }
  | { action: "vote"; id: string; position: string; revision: number; outcome: "approve" | "changes" | "decline"; key: string };
export function requestAuthority(options: {
  url: string;
  workspaceId: string;
  request: Request;
  token(refresh: false | { rejected: string }): Promise<string>;
}): Promise<unknown>;

/** The original workspace list returns to the console to find the person's own chat. */
interface Destination {
  target(data: Pick<MailData, "contexts" | "endpoint">): { workspaceId: string; endpoint: string } | null;
}
export const texChatTarget: Destination["target"];

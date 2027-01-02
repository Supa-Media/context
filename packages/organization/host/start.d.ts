/** The workspace, route and reads used to open Organization. */
import type { ComponentType } from "react";

export interface ConsoleContext {
  id: string;
  slug: string;
  kind: string;
  role: string;
}
export interface ConsoleRouter {
  push(href: string): void;
  replace(href: string): void;
}
export type MailParams = Readonly<Record<string, string | string[] | undefined>>;
interface FocusedRoute {
  name?: string;
  params?: object;
}
export function useFocusedRoute(): () => FocusedRoute | undefined;
export function useOptionalGlobalSearchParams<Params extends MailParams>(): Params;
export function paramsUnder(root: "org", merged: MailParams, focused?: FocusedRoute): MailParams;
export function slugFromSegment(segment: string): string;
export function normalizeWorkspaceSlug(raw: string): string | null;
export function safeNotePath(path: string): string | null;
export function useCleanUrls(): boolean;
export function browseHref(slug: string, options: { cleanUrls: boolean }): string;
export function noteHref(slug: string, path: string, anchor: undefined, options: { cleanUrls: boolean }): string;

/** Each slot declares its own view here, using the props of the screen it opens. */
export interface WorkspaceViews {}
export const loadWorkspaceViews: (() => Promise<WorkspaceViews>) | null;
export function lazyView<Props extends object>(load: () => Promise<ComponentType<Props>>): ComponentType<Props>;

type Refresh = false | { rejected: string };
type Token = (refresh: Refresh) => Promise<string>;
export const MCP_ENDPOINT: string;
export function useConsoleGrant(): (workspace: { workspaceId: string }, refresh: Refresh) => Promise<{ accessToken: string }>;
export function askMailGatewayFor(options: {
  url: string;
  token: Token;
  body: Record<string, string | null>;
  timeoutMs: number;
}): Promise<{ status: number; body: unknown } | null>;
export function postDataSync(options: {
  url: string;
  token: Token;
  payload: Record<string, unknown>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<{ status: number; body: Record<string, unknown> | null } | null>;
export function errorWords(issue: unknown, fallback: string): string;

interface NoteAddress {
  workspaceId: string;
  path: string;
}
export function useReadNote(options: { peek: true }): (address: NoteAddress) => Promise<{
  path: string;
  encrypted: boolean;
  text: string;
  etag: string;
}>;
export function useWriteNote(): (change: NoteAddress & { text: string; expectedEtag?: string }) => Promise<unknown>;
export function splitNote(text: string): { frontmatter: string };
export function properties(frontmatter: string): readonly { key: string; value: string }[];

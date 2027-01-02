/** What Mail needs before it opens, including the handles it keeps across visits. */
import type { ComponentType, ReactNode } from "react";
import type { IconName } from "@context/sdk/screens";
import type { CacheScope } from "./offline";
import type { Position } from "./people";
export type { CleanPathIndex } from "@context/shared/src/cleanUrls.cjs";

/** MailPageEntry supplies Mail's own types. The host keeps drafts intact, including uploads in flight. */
export interface MailTypes {}
type MailType<Key extends string> = MailTypes extends Record<Key, infer Value> ? Value : unknown;
type MailViews = { MailPage: MailType<"MailPage">; LiveAgentMail: MailType<"LiveAgentMail"> };
export const loadWorkspaceViews: (() => Promise<MailViews>) | null;
export function workspaceViewsNow(): MailViews | null;
export function lazyView<P extends object>(
  load: () => Promise<ComponentType<P>>,
  placeholder?: ComponentType<P>,
  now?: () => ComponentType<P> | null,
): ComponentType<P>;

type Drafts = Readonly<Record<string, MailType<"draft">>>;
export interface PageReturn {
  scroll(key: string, stamp: string): number | null;
  keepScroll(key: string, y: number, stamp: string): void;
  drafts(): Drafts | null;
  keepDrafts(drafts: Drafts): void;
  address(): MailType<"address"> | null;
  keepAddress(address: MailType<"address">): void;
}
export function visibilityTierForRole(role: string | undefined): CacheScope | "unknown";
export function pageReturnFor(workspaceId: string, scope: CacheScope, me: string): PageReturn;
export function openStore(): {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
};

export interface ConsoleGrant {
  accessToken: string;
  expiresAt: number;
  scopes: string[];
}
export type GrantRefresh = boolean | { rejected: string };
/** A workspace id handed back to the console as it arrived. */
interface MailGrant {
  mint(args: { workspaceId: string }, refresh: GrantRefresh): Promise<ConsoleGrant>;
}
export function useConsoleGrant(): MailGrant["mint"];
export function sessionOfToken(token: string | null): string | null;
export const MCP_ENDPOINT: string;
export function sendStamp(): string | null;
export function useFlagOnceKnown(flag: string): boolean | undefined;
export function useFlagWhereConnected(flag: string): boolean;

export interface ConsoleRouter {
  push(address: string): void;
  replace(address: string): void;
  setParams(params: Record<string, string | number | (string | number)[] | null | undefined>): void;
}
type UrlOptions = { cleanUrls: boolean };
export function browseHref(slug: string, options: UrlOptions): string;
export function noteHref(slug: string, path: string, anchor?: undefined, options?: UrlOptions): string;
export function normalizeWorkspaceSlug(raw: string): string | null;
export function noteFromPathSegments(parts: string | string[] | undefined): string | null;
export function safeNotePath(path: string): string | null;
export function slugFromSegment(segment: string): string;
export function useCleanUrls(): boolean;
export function useFocusedRoute(): () => { name: string; params?: object } | undefined;
export function useOptionalGlobalSearchParams<T extends Record<string, string | string[]>>(): T;

export interface BotIdentity {
  readonly name: string;
  readonly src: string | null;
}
interface Chart {
  holderOf(position: Position, people: ReadonlyMap<string, string>): string | null;
}
export const holderOf: Chart["holderOf"];
export function helperWords(name: string): string | null;
export function areasFolderNow(): string;
export function botsFolder(root: string): string;
export function botsFolderOfBot(root: string, path: string): string | null;
export function cardSlug(holder: string): string;

export function previewUrlOf(file: Blob): string | null;
export function revokeUrl(url: string): void;
export function shrinkPicture(file: Blob): Promise<Blob | null>;
export function densityFor(width: number): "compact" | "medium" | "wide";
export function leading(size: number, multiple: number): number;
export function LoadingGroup(props: { children: ReactNode }): ReactNode;
export function StatusIcon(props: { tone: "waiting"; size?: number }): ReactNode;
export function PhoneKey(props: { icon: IconName; label: string; onPress(): void; testID?: string }): ReactNode;
export function PhoneTitle(props: { children: string }): ReactNode;
export function usePhoneShell(): object | null;
export function usePhoneMailList(shown: boolean, onNew: (kind: "message" | "group") => void): void;

/** The people, bots and senders Mail can put beside a message or a receipt. */
import type { ReactNode } from "react";
import type { BotIdentity } from "./start";

export interface FacePicture {
  readonly key: string;
  readonly read: () => Promise<string | null>;
}
/** The comment pane also receives faces from a project, including an unnamed agent or no owner. */
export type Face =
  | { readonly kind: "person"; readonly name: string }
  | { readonly kind: "context" }
  | { readonly kind: "nobody" }
  | { readonly kind: "claude"; readonly owner: string | null }
  | ({ readonly kind: "bot" } & BotIdentity)
  | { readonly kind: "agent"; readonly name?: string; readonly picture?: FacePicture }
  | { readonly kind: "helper"; readonly helper: string; readonly via: Face };

export function OwnerFace(props: { face: Face; size: number }): ReactNode;
export function UnboundFace(props: { person: string; size: number }): ReactNode;
export function PersonFace(props: { name: string; size: number }): ReactNode;
export function BotAvatar(props: { bot: BotIdentity; size: number; working: boolean }): ReactNode;
export function ClaudeFace(props: { owner: null; size: number }): ReactNode;
export function TexFace(props: { size: number }): ReactNode;

export function isClaudeApp(name: string): boolean;
export function isContextSender(name: string, app: string | null | undefined): boolean;
export function isAppName(name: string): boolean;
export function shownAgentName(name: string): string;
export function unboundName(person: string): string;

interface Helper {
  readonly helper: string;
  readonly bot: string;
}
export function helperParts(name: string): Helper | null;
export function helperOfBot(parts: Helper, slug: string): boolean;

export function subscribeBots(redraw: () => void): () => void;
export function botsVersion(): number;
export function botFaceMap(): Readonly<Record<string, BotIdentity>>;
export function botIdentityFor(name: string | null | undefined): BotIdentity | undefined;
export function botKey(name: string): string;
export function botWaiting(name: string): boolean;

/** A known empty name means the card has no picture. An unread card has no answer yet. */
export function knownAvatar(key: string): string | undefined;
export function readAvatar(key: string, read: () => Promise<string>): Promise<string>;
export function readPicture(picture: FacePicture): Promise<string | null>;
export function themedCardKey(card: string, scheme: "light" | "dark"): string;

export const officeArt: Readonly<Record<"window" | "glowOff" | "desk" | "coffeeInk" | "boardSub", string>>;

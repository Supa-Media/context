/** How the seat editor shows a holder, picks a delegate and reaches a bot. */
import type { ReactNode } from "react";
import type { StatusTone } from "@context/sdk/screens";
import type { OwnedArea, ReachKind } from "@context/shared/src/areaBots.cjs";
import type { OwnerSearch } from "./notes";

export interface Card {
  readonly holder: string;
  readonly kind: "person" | "agent";
  readonly phone: string;
  readonly email: string;
  readonly access: string;
  readonly vault: string;
  readonly bot: string;
  readonly belongsTo: string;
  readonly reach: ReachKind;
  readonly avatar: string;
  /** Passed back for the default delegate and the bot's status. */
  readonly assistant?: string;
  readonly checksEvery?: number;
  readonly paused?: boolean;
  readonly managedBatch?: number;
}

type Label = (owner: string) => string;
type StorePicture = (picture: { bytes: ArrayBuffer; contentType: string }) => Promise<{ leaf: string } | { error: string }>;

export interface PanelSeatTools {
  people: OwnerSearch;
  agents: readonly string[];
  isAgent(owner: string): boolean;
  cardFor(holder: string, kind: Card["kind"]): Card;
  label: Label;
  addAgent?(name: string): Promise<string | null>;
  ownedAreas?(holder: string): readonly OwnedArea[];
  openBot?(holder: string): void;
  storePicture?: StorePicture;
}

export const NO_OTHER_BOT: string;
export function assistantOf(owner: Card | null): string | null;
export function actingLabel(delegate: string | null, owner: Card | null): string;
export function botsFolder(root: string): string;
export function botDetail(card: Card, label: Label): string;
export function AddBotForm(props: {
  people: readonly string[];
  label: Label;
  onAdd: (name: string, whose: string, app: string) => Promise<string | null>;
  onCancel: () => void;
}): ReactNode;
export function UploadLogo(props: { store: StorePicture; onStored: (leaf: string) => void }): ReactNode;

/** The panel passes presence through without interpreting its timing. */
export type CardPresence = object;
interface Health {
  readonly tone: "ok" | "warn" | "crit" | "quiet";
  readonly word: string;
  readonly bad: boolean;
  readonly why: string;
}
export function cardPresence(card: Card): CardPresence;
export function healthWordsTone(tone: Health["tone"]): StatusTone;

/** The panel hands the host its own search, presence and health values back. */
interface Lookups {
  usePeopleList(search: OwnerSearch | undefined, asking: boolean): readonly string[];
  useBotHealth(name: string, reach: string, presence: CardPresence): Health | undefined;
  unreachable(health: Health | undefined): boolean;
}
export const usePeopleList: Lookups["usePeopleList"];
export const useBotHealth: Lookups["useBotHealth"];
export const unreachable: Lookups["unreachable"];

export type SeatMailSent = { path: string } | { error: string };
export function BotPanelOrgProvider(props: {
  value: {
    seats: ReactNode;
    mailSeats: readonly { id: string; title: string }[];
    mailSeat: (to: string, text: string) => Promise<SeatMailSent>;
  };
  children: ReactNode;
}): ReactNode;

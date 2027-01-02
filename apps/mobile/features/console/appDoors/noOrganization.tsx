/** A console built without Organization leaves the folder to the ordinary file browser. */
import type { ReactNode } from "react";
import type { Listings } from "../files/data/useDataWorkspace";
import type { Face } from "../files/folderPage/Glyphs";
import type { FolderPageHost } from "../files/folderPage/useFolderPage";
import type { ConsoleRouter } from "../layout/types";
import type { ConsoleContext } from "../types";

export interface OrgAddress {
  readonly view: "chart" | "office";
  readonly team: string | null;
  readonly seat: string | null;
  readonly area: string | null;
}

export interface OrgRoute {
  open: boolean;
  workspaceId: string;
  slug?: string;
  role?: string;
  address?: OrgAddress;
  go?(to: OrgAddress, how: "push" | "replace"): void;
  openOrg(): void;
  closeOrg(): void;
  toggle(): void;
}

export function orgFromQuery(_value: string | string[] | undefined): boolean {
  return false;
}

export function useOrgAt(_pathname: string): OrgAddress | null {
  return null;
}

export function useOrgRoute(): OrgRoute | undefined {
  return undefined;
}

export function useConsoleOrgRoute(
  _router: ConsoleRouter,
  _asked: OrgAddress | true | null,
  _facts: { available: boolean; workspaceId: string | null; selectedPath: string | null; slug?: string; role?: string },
): OrgRoute | undefined {
  return undefined;
}

export function OrgRouteProvider({ children }: { value: OrgRoute | undefined; children?: ReactNode }) {
  return children;
}

export function organizationVisible(_context: Pick<ConsoleContext, "kind" | "role"> | null, _demo: boolean): boolean {
  return false;
}

export function useOrgAppSlot(
  _compact: boolean,
  _reads: { host?: FolderPageHost; listings?: Listings; onSelect: (path: string) => void },
): null {
  return null;
}

export function forgetOrgDrafts(_workspaceId?: string): void {}

interface SeatState {
  readonly on: boolean;
  readonly seat?: string;
  readonly dead_letter?: string;
  readonly bots?: readonly { readonly name: string; readonly mail: string }[];
}

export interface SeatIO {
  load: () => Promise<SeatState | null>;
  set: (field: "seat" | "dead_letter", bot: string | null) => Promise<SeatState | { error: string }>;
}

export function useSeatIO(_workspaceId: string | undefined): SeatIO | undefined {
  return undefined;
}

// The console can still pass each piece its usual props. No controls are drawn.
const nothing = <Props extends object>(_props: Props) => null;
export const OrgViews = nothing;
export const OrgApp = nothing;
export const OrganizationFolder = nothing;
export const OrganizationSettings = nothing;
export const DelegateBar = (_props: { io: SeatIO; faceOf: (who: string) => Face; compact?: boolean; rows?: boolean }) => null;
export const PanelOwnerRows = nothing;
export const PanelRules = nothing;
export const SeatDialog = nothing;
export const HolderFace = nothing;

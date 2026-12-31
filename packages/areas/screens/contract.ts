/** What the page hands the list and the chart: the areas, who holds each, how its number is doing, and where a press goes. */
import type { GestureResponderEvent } from "react-native";
import type { ComponentType, ReactNode } from "react";
import type { Face } from "@context/sdk/folder";
import type { StatusTone } from "@context/sdk/screens";
import type { AreaNode } from "../rules/seat.js";

export type { AreaNode };
export type Seat = AreaNode["seat"];

/** An area's one number, already read and judged by the host. */
export interface AreaMetric {
  readonly label: string;
  /** Null before the first reading. */
  readonly value: string | null;
  /** The target in words, `aim 100+`; "" when none is set. */
  readonly goal: string;
  /** The time it covers, where its name does not say; "" otherwise. */
  readonly period: string;
  /** How it stands, or null when nothing can be said. */
  readonly status: { readonly tone: StatusTone; readonly words: string } | null;
  /** Hidden from the reader, still being read, or against a target nobody has agreed: drawn quietly. */
  readonly quiet: boolean;
  /** The bar of how far its goal has been climbed, for the top box; it draws nothing for a limit. */
  readonly climbed: ReactNode;
  /** Its verdict, sources and date, for a pointer's hover. */
  readonly tip: string;
  /** All of it, for a screen reader. */
  readonly spoken: string;
}

/** What was pressed, or where a right-click fell. The host puts the menu there. */
export type MenuFrom = GestureResponderEvent | { readonly x: number; readonly y: number };

export interface AreasPageProps {
  /** Rooted at the open folder. */
  tree: AreaNode;
  /** The top's name: the workspace's in the Areas folder itself, else the area's. */
  rootTitle: string;
  /** The open folder is an area itself, so what it holds are sub-areas. */
  inside: boolean;
  /** A phone. */
  compact: boolean;
  nameOf: (seat: Seat) => string;
  faceOf: (owner: string | null) => Face;
  label: (owner: string) => string;
  /** One line on how to reach an owner; "" when unknown. */
  reach: (owner: string) => string;
  metricOf: (seat: Seat) => AreaMetric | null;
  /** The mail waiting for the bot that holds or acts for an area. */
  Mail: ComponentType<{ seat: Seat }>;
  /** Whether an area's sub-areas are showing. The host keeps it for the viewer. */
  isOpen: (folder: string) => boolean;
  toggle: (folder: string) => void;
  /** The area open in the side panel. */
  selected: string | null;
  onArea: (folder: string) => void;
  onMenu: (seat: Seat, from: MenuFrom) => void;
  /** Adds an area under another; null for somebody who may not. */
  onAdd: ((parent: Seat) => void) | null;
  /** Puts an owner on an area with none; null for somebody who may not. */
  onAssign: ((seat: Seat) => void) | null;
}

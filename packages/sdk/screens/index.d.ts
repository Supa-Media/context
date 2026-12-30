/**
 * The controls, type and colours an app draws its screens from.
 *
 * This file is the contract; the host supplies the controls (`index.js`). Each entry was checked against a second
 * app before it was added, and nothing here may name an app's own fields, statuses or words.
 */
import type { ComponentType, ReactElement, ReactNode, Ref, RefObject } from "react";
import type {
  GestureResponderEvent,
  PressableProps,
  ScrollView,
  ScrollViewProps,
  StyleProp,
  TextInput,
  TextInputProps,
  TextProps,
  TextStyle,
  View,
  ViewStyle,
} from "react-native";

// ---- Colours, type and spacing ----

/** The colours a screen may name. The host draws them light or dark. */
export type Colors = Readonly<Record<
  | "text" | "text2" | "muted" | "chromeMuted" | "noteLink" | "ink"
  | "line" | "lineStrong" | "chipFill" | "rowSelected" | "pickWash" | "pickInk"
  | "surface2" | "surface3" | "cardSurface" | "chromeSurface"
  | "accent" | "accentText" | "ok" | "okText" | "warn" | "warnText" | "crit" | "critText" | "statusWarn",
  string
>>;

export const space: Readonly<Record<"x1" | "x2" | "x3" | "x4" | "x5" | "x6" | "x7" | "x8", number>>;
export const radii: Readonly<Record<"sm" | "md" | "lg" | "card" | "tile" | "control" | "pill", number>>;
/** Font sizes on a pointer. */
export const pointerType: Readonly<Record<"label" | "meta" | "ui" | "lede" | "body" | "h3" | "h2" | "title", number>>;
/** The size of a value in a dense table. */
export const areasType: Readonly<Record<"value", number>>;
export const layout: Readonly<Record<"minTouchTarget", number>>;

export function useColors(): Colors;
/** Styles built from the colours in force. Pass one module-level function, since the result is kept per function. */
export function useThemedStyles<T>(factory: (colors: Colors) => T): T;
/** A browser's own tooltip. A phone has none, so say the same in the accessible name. */
export function useHoverTitle(ref: RefObject<View | null>, title: string | null): void;

// ---- Words ----

export type TextVariant =
  | "body" | "meta" | "tree" | "treeTouch" | "treeMeta" | "rowTitle" | "railHead" | "eyebrow"
  | "paneTitle" | "paneSub" | "pageTitle" | "statValue" | "pill" | "error";
export function Text(props: TextProps & { variant?: TextVariant }): ReactElement;
export function PageTitle(props: {
  children: ReactNode;
  compact?: boolean;
  level?: 1 | 2;
  numberOfLines?: number;
  style?: StyleProp<TextStyle>;
  testID?: string;
}): ReactElement;

export type StatusTone = "ok" | "track" | "waiting" | "blocked" | "done" | "quiet" | "yours";
export function StatusWords(props: {
  tone: StatusTone;
  children: ReactNode;
  variant?: TextVariant;
  leading?: ReactNode;
  numberOfLines?: number;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  testID?: string;
  accessibilityLabel?: string;
}): ReactElement;

// ---- Marks ----

/** The icons an app may use. The host has more; add one here when a screen needs it. */
export type IconName =
  | "arrowUp" | "check" | "chevronDown" | "chevronRight" | "chevronUp" | "close" | "file" | "folder"
  | "laptop" | "mail" | "minus" | "more" | "person" | "plus" | "search" | "touch";
export function Icon(props: { name: IconName; size?: number; color?: string; bold?: boolean; style?: ViewStyle }): ReactElement;
export function ProgressRing(props: { fraction: number; seed: string; label: string; detail: string; testID?: string }): ReactElement;
export function FocusRing(props: { visible: boolean; radius: number; inside?: boolean }): ReactElement | null;
/** The highlighter on the name of the row that is open. */
export function PickedName(props: {
  on: boolean;
  seed: string;
  whole?: boolean;
  centered?: boolean;
  cursor?: boolean;
  children: ReactNode;
}): ReactElement;

// ---- Waiting, and nothing to show ----

export function Loading(props: {
  words: string;
  place?: "pane" | "line";
  wordless?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}): ReactElement;

export interface EmptyStateAction {
  label: string;
  onPress: () => void;
  testID?: string;
  accessibilityLabel?: string;
}
export function EmptyState(props: {
  icon?: IconName;
  busy?: boolean;
  headline: string;
  level?: 1 | 2;
  detail?: ReactNode;
  action?: EmptyStateAction;
  second?: EmptyStateAction;
  children?: ReactNode;
  testID?: string;
}): ReactElement;

// ---- Things to press ----

export function Button(props: {
  label: string;
  onPress?: (event: GestureResponderEvent) => void;
  kind?: "primary" | "quiet" | "icon";
  size?: "sm" | "md" | "lg";
  tone?: "danger";
  icon?: (props: { size: number; color: string }) => ReactNode;
  disabled?: boolean;
  trailing?: ReactNode;
  leading?: ReactNode;
  style?: ViewStyle;
  accessibilityLabel?: string;
  hasPopup?: "menu" | "dialog";
  expanded?: boolean;
  testID?: string;
}): ReactElement;
export function BackButton(props: {
  to: string;
  onPress: (event: GestureResponderEvent) => void;
  touch?: boolean;
  disabled?: boolean;
  alone?: boolean;
  label?: string;
  testID?: string;
}): ReactElement;
export function TextLink(props: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<TextStyle>;
  testID?: string;
  tone?: "accent" | "quiet";
}): ReactElement;
export function PressRow(props: {
  children: ReactNode;
  onPress?: (event: GestureResponderEvent) => void;
  selected?: boolean;
  accessibilityLabel: string;
  role?: "button" | "tab" | "link" | "checkbox" | "radio" | "menuitem";
  style?: StyleProp<ViewStyle>;
  hoverStyle?: ViewStyle;
  selectedStyle?: ViewStyle;
  radius?: number;
  hitSlop?: PressableProps["hitSlop"];
  testID?: string;
  ariaExpanded?: boolean;
  ariaHasPopup?: "menu";
  ariaCurrent?: boolean;
  disabled?: boolean;
}): ReactElement;
/** One of a few choices, marked when it is on. */
export function SwipeChoice(props: {
  label: string;
  on: boolean;
  onPress: () => void;
  after?: ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  radio?: boolean;
  disabled?: boolean;
  testID?: string;
}): ReactElement;
export function TextField(props: TextInputProps & {
  label: string;
  labelHidden?: boolean;
  hint?: string;
  error?: string;
  optional?: boolean;
  size?: "sm" | "md" | "lg";
  containerStyle?: ViewStyle;
  leading?: ReactNode;
  trailing?: ReactNode;
  ref?: Ref<TextInput>;
}): ReactElement;

/** Where a menu opens from, in the window. */
export interface Anchor {
  x: number;
  y: number;
  width?: number;
  height?: number;
}
export interface MenuItem<Id extends string = string> {
  id: Id;
  label: string;
  detail?: string;
  checked?: boolean;
  disabled?: boolean;
}
export function Menu<Id extends string = string>(props: {
  items: MenuItem<Id>[];
  anchor?: Anchor;
  title?: string;
  titleDetail?: string;
  onSelect: (id: Id) => void;
  onDismiss: () => void;
}): ReactElement;

// ---- Lists and tables ----

/** The size of a face or picture that leads a row. */
export const ROW_FACE: number;
export function ListRow(props: {
  title: string;
  sub?: ReactNode;
  face?: ReactNode;
  icon?: IconName;
  side?: ReactNode;
  button?: ReactNode;
  fresh?: boolean;
  picked?: boolean;
  expanded?: boolean;
  oneLine?: boolean;
  stacked?: boolean;
  idle?: boolean;
  onPress?: () => void;
  label?: string;
  role?: "button" | "link";
  testID?: string;
}): ReactElement;
export function ListGroup(props: { title?: string; aside?: ReactNode; children: ReactNode; testID?: string }): ReactElement;
export function RowFact(props: { children: ReactNode; wrap?: boolean; testID?: string }): ReactElement;

export interface Column {
  label: string;
  flex?: number;
  width?: number;
  align?: "left" | "right";
  hint?: string;
  sortKey?: string;
}
export interface Sorted {
  key: string;
  dir: "asc" | "desc";
}
export const TABLE_ROW: number;
export function TableHead(props: {
  columns: readonly Column[];
  sorted?: Sorted;
  onSort?: (key: string) => void;
  inset?: number;
  /** Over rows that are each one button: names to sort by, and no table to a screen reader. */
  plain?: boolean;
  testID?: string;
  sortTestID?: string;
}): ReactElement;
export function nextSort(sorted: Sorted | null, key: string, first?: Sorted["dir"]): Sorted;
export function columnBox(column: Column | undefined): ViewStyle;

/** A row that scrolls sideways and fades where there is more. */
export const SideScroll: ComponentType<Omit<ScrollViewProps, "horizontal"> & { fade?: number; room?: number; ref?: Ref<ScrollView> }>;

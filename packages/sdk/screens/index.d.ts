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
  | "line" | "lineStrong" | "chipFill" | "rowSelected" | "appDim" | "scrim" | "pickWash" | "pickInk"
  | "surface2" | "surface3" | "cardSurface" | "menuSurface" | "chrome" | "chromeSurface" | "noteSheet"
  | "ground" | "surface" | "controlLine" | "frameMuted" | "hereWash" | "tapeWash" | "accentDim" | "okBorder" | "warnBorder"
  | "primaryFill" | "primaryLabel" | "markWash" | "commentWash"
  | "accent" | "accentText" | "ok" | "okText" | "warn" | "warnText" | "crit" | "critText" | "statusWarn",
  string
>>;

export const space: Readonly<Record<"x1" | "x2" | "x3" | "x4" | "x5" | "x6" | "x7" | "x8", number>>;
export const radii: Readonly<Record<"xs" | "sm" | "md" | "lg" | "xl" | "card" | "tile" | "control" | "floating" | "popup" | "pill", number>>;
/** The interface's face, and the one for a page's own words. `undefined` on a phone, which has its system face for both. */
export const fonts: Readonly<Record<"body" | "mono" | "reading", string | undefined>>;
/** Font sizes on a pointer. */
export const pointerType: Readonly<Record<"label" | "meta" | "ui" | "lede" | "body" | "h3" | "h2" | "title" | "noteTitle", number>>;
/** The same under a finger. */
export const touchType: typeof pointerType;
/** The size of a value in a dense table. */
export const areasType: Readonly<Record<"value", number>>;
export const layout: Readonly<Record<
  | "minTouchTarget" | "asideWidth" | "asideMaxWidth" | "narrowBreakpoint" | "explorerSeamOverhang" | "seamWidth" | "phoneTabBar" | "phoneRowSub" | "phoneRowMeta" | "phoneTopBar"
  // A page that stands where a note would: its bar, its column, and the air either side.
  | "noteBarHeight" | "noteColumn" | "notePadX" | "readingMargin",
  number
>>;

export function useColors(): Colors;
/** Styles built from the colours in force. Pass one module-level function, since the result is kept per function. */
export function useThemedStyles<T>(factory: (colors: Colors, shadows: Shadows) => T): T;
/** What lies over the page, and nothing else, casts one. */
export type Shadows = Readonly<Record<"floating" | "glassKey" | "popup" | "bubble", string>>;
export function useShadows(): Shadows;
/** What a `TextInput` of an app's own adds last to its style, given its size: a phone's browser zooms the page for a field under 16. */
export function useFieldFont(size?: number): { fontSize: number } | undefined;
/** A browser's own tooltip. A phone has none, so say the same in the accessible name. */
export function useHoverTitle(ref: RefObject<View | null>, title: string | null): void;

// ---- Motion ----
// An app says what changed and never how it moves: one curve and the speeds are the host's (UI guide, section 6).

/** Something in a page that comes or goes: its room opens and closes, and it never pops. What it held stays drawn as it closes. */
export function Reveal(props: {
  open: boolean;
  children?: ReactNode;
  /** One already open when first drawn arrives too: a row just added to a list that was there. */
  appear?: boolean;
  /** Margins, never padding. */
  style?: StyleProp<ViewStyle>;
  testID?: string;
}): ReactElement | null;
/** A block that is there and changes height: it eases to each new one. */
export function Settle(props: {
  children?: ReactNode;
  /** Margins, never padding. */
  style?: StyleProp<ViewStyle>;
  /** Padding, and the gap between its children. */
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}): ReactElement;

// ---- Words ----

export type TextVariant =
  | "body" | "meta" | "rowSub" | "mono" | "tree" | "treeTouch" | "treeMeta" | "rowTitle" | "railHead" | "eyebrow"
  | "paneTitle" | "paneSub" | "foot" | "pageTitle" | "statValue" | "pill" | "error" | "hint" | "listGroup" | "mini" | "sectionHead" | "treeMetaMono";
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

/** The phone's glass, behind what a floating key carries: put it first inside a box that has a place of its own. */
export function Glass(props: { radius: number; /** One of `useShadows`. */ shadow?: string }): ReactElement;

/** The icons an app may use. The host has more; add one here when a screen needs it. */
export type IconName =
  | "archive" | "arrowUp" | "attach" | "bell" | "bellOff" | "bulletList" | "check" | "checkCircle" | "chevronDown" | "chevronLeft"
  | "chevronRight" | "chevronUp" | "clock" | "close" | "compose" | "copy" | "expand" | "file" | "folder" | "gear" | "info" | "laptop"
  | "mail" | "mic" | "minus" | "more" | "pause" | "people" | "person" | "pin" | "play" | "plus" | "reply" | "robot" | "search" | "share"
  | "table" | "tag" | "touch" | "trash" | "undo";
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

/** The # writing itself, small: a button's `leading` while what it does is being done. Its words say what that is. */
export function Busy(props: { size?: number; color?: string; testID?: string }): ReactElement;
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
  /** What an `icon` one says on hover, where its label also names a subject. */
  tip?: string;
  hasPopup?: "menu" | "dialog";
  expanded?: boolean;
  testID?: string;
}): ReactElement;
export function BackButton(props: {
  to: string;
  onPress: (event: GestureResponderEvent) => void;
  touch?: boolean;
  disabled?: boolean;
  /** The arrow alone, with no words beside it. */
  bare?: boolean;
  alone?: boolean;
  label?: string;
  testID?: string;
}): ReactElement;
/** Shuts a panel, a sheet or a notice, on its right. Leaving a page is `BackButton`; a screen has one or the other. */
export function CloseButton(props: {
  onPress: () => void;
  /** What a screen reader hears: "Close details". */
  label?: string;
  /** The size a finger needs. */
  touch?: boolean;
  /** Only `sm`, in a row of small tools; `touch` decides otherwise. */
  size?: "sm" | "md" | "lg";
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
  ariaChecked?: boolean;
  /** What a long press does, where a finger has no pointer to hover with. */
  onLongPress?: () => void;
  delayLongPress?: number;
  /** Before `onPress`, when a press looks likely: what it will need can start on its way. */
  onIntent?: () => void;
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
export interface ViewSwitchOption<Value extends string = string> {
  value: Value;
  label: string;
  /** A number after the words, such as an unread count; `null` draws none. */
  count?: number | null;
  leading?: ReactNode;
  accessibilityLabel?: string;
}
/** One of a few views, or one answer of two or three: the words in a row, the current one marked. */
export function ViewSwitch<Value extends string>(props: {
  options: ReadonlyArray<ViewSwitchOption<Value>>;
  /** `null` when the current view is none of these. */
  value: Value | null;
  onChange: (value: Value) => void;
  /** What is being chosen, for a screen reader. */
  label: string;
  /** `tablist` when the words switch what is shown, `radiogroup` when they answer a question. */
  role?: "tablist" | "radiogroup";
  disabled?: boolean;
  /** Let the words take a second line rather than shrink. */
  wrap?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  /** Each word's test id; `${testID}-${value}` otherwise. */
  optionTestID?: (value: Value) => string | undefined;
  minOptionHeight?: number;
  /** The size of the words, where a bar sets its own. */
  labelSize?: number;
}): ReactElement;
/** One thing, on or off, changed in place. The words beside it say what it is. */
export function Switch(props: {
  value: boolean;
  onValueChange: (next: boolean) => void;
  /** What it turns on, for a screen reader. Not "on" or "off", which is read out with it. */
  label: string;
  disabled?: boolean;
  style?: ViewStyle;
  ref?: Ref<View>;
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
  /** Drawn before the words, such as an `Icon`. */
  leading?: ReactNode;
  /** A line over it, before what is not like the rest. */
  separatorBefore?: boolean;
  /** What this row opens beside itself. */
  items?: MenuItem<Id>[];
  testID?: string;
}
/** The three dots at a page's top right, or beside a row, holding what is not needed at a glance. */
export function MoreMenu<Id extends string>(props: {
  items: MenuItem<Id>[];
  onSelect: (id: Id) => void;
  /** What a screen reader hears: "Meeting actions". */
  label?: string;
  /** The size a finger needs. */
  touch?: boolean;
  testID: string;
}): ReactElement;
export function Menu<Id extends string = string>(props: {
  items: MenuItem<Id>[];
  anchor?: Anchor;
  title?: string;
  titleDetail?: string;
  onSelect: (id: Id) => void;
  onDismiss: () => void;
}): ReactElement;

// ---- Over the page, and notices on it ----

/** A small box under the thing pressed, for what is more than a list of acts: a search, a short form. `Menu` is for acts. */
export function Popover(props: {
  /** What a screen reader calls it. */
  name: string;
  /** What was pressed, in the window. `null` puts it near the top as a card. */
  anchor: Anchor | null;
  width: number;
  maxHeight?: number;
  /** Escape, or a press outside it. */
  onDismiss: () => void;
  /** Stays in sight while the rest scrolls: a search field. */
  head?: ReactNode;
  /** Stays in sight under what scrolls: the button that does it. */
  foot?: ReactNode;
  children: ReactNode;
  testID?: string;
}): ReactElement;

/** A question or a form over the page: one card in the middle, on a phone and a computer. Its buttons go in `DialogActions`. */
export function Dialog(props: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  /** The card's name for a screen reader, when it is not the title. */
  accessibleName?: string;
  /** The id of the words read out after the name, for a dialog that is a question. */
  describedBy?: string;
  /** An × beside the title, for a dialog whose only button is its own action. */
  closable?: boolean;
  /** Off for one that must be answered with its own buttons. */
  dismissable?: boolean;
  /** About something that cannot be undone. */
  alert?: boolean;
  /** The phone's card or the computer's. It follows the window when left out. */
  sheet?: boolean;
  width?: number;
  titleTestID?: string;
  testID?: string;
}): ReactElement;
/** A dialog's buttons, quiet then primary. It sizes them for a pointer or a thumb. */
export function DialogActions(props: {
  children: ReactNode;
  /** On a phone, one above the other: for labels too long to share a row. */
  stacked?: boolean;
}): ReactElement;
/** A notice on the page, with one action at most. The box never changes colour: a status is said by its title. */
export function Banner(props: {
  /** The title is a status, drawn as `StatusWords`. */
  status?: "ok" | "waiting" | "blocked" | "done";
  /** Leads the title where it is not a status. */
  icon?: (props: { size: number; color: string }) => ReactNode;
  title?: string;
  children?: ReactNode;
  /** A `TextLink`, or a quiet `Button` at `sm`. */
  action?: ReactNode;
  /** A phone's measure: the action goes under the words. */
  compact?: boolean;
  role?: "note" | "status" | "alert";
  testID?: string;
  titleTestID?: string;
  style?: StyleProp<ViewStyle>;
}): ReactElement;

// ---- Settings ----
// The host draws the settings page and its title. An app draws the groups on it.

/** A bold name over rows, with a line between each two. */
export function SettingsGroup(props: { title?: string; aside?: string; children: ReactNode; testID?: string }): ReactElement;
/** One setting: its name, its value in a line, and one control. What must be read before a choice goes in a `RowDetail`. */
export function SettingsRow(props: {
  title: string;
  /** The setting as it stands ("3 people"), never a sentence about it. */
  value?: string | null;
  icon?: "bell" | "bug" | "device" | "folder";
  /** Another company's mark, in place of the icon. */
  logo?: "google";
  /** A `RowButton`, a `Switch` or a `PickMenu`. */
  control?: ReactNode;
  /** For a value that must be read whole. */
  wrap?: boolean;
  testID?: string;
  valueTestID?: string;
}): ReactElement;
/** A row's button, at the one width that lines a column of them up. */
export function RowButton(props: {
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
  expanded?: boolean;
  disabled?: boolean;
  testID?: string;
}): ReactElement;
/** What a row opens under itself. */
export function RowDetail(props: { children: ReactNode; testID?: string }): ReactElement;
/** Words to read before a choice, in a `RowDetail`. */
export function RowNote(props: { children: ReactNode; testID?: string }): ReactElement;
/** Why something did not work, under its row. */
export function RowProblem(props: { children: ReactNode; testID?: string }): ReactElement;
/** One of a few, picked from a menu under the button. */
export function PickMenu<Key extends string>(props: {
  label: string;
  options: readonly { key: Key; label: string }[];
  selected?: Key | null;
  onPick: (key: Key) => void;
  accessibilityLabel: string;
  disabled?: boolean;
  testID: string;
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
/** A group's name over a list or a table that `ListGroup` does not draw. */
export function GroupHeading(props: { children: ReactNode; aside?: ReactNode; testID?: string }): ReactElement;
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
/** A table's row: a cell for each column, words or something drawn. Given `onPress`, the whole row is one button. */
export function TableRow(props: {
  columns: readonly Column[];
  cells: readonly ReactNode[];
  last?: boolean;
  onPress?: () => void;
  /** The row's name for a screen reader. */
  label?: string;
  /** A row that opens in place: whether it is open. */
  expanded?: boolean;
  inset?: number;
  testID?: string;
}): ReactElement;
export function nextSort(sorted: Sorted | null, key: string, first?: Sorted["dir"]): Sorted;
export function columnBox(column: Column | undefined): ViewStyle;

/** A row that scrolls sideways and fades where there is more. */
export const SideScroll: ComponentType<Omit<ScrollViewProps, "horizontal"> & { fade?: number; room?: number; ref?: Ref<ScrollView> }>;

/**
 * The console's side of `@context/sdk/screens`: the shared design controls, handed to apps under the SDK's names.
 *
 * Every builder of the console resolves `@context/sdk/screens` to this file (`sdkHost.js`), while TypeScript reads the SDK's own
 * declarations. `HostScreens` at the foot is what holds the two together: a control whose props stop fitting the SDK's
 * contract fails the typecheck here, before an app's screen meets it.
 */
import { createElement, type ComponentProps } from "react";
import { BackButton } from "../design/components/BackButton";
import { Banner } from "../design/components/Banner";
import { Button } from "../design/components/Button";
import { CloseButton } from "../design/components/CloseButton";
import { Dialog, DialogActions } from "../design/components/Dialog";
import { EmptyState } from "../design/components/EmptyState";
import { FocusRing } from "../design/components/FocusRing";
import { Glass } from "../design/components/Glass";
import { Icon } from "../design/components/Icon";
import { TextField } from "../design/components/Input";
import { GroupHeading, ListGroup, ListRow, ROW_FACE, RowFact } from "../design/components/ListRow";
import { Busy } from "../design/components/Busy";
import { Loading } from "../design/components/Loading";
import { Menu } from "../design/components/Menu";
import { MoreMenu } from "../design/components/MoreMenu";
import { PageTitle } from "../design/components/PageTitle";
import { PickedName } from "../design/components/PickedName";
import { Popover as HostPopover } from "../design/components/Popover";
import { PressRow } from "../design/components/PressRow";
import { ProgressRing } from "../design/components/ProgressRing";
import { Reveal } from "../design/components/Reveal";
import { Settle } from "../design/components/Settle";
import { SideScroll } from "../design/components/SideScroll";
import { StatusWords } from "../design/components/StatusWords";
import { Switch } from "../design/components/Switch";
import { columnBox, nextSort, TABLE_ROW, TableHead, TableRow } from "../design/components/Table";
import { Text } from "../design/components/Text";
import { TextLink } from "../design/components/TextLink";
import { ViewSwitch } from "../design/components/ViewSwitch";
import { SwipeChoice } from "../design/components/sketch/SwipeChoice";
import { PickMenu } from "../console/settings/panels/PickMenu";
import { RowButton, RowDetail, RowNote, RowProblem, SettingsGroup, SettingsRow } from "../console/settings/rows/SettingsRow";
import { useColors, useTheme, useThemedStyles } from "../design/theme";
import { noteColumnWidth } from "../app/columns";
import { areasType, fonts, layout as tokens, pointerType, radii, space, touchType } from "../design/tokens";
import { useFieldFont } from "../design/fieldFont";
import { useHoverTitle } from "../design/useHoverTitle";

export {
  areasType,
  BackButton,
  Banner,
  Button,
  CloseButton,
  columnBox,
  Dialog,
  DialogActions,
  EmptyState,
  FocusRing,
  fonts,
  Glass,
  GroupHeading,
  Icon,
  ListGroup,
  ListRow,
  Busy,
  Loading,
  Menu,
  MoreMenu,
  nextSort,
  PageTitle,
  PickedName,
  PickMenu,
  pointerType,
  PressRow,
  ProgressRing,
  radii,
  Reveal,
  ROW_FACE,
  RowButton,
  RowDetail,
  RowFact,
  RowNote,
  RowProblem,
  SettingsGroup,
  Settle,
  SettingsRow,
  SideScroll,
  space,
  StatusWords,
  SwipeChoice,
  Switch,
  TABLE_ROW,
  TableHead,
  TableRow,
  Text,
  TextField,
  TextLink,
  touchType,
  useColors,
  useFieldFont,
  useHoverTitle,
  useThemedStyles,
  ViewSwitch,
};

export const layout = { ...tokens, noteColumn: noteColumnWidth };
/** The console's box, told where it opens from in the SDK's one kind of anchor. */
export function Popover({ anchor, ...box }: Omit<ComponentProps<typeof HostPopover>, "anchor"> & { anchor: { x: number; y: number; width?: number; height?: number } | null }) {
  const button = anchor === null ? null : { x: anchor.x, y: anchor.y, width: anchor.width ?? 0, height: anchor.height ?? 0 };
  return createElement(HostPopover, { ...box, anchor: button === null ? null : { x: button.x, y: button.y + button.height + space.x1, bottom: button.y + button.height, button } } as ComponentProps<typeof HostPopover>);
}
export const useShadows = () => useTheme().shadows;

type Fits<Host extends Contract, Contract> = Host;
/** Everything the SDK declares, supplied and of a type that fits. */
export type HostScreens = Fits<typeof import("./screens"), typeof import("@context/sdk/screens")>;

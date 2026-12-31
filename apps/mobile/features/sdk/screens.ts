/**
 * The console's side of `@context/sdk/screens`: the shared design controls, handed to apps under the SDK's names.
 *
 * Every builder of the console resolves `@context/sdk/screens` to this file (`sdkHost.js`), while TypeScript reads the SDK's own
 * declarations. `HostScreens` at the foot is what holds the two together: a control whose props stop fitting the SDK's
 * contract fails the typecheck here, before an app's screen meets it.
 */
import { BackButton } from "../design/components/BackButton";
import { Banner } from "../design/components/Banner";
import { Button } from "../design/components/Button";
import { CloseButton } from "../design/components/CloseButton";
import { Dialog, DialogActions } from "../design/components/Dialog";
import { EmptyState } from "../design/components/EmptyState";
import { FocusRing } from "../design/components/FocusRing";
import { Icon } from "../design/components/Icon";
import { TextField } from "../design/components/Input";
import { GroupHeading, ListGroup, ListRow, ROW_FACE, RowFact } from "../design/components/ListRow";
import { Loading } from "../design/components/Loading";
import { Menu } from "../design/components/Menu";
import { MoreMenu } from "../design/components/MoreMenu";
import { PageTitle } from "../design/components/PageTitle";
import { PickedName } from "../design/components/PickedName";
import { PressRow } from "../design/components/PressRow";
import { ProgressRing } from "../design/components/ProgressRing";
import { SideScroll } from "../design/components/SideScroll";
import { StatusWords } from "../design/components/StatusWords";
import { Switch } from "../design/components/Switch";
import { columnBox, nextSort, TABLE_ROW, TableHead, TableRow } from "../design/components/Table";
import { Text } from "../design/components/Text";
import { TextLink } from "../design/components/TextLink";
import { ViewSwitch } from "../design/components/ViewSwitch";
import { SwipeChoice } from "../design/components/sketch/SwipeChoice";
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
  GroupHeading,
  Icon,
  ListGroup,
  ListRow,
  Loading,
  Menu,
  MoreMenu,
  nextSort,
  PageTitle,
  PickedName,
  pointerType,
  PressRow,
  ProgressRing,
  radii,
  ROW_FACE,
  RowFact,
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
export const useShadows = () => useTheme().shadows;

type Fits<Host extends Contract, Contract> = Host;
/** Everything the SDK declares, supplied and of a type that fits. */
export type HostScreens = Fits<typeof import("./screens"), typeof import("@context/sdk/screens")>;

/**
 * The console's side of `@context/sdk/screens`: the shared design controls, handed to apps under the SDK's names.
 *
 * Every builder of the console resolves `@context/sdk/screens` to this file (`sdkHost.js`), while TypeScript reads the SDK's own
 * declarations. `HostScreens` at the foot is what holds the two together: a control whose props stop fitting the SDK's
 * contract fails the typecheck here, before an app's screen meets it.
 */
import { BackButton } from "../design/components/BackButton";
import { Button } from "../design/components/Button";
import { EmptyState } from "../design/components/EmptyState";
import { FocusRing } from "../design/components/FocusRing";
import { Icon } from "../design/components/Icon";
import { TextField } from "../design/components/Input";
import { ListGroup, ListRow, ROW_FACE, RowFact } from "../design/components/ListRow";
import { Loading } from "../design/components/Loading";
import { Menu } from "../design/components/Menu";
import { PageTitle } from "../design/components/PageTitle";
import { PickedName } from "../design/components/PickedName";
import { PressRow } from "../design/components/PressRow";
import { ProgressRing } from "../design/components/ProgressRing";
import { SideScroll } from "../design/components/SideScroll";
import { StatusWords } from "../design/components/StatusWords";
import { columnBox, nextSort, TABLE_ROW, TableHead } from "../design/components/Table";
import { Text } from "../design/components/Text";
import { TextLink } from "../design/components/TextLink";
import { SwipeChoice } from "../design/components/sketch/SwipeChoice";
import { useColors, useThemedStyles } from "../design/theme";
import { areasType, layout, pointerType, radii, space } from "../design/tokens";
import { useHoverTitle } from "../design/useHoverTitle";

export {
  areasType,
  BackButton,
  Button,
  columnBox,
  EmptyState,
  FocusRing,
  Icon,
  layout,
  ListGroup,
  ListRow,
  Loading,
  Menu,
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
  TABLE_ROW,
  TableHead,
  Text,
  TextField,
  TextLink,
  useColors,
  useHoverTitle,
  useThemedStyles,
};

type Fits<Host extends Contract, Contract> = Host;
/** Everything the SDK declares, supplied and of a type that fits. */
export type HostScreens = Fits<typeof import("./screens"), typeof import("@context/sdk/screens")>;

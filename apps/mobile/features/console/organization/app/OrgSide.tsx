/**
 * The list on the left: how much each card shows, whose team is drawn, and what needs a look; or, once searched, whatever
 * has that name. On a phone it is a page over the chart, opened by the team's name, and a team picked in it goes back.
 */
import { useRef, useState } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View, type TextInput } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../../../design/components/Button";
import { CloseButton } from "../../../design/components/CloseButton";
import { Icon } from "../../../design/components/Icon";
import { TextField } from "../../../design/components/Input";
import { Text } from "../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { fonts, layout, leading, pointerType, space, touchType, tracking } from "../../../design/tokens";
import { useEscape } from "../../agentMail/data/useEscape";
import { PhoneBack } from "./phone/PhoneBack";
import { Still, useOpenNow, useStillOrg } from "./chart/still";
import { ShowOnChart } from "./side/ShowOnChart";
import { NeedsALook, SearchResults, Teams } from "./side/SideSections";
import { OrgController } from "./panel/HolderProjects";
import { Spending } from "./side/Spending";

/** In a window this wide or less the list gives some of its width to the chart. */
const NARROW = 1160;

/** Drawn again when what it lists changes, not with every key pressed or paper moved. */
export const OrgSide = () => <Still>{LIST}</Still>;

/**
 * Escape leaves the search, and on a phone then the list, but never from under the page that covers them. By itself, so
 * opening a page does not draw the list again.
 */
function EscapeList({ phone, onClose }: { phone: boolean; onClose: (() => void) | null }) {
  const covered = useOpenNow() !== null && phone;
  useEscape(() => (covered || onClose === null ? false : (onClose(), true)));
  return null;
}

function List() {
  const ui = useStillOrg();
  const styles = useThemedStyles(makeStyles);
  const [query, setQuery] = useState<string | null>(null);
  const field = useRef<TextInput>(null);
  const opener = useRef<View>(null);
  const phone = ui.compact;
  const { bottom } = useSafeAreaInsets();
  const narrow = useWindowDimensions().width <= NARROW;
  const close = () => {
    setQuery(null);
    // The button is drawn again in the field's place: the keyboard goes to it once it is there.
    setTimeout(() => (opener.current as { focus?: () => void } | null)?.focus?.(), 0);
  };
  return (
    <View style={phone ? styles.page : [styles.side, narrow && styles.slim]} role="complementary" aria-label="Organization" testID="org-side">
      <EscapeList phone={phone} onClose={query !== null ? close : phone ? () => ui.setListing(false) : null} />
      {phone ? <PhoneBack onPress={() => ui.setListing(false)} /> : null}
      <View style={[styles.head, phone && styles.headTouch]}>
        {query === null ? (
          <>
            <Text role="heading" aria-level={1} numberOfLines={1} style={[styles.title, phone && styles.titleTouch]}>{ui.workspace.name}</Text>
            <SearchButton at={opener} touch={phone} onPress={() => setQuery("")} />
          </>
        ) : (
          <>
            <TextField
              ref={field}
              label="Search the organization"
              labelHidden
              size="md"
              autoFocus
              value={query}
              onChangeText={setQuery}
              placeholder="Position, person or metric"
              // A field keeps its keys to itself, so the page never hears this one.
              onKeyPress={(event) => (event.nativeEvent.key === "Escape" ? (event.preventDefault(), close()) : undefined)}
              autoCapitalize="none"
              autoCorrect={false}
              leading={<Icon name="search" size={16} />}
              containerStyle={styles.field}
              testID="org-search-field"
            />
            <View>
              <CloseButton label="Close search" onPress={close} touch={phone} testID="org-search-close" />
            </View>
          </>
        )}
      </View>
      <ScrollView style={styles.scroll} contentContainerStyle={[styles.body, phone && { paddingBottom: space.x6 + bottom }]} keyboardShouldPersistTaps="handled">
        {query !== null ? (
          <SearchResults query={query} />
        ) : (
          <>
            {ui.view === "office" ? null : <ShowOnChart />}
            <Teams />
            <NeedsALook />
            <OrgController />
            <Spending />
          </>
        )}
      </ScrollView>
    </View>
  );
}

const LIST = <List />;

function SearchButton({ at, touch, onPress }: { at: React.RefObject<View | null>; touch: boolean; onPress: () => void }) {
  // `Button` keeps its own element, so the box round it is what is measured and its first control what is focused.
  const box = (node: View | null) => {
    const element = node as unknown as { querySelector?: (what: string) => View | null } | null;
    at.current = element?.querySelector?.('[role="button"], button') ?? null;
  };
  return (
    <View ref={box}>
      <Button kind="icon" size={touch ? "lg" : "md"} label="Search" onPress={onPress} icon={({ size }) => <Icon name="search" size={size >= 18 ? 24 : 20} />} testID="org-search" />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    slim: { width: 220 },
    side: { width: 264, alignSelf: "stretch", borderRightWidth: 1, borderRightColor: colors.line, backgroundColor: colors.chromeSurface },
    page: { flex: 1, backgroundColor: colors.ground },
    head: { flexDirection: "row", alignItems: "center", gap: space.x1, minHeight: 56, paddingLeft: space.x4, paddingRight: space.x2 },
    headTouch: { minHeight: layout.minTouchTarget + space.x4 },
    title: { flex: 1, minWidth: 0, fontFamily: fonts.reading, fontSize: pointerType.h3, lineHeight: leading(pointerType.h3, 1.3), fontWeight: "600", letterSpacing: tracking(pointerType.h3, -0.01), color: colors.text },
    titleTouch: { fontSize: touchType.title, lineHeight: leading(touchType.title, 1.2) },
    field: { flex: 1, minWidth: 0, marginLeft: -space.x1 },
    scroll: { flex: 1, minHeight: 0 },
    body: { paddingHorizontal: space.x2, paddingBottom: space.x6 },
  });

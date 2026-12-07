import { ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { PageApp } from "../../page-frame/components/PageApp";
import { useScheme, useThemedStyles, type Colors } from "../design/theme";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pages = require("@context/shared/src/texShared/pages/parse.cjs") as { parsePage: (source: string) => unknown };

/**
 * `/e2e-fixture?screen=style-page`: a `.page.md` drawn by `PageApp`, the
 * renderer of draft #394 that draws pages with the app's own components
 * (Card, Row, Text, Button, Pill, Dot, Icon), mounted straight in the app
 * rather than inside the page frame, so a style direction (`?style=a|b|c`,
 * `tokens/direction.ts`) reaches it the way it reaches every other screen.
 * Invented content only.
 */
const SOURCE = [
  "# Spring offsite",
  "",
  "Two days out of the office to plan the next quarter. Here is the pick, the numbers and what is left to do.",
  "",
  "```vote Book Harbor House",
  "- Harbor House | By the water, fits 24, kitchen on site",
  "  votes: Sam, Lee",
  "- Hill Lodge | Two hours out, quiet, fits 30",
  "  votes: Jordan",
  "- City Loft | Downtown, no overnight rooms",
  "```",
  "",
  "## The numbers",
  "",
  "```stats",
  "- People: 18 | 3 still to answer",
  "- Budget: $9,400 | for two days",
  "- Per head: $520 | rooms and meals",
  "```",
  "",
  "## Plan",
  "",
  "```timeline",
  "- Mar 3: Pick the venue | vote closes at noon",
  "  state: done",
  "- Mar 10: Send the agenda | one page, three sessions",
  "  state: now",
  "- Mar 21: Leave at 9:00 AM | meet at the front door",
  "```",
  "",
  "## To do",
  "",
  "- [x] Hold the dates",
  "- [ ] Book rooms for 18",
  "- [ ] Order lunch for both days",
  "",
  "## Who to call",
  "",
  "```contacts",
  "- Rosa Diaz: venue manager | answers before 5 PM",
  "  email: rosa@example.com",
  "  phone: +1 555 555 0142",
  "```",
  "",
].join("\n");

export function StylePageFixture() {
  const styles = useThemedStyles(makeStyles);
  const scheme = useScheme();
  const { width } = useWindowDimensions();
  const page = pages.parsePage(SOURCE);
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.page} testID="style-page">
      <View style={styles.column}>
        <PageApp page={page as never} dark={scheme === "dark"} open={new Set()} me="Sam" width={Math.min(width, 760)} />
      </View>
    </ScrollView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    scroll: { flex: 1, backgroundColor: colors.pageSurface },
    page: { flexGrow: 1, alignItems: "center" },
    column: { width: "100%", maxWidth: 720 },
  });

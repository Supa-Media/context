/**
 * Agent Mail's one row of tabs, All · Mail · Comments N · Subscribed, drawn as today's underlined tabs, and under Mail
 * only, today's views as a row of pills: Everything, Waiting N, Bots, Areas, Notes (projects/doc-collaboration,
 * part 1). Never two rows of tabs.
 */

import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { pointerType, radii, space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { INBOX_TABS, type InboxTab } from "./commentInbox";
import { MAIL_VIEWS, type MailView } from "./model";
import { makeStyles as makePageStyles } from "./mailPageStyles";

/** `comments` false where the workspace's comments are not served yet: then only All and Mail are drawn. */
export function InboxTabs({ tab, unread, comments, onTab }: { tab: InboxTab; unread: number; comments: boolean; onTab: (tab: InboxTab) => void }) {
  const styles = useThemedStyles(makePageStyles);
  const own = useThemedStyles(makeStyles);
  return (
    <View style={styles.views} role="tablist">
      {INBOX_TABS.filter((each) => comments || each.id === "all" || each.id === "mail").map((each) => {
        const on = tab === each.id;
        const count = each.id === "comments" && unread > 0 ? unread : null;
        return (
          <Pressable
            key={each.id}
            role="tab"
            aria-selected={on}
            accessibilityLabel={count === null ? each.label : `${each.label}, ${count} unread`}
            onPress={() => onTab(each.id)}
            style={[styles.view, on && styles.viewOn]}
            testID={`mail-tab-${each.id}`}
          >
            <Text variant="treeMeta" style={on ? styles.viewWordOn : styles.muted}>
              {each.label}
            </Text>
            {count !== null ? (
              // An unread comment isn't late: the count is `text2`, never the warn colour.
              <Text variant="treeMeta" style={on ? styles.viewWordOn : own.count} testID="mail-comments-count">
                {count}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** Today's views, under Mail: Everything is today's All. */
export function MailPills({ view, owed, onView }: { view: MailView; owed: number; onView: (view: MailView) => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.pills} role="tablist" testID="mail-pills">
      {MAIL_VIEWS.map((each) => {
        const on = view === each.id;
        const label = each.id === "all" ? "Everything" : each.label;
        return (
          <Pressable
            key={each.id}
            role="tab"
            aria-selected={on}
            accessibilityLabel={each.id === "waiting" ? `Waiting, ${owed} ${owed === 1 ? "conversation" : "conversations"}` : label}
            onPress={() => onView(each.id)}
            style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.pill, hovered && !on && styles.pillHover, on && styles.pillOn]}
            testID={`mail-view-${each.id}`}
          >
            <Text variant="treeMeta" style={[styles.pillWord, on && styles.pillWordOn]}>
              {label}
            </Text>
            {each.id === "waiting" && owed > 0 ? (
              <Text variant="treeMeta" style={[styles.pillWord, on ? styles.pillWordOn : styles.waitCount]} testID="mail-waiting-count">
                {owed}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    count: { color: colors.text2, fontWeight: "600" },
    pills: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, paddingHorizontal: space.x4, paddingTop: space.x3 },
    pill: { flexDirection: "row", alignItems: "center", gap: space.x1, paddingHorizontal: space.x3, paddingVertical: 3, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line },
    pillHover: { backgroundColor: colors.chrome },
    pillOn: { backgroundColor: colors.text, borderColor: colors.text },
    pillWord: { fontSize: pointerType.label, fontWeight: "600", color: colors.text2 },
    pillWordOn: { color: colors.surface },
    waitCount: { color: colors.warnText },
  });

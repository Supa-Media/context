/**
 * Agent Mail's one row of tabs, All · Mail · Comments N · Subscribed, drawn as today's underlined tabs, and under Mail
 * only, today's views as a row of pills: Everything, Waiting N, Bots, Areas, Notes (projects/doc-collaboration,
 * part 1). Never two rows of tabs.
 */

import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { pointerType, radii, space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { Icon } from "../../design/components/Icon";
import type { CommentEmail } from "./useCommentEmail";
import { INBOX_TABS, type InboxTab } from "./commentInbox";
import { MAIL_VIEWS, type MailView } from "./model";
import { makeStyles as makePageStyles } from "./mailPageStyles";

/** `comments` false where the workspace's comments are not served yet: then only All and Mail are drawn. */
export function InboxTabs({ tab, unread, comments, onTab }: { tab: InboxTab; unread: number; comments: boolean; onTab: (tab: InboxTab) => void }) {
  const styles = useThemedStyles(makePageStyles);
  const own = useThemedStyles(makeStyles);
  const tabs = INBOX_TABS.filter((each) => comments || each.id === "all" || each.id === "mail").map((each) => {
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
  });
  return (
    <View style={styles.views} role="tablist">
      {tabs}
    </View>
  );
}

/**
 * "Email me unread comments": a quiet text toggle at the end of the line under the search, the list's own controls,
 * drawn once the comments door says where the reader stands. A setting beside the list, quieter than the tabs.
 */
export function EmailToggle({ email }: { email: CommentEmail }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <View style={styles.emailRow}>
      <Pressable
        role="switch"
        aria-checked={email.on}
        accessibilityLabel="Email me unread comments"
        onPress={email.toggle}
        style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.email, hovered && styles.emailHover]}
        testID="mail-comment-email"
      >
        <View style={[styles.box, email.on && styles.boxOn]}>{email.on ? <Icon name="check" size={11} color={colors.surface} /> : null}</View>
        <Text variant="treeMeta" style={email.on ? styles.emailOn : styles.emailWord}>
          Email me unread comments
        </Text>
      </Pressable>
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
    emailRow: { flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: space.x3 },
    email: { flexDirection: "row", alignItems: "center", gap: space.x1, paddingVertical: space.x1, paddingHorizontal: space.x1, borderRadius: radii.control },
    emailHover: { backgroundColor: colors.chrome },
    emailWord: { fontSize: pointerType.label, color: colors.muted },
    emailOn: { fontSize: pointerType.label, color: colors.text2 },
    box: { width: 14, height: 14, borderRadius: 3, borderWidth: 1, borderColor: colors.lineStrong, alignItems: "center", justifyContent: "center" },
    boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
    // One row under the tabs, as the artboard draws it: 6px apart, 10px inside, so all five fit a 360px list.
    pills: { flexDirection: "row", flexWrap: "wrap", gap: 6, paddingHorizontal: space.x4, paddingTop: space.x3 },
    pill: { flexDirection: "row", alignItems: "center", gap: space.x1, paddingHorizontal: 10, paddingVertical: 3, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line },
    pillHover: { backgroundColor: colors.chrome },
    pillOn: { backgroundColor: colors.text, borderColor: colors.text },
    pillWord: { fontSize: pointerType.label, fontWeight: "600", color: colors.text2 },
    pillWordOn: { color: colors.surface },
    waitCount: { color: colors.warnText },
  });

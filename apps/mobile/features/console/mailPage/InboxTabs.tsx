/**
 * Agent Mail's one row of tabs, All · Mail · Comments N · Subscribed, drawn as today's underlined tabs, and under Mail
 * only, today's views as a row of pills: Everything, Waiting N, Bots, Areas, Notes (projects/doc-collaboration,
 * part 1). Never two rows of tabs.
 */

import { StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { ViewSwitch } from "../../design/components/ViewSwitch";
import { LoopChoice } from "../../design/components/sketch/LoopChoice";
import { pointerType, space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { Switch } from "../../design/components/Switch";
import type { CommentEmail } from "./useCommentEmail";
import { INBOX_TABS, type InboxTab } from "./commentInbox";
import { MAIL_VIEWS, type MailView } from "./model";
import { makeStyles as makePageStyles } from "./mailPageStyles";

/** `comments` false where the workspace's comments are not served yet: then only All and Mail are drawn. */
export function InboxTabs({ tab, unread, comments, onTab }: { tab: InboxTab; unread: number; comments: boolean; onTab: (tab: InboxTab) => void }) {
  const styles = useThemedStyles(makePageStyles);
  // An unread comment isn't late: the count sits after the word in the same ink, never the warn colour.
  const options = INBOX_TABS.filter((each) => comments || each.id === "all" || each.id === "mail").map((each) => {
    const count = each.id === "comments" && unread > 0 ? unread : null;
    return {
      value: each.id,
      label: each.label,
      count,
      ...(count === null ? {} : { accessibilityLabel: `${each.label}, ${count} unread` }),
    };
  });
  return <ViewSwitch options={options} value={tab} onChange={onTab} label="Mail view" style={styles.views} optionTestID={(value) => `mail-tab-${value}`} />;
}

/**
 * "Email me unread comments": the shared ink switch with its words beside it, at the end of the line under the search,
 * the list's own controls, drawn once the comments door says where the reader stands. A setting beside the list,
 * quieter than the tabs.
 */
export function EmailToggle({ email }: { email: CommentEmail }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.emailRow}>
      <Text variant="treeMeta" style={styles.emailWord}>
        Email me unread comments
      </Text>
      <Switch style={{ alignSelf: "center" }} value={email.on} onValueChange={() => email.toggle()} label="Email me unread comments" testID="mail-comment-email" />
    </View>
  );
}

/** Today's views, under Mail: Everything is today's All. */
export function MailPills({ view, owed, onView }: { view: MailView; owed: number; onView: (view: MailView) => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.pills} testID="mail-pills">
      {MAIL_VIEWS.map((each) => {
        const on = view === each.id;
        const label = each.id === "all" ? "Everything" : each.label;
        return (
          <LoopChoice
            key={each.id}
            label={label}
            on={on}
            onPress={() => onView(each.id)}
            accessibilityLabel={each.id === "waiting" ? `Waiting, ${owed} ${owed === 1 ? "conversation" : "conversations"}` : label}
            testID={`mail-view-${each.id}`}
            after={
              each.id === "waiting" && owed > 0 ? (
                <Text variant="treeMeta" style={styles.waitCount} testID="mail-waiting-count">
                  {owed}
                </Text>
              ) : undefined
            }
          />
        );
      })}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    count: { color: colors.text2, fontWeight: "600" },
    emailRow: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: space.x2, paddingHorizontal: space.x3 },
    emailWord: { fontSize: pointerType.label, color: colors.muted },
    // One row under the tabs, as the artboard draws it: 6px apart, 10px inside, so all five fit a 360px list.
    pills: { flexDirection: "row", flexWrap: "wrap", gap: 6, paddingHorizontal: space.x4, paddingTop: space.x3 },
    waitCount: { color: colors.muted },
  });

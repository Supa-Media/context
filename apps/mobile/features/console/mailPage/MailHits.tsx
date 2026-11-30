/**
 * What Agent Mail's search found (Dev2, 2026-11-28: "a way to quickly check and search for specific mail"): the
 * mailboxes whose name holds the words, each with Sent and Received, then the lines, newest first. A line says who sent
 * it to whom and in which conversation; pressing it opens the conversation, or the thread, at that line.
 */

import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { radii, space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { agoLabel } from "../files/mail/model";
import { OwnerFace } from "../files/folderPage/Glyphs";
import { sideName, type Conversation } from "./model";
import { mailQueryOf, mailQueryTitle, mailboxQuery } from "./mailQuery";
import type { FaceOf } from "./useBotFaces";
import type { MailFocus, MailHit } from "./MailThread";

export function MailHits({
  query,
  hits,
  suggested,
  conversations,
  me,
  faceOf,
  focus,
  onPick,
  onQuery,
}: {
  query: string;
  /** Null while the gateway is asked. */
  hits: readonly MailHit[] | null;
  /** Mailboxes whose name holds the words (`suggestedMailboxes`). */
  suggested: readonly string[];
  conversations: readonly Conversation[];
  me: string | undefined;
  faceOf: FaceOf;
  focus: MailFocus | null;
  onPick: (hit: MailHit) => void;
  onQuery: (query: string) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const asked = mailQueryOf(query);
  const title = mailQueryTitle(asked, me);
  const appOf = (name: string) => conversations.find((each) => each.apps?.[name] !== undefined)?.apps?.[name];
  return (
    <View style={styles.list} testID="mail-hits">
      {suggested.length > 0 ? (
        <View style={styles.section} testID="mail-boxes">
          <Text variant="treeMeta" style={styles.sectionTitle}>
            Mailboxes
          </Text>
          {suggested.map((name) => (
            <View key={name} style={styles.box} testID={`mail-box-${name}`}>
              <OwnerFace face={faceOf(name, appOf(name))} size={28} />
              <Text variant="tree" numberOfLines={1} style={[styles.name, styles.grow]}>
                {sideName(name, me)}
              </Text>
              <Pressable onPress={() => onQuery(mailboxQuery("from", name))} accessibilityRole="button" accessibilityLabel={`Mail ${sideName(name, me)} sent`} style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.pick, hovered && styles.pickOn]} testID={`mail-box-${name}-sent`}>
                <Text variant="treeMeta" style={styles.pickWord}>
                  Sent
                </Text>
              </Pressable>
              <Pressable onPress={() => onQuery(mailboxQuery("to", name))} accessibilityRole="button" accessibilityLabel={`Mail sent to ${sideName(name, me)}`} style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.pick, hovered && styles.pickOn]} testID={`mail-box-${name}-received`}>
                <Text variant="treeMeta" style={styles.pickWord}>
                  Received
                </Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      <View style={styles.section}>
        <Text variant="treeMeta" style={styles.sectionTitle} testID="mail-hits-title">
          {title ?? "Messages"}
          {hits !== null && hits.length > 0 ? ` · ${hits.length}${hits.length >= HITS_SHOWN ? "+" : ""}` : ""}
        </Text>
        {hits === null ? (
          <Text variant="treeMeta" style={styles.muted}>
            Searching…
          </Text>
        ) : hits.length === 0 ? (
          <Text variant="treeMeta" style={styles.muted} testID="mail-no-hits">
            {title !== null ? "No mail yet." : `No mail says "${query.trim()}". Try from:name or to:name.`}
          </Text>
        ) : (
          hits.map((hit) => {
            const where = conversations.find((each) => (each.paths ?? [each.path]).includes(hit.path));
            const on = focus?.path === hit.path && focus.at === hit.at;
            const to = hit.to === null || hit.to === "everyone" ? null : sideName(hit.to, me);
            return (
              <Pressable
                key={`${hit.path}|${hit.at}`}
                onPress={() => onPick(hit)}
                accessibilityRole="button"
                style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, (hovered || on) && styles.rowOn]}
                testID={`mail-hit-${hit.path}`}
              >
                <OwnerFace face={faceOf(hit.from, where?.apps?.[hit.from])} size={28} />
                <View style={[styles.rowText, styles.grow]}>
                  <View style={styles.rowTop}>
                    <Text variant="tree" numberOfLines={1} style={[styles.name, styles.grow]}>
                      {`${sideName(hit.from, me)}${to === null ? "" : ` to ${to}`}`}
                    </Text>
                    <Text variant="treeMeta" style={styles.muted}>
                      {agoLabel(hit.at)}
                    </Text>
                  </View>
                  <Text variant="treeMeta" numberOfLines={2} style={styles.words}>
                    {hit.text}
                  </Text>
                  <Text variant="treeMeta" numberOfLines={1} style={styles.muted}>
                    {`${hit.replyTo ? "In a thread · " : ""}${where?.title ?? hit.path}`}
                  </Text>
                </View>
              </Pressable>
            );
          })
        )}
      </View>
    </View>
  );
}

/** Lines the gateway answers at most (`MAIL_HITS_CAP`): at that many, the count says there may be more. */
const HITS_SHOWN = 50;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    list: { paddingHorizontal: space.x4, paddingVertical: space.x2, gap: space.x3 },
    section: { gap: 2 },
    sectionTitle: { color: colors.muted, textTransform: "uppercase", letterSpacing: 0.4, marginVertical: space.x1 },
    box: { flexDirection: "row", alignItems: "center", gap: space.x2, paddingVertical: space.x1 },
    pick: { paddingHorizontal: space.x2, paddingVertical: 2, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line },
    pickOn: { backgroundColor: colors.chrome },
    pickWord: { color: colors.text, fontWeight: "600" },
    row: { flexDirection: "row", alignItems: "flex-start", gap: space.x3, paddingVertical: space.x2, paddingHorizontal: space.x2, marginHorizontal: -space.x2, borderRadius: radii.sm },
    rowOn: { backgroundColor: colors.rowSelected },
    rowText: { gap: 2, minWidth: 0 },
    rowTop: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    grow: { flexGrow: 1, flexShrink: 1 },
    name: { fontWeight: "600" },
    words: { color: colors.text },
    muted: { color: colors.muted },
  });

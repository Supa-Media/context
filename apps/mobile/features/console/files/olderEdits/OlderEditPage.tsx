/** File waiting edits by account. */
import { useEffect, useRef } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { noteColumnWidth } from "../../../app/frame";
import { BackButton } from "../../../design/components/BackButton";
import { Banner } from "../../../design/components/Banner";
import { Button } from "../../../design/components/Button";
import { Dialog, DialogActions } from "../../../design/components/Dialog";
import { PageTitle } from "../../../design/components/PageTitle";
import { PushedPage } from "../../../design/components/PushedPage";
import { StatusWords } from "../../../design/components/StatusWords";
import { Text } from "../../../design/components/Text";
import { fonts, layout, pointerType, radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import type { CheckedEdit } from "./actions";
import type { OlderEditsView } from "./useOlderEditsState";
import {
  CHECK_TITLE,
  COULDNT_DISCARD,
  COULDNT_SEND,
  NOW_BOX,
  SENDING,
  TRY_AGAIN,
  WAITING_BOX,
  discardLabel,
  discardQuestion,
  isDelete,
  noticeOf,
  sendLabel,
  sendQuestion,
  titleOf,
  type Question,
} from "./words";

export function OlderEditPage({ older, compact }: { older: OlderEditsView; compact: boolean }) {
  const look = older.open;
  if (look === null) return null;
  const page = <Page older={older} look={look} compact={compact} />;
  if (!compact) return page;
  return (
    <PushedPage name={titleOf(look)} onBack={older.close} paper testID="older-edit-pushed">
      {page}
    </PushedPage>
  );
}

function Page({ older, look, compact }: { older: OlderEditsView; look: CheckedEdit; compact: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const { busy, failed, asking } = older;
  const waiting = look.edit.kind === "text" ? look.edit.text : null;
  const now = look.now !== null && (waiting !== null || isDelete(look)) ? look.now.text : null;
  const question = asking === null ? null : asking === "send" ? sendQuestion(look) : discardQuestion(look);
  const size = compact ? "lg" : "md";
  const fill = compact ? styles.fill : undefined;
  return (
    <View style={styles.region} testID="older-edit-page">
      <ScrollView style={compact ? styles.scrollPhone : styles.scroll} contentContainerStyle={[styles.page, compact && styles.pagePhone]}>
        <View style={styles.back}>
          <BackButton to="Back" label="Back" onPress={older.close} touch={compact} disabled={busy !== null} alone testID="older-edit-back" />
        </View>
        <PageTitle compact={compact}>{titleOf(look)}</PageTitle>
        <Banner status="waiting" title={CHECK_TITLE} compact={compact}>
          {noticeOf(look)}
        </Banner>
        {waiting === null && now === null ? null : (
          <View style={[styles.boxes, compact && styles.boxesPhone]}>
            {waiting === null ? null : <Words title={WAITING_BOX} text={waiting} compact={compact} testID="older-edit-waiting" />}
            {now === null ? null : <Words title={NOW_BOX} text={now} compact={compact} testID="older-edit-now" />}
          </View>
        )}
      </ScrollView>
      <View style={[styles.foot, compact && styles.footPhone]}>
        <View role="status" aria-live="polite" style={failed === null ? styles.unseen : undefined} testID="older-edit-says">
          {failed !== null ? (
            <StatusWords tone="blocked">{failed === "send" ? COULDNT_SEND : COULDNT_DISCARD}</StatusWords>
          ) : busy === "sending" ? (
            <Text variant="meta">{SENDING}</Text>
          ) : null}
        </View>
        <View style={[styles.actions, compact && styles.actionsPhone]}>
          <Button kind="quiet" size={size} style={fill} label={discardLabel(look)} disabled={busy !== null} onPress={older.pressDiscard} testID="older-edit-discard" />
          <Button
            kind="quiet"
            size={size}
            style={fill}
            label={busy === "sending" ? SENDING : failed === "send" ? TRY_AGAIN : sendLabel(look)}
            disabled={busy !== null}
            onPress={older.pressSend}
            testID="older-edit-send"
          />
        </View>
      </View>
      {question === null ? null : <Ask question={question} onCancel={older.cancel} onConfirm={older.confirm} />}
    </View>
  );
}

function Words({ title, text, compact, testID }: { title: string; text: string; compact: boolean; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={compact ? styles.boxPhone : styles.box}>
      <Text variant="railHead" role="heading" aria-level={2}>
        {title}
      </Text>
      <View style={styles.well}>
        <Text style={styles.reading} selectable testID={testID}>
          {text}
        </Text>
      </View>
    </View>
  );
}

function Ask({ question, onCancel, onConfirm }: { question: Question; onCancel: () => void; onConfirm: () => void }) {
  const cancel = useRef<View>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      (cancel.current as unknown as Partial<HTMLElement> | null)?.querySelector?.<HTMLElement>('[role="button"], button')?.focus();
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Dialog title={question.title} onClose={onCancel} alert testID="older-edit-question">
      <Text variant="paneSub">{question.body}</Text>
      <DialogActions>
        <View ref={cancel} style={CANCEL} collapsable={false}>
          <Button kind="quiet" label="Cancel" onPress={onCancel} testID="older-edit-cancel" />
        </View>
        <Button kind="quiet" tone="danger" label={question.confirm} onPress={onConfirm} testID="older-edit-confirm" />
      </DialogActions>
    </Dialog>
  );
}

const CANCEL = { flexDirection: "row", flexGrow: 1, flexShrink: 1, flexBasis: 0 } as const;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    region: { flex: 1, minHeight: 0, backgroundColor: colors.noteSheet },
    scroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
    scrollPhone: { flex: 1, minHeight: 0 },
    page: { width: "100%", maxWidth: noteColumnWidth + space.x8 * 2, alignSelf: "center", padding: space.x8, gap: space.x4 },
    pagePhone: { paddingHorizontal: layout.readingMargin, paddingTop: space.x2, paddingBottom: space.x6 },
    back: { alignItems: "flex-start" },
    boxes: { flexDirection: "row", alignItems: "flex-start", gap: space.x3 },
    boxesPhone: { flexDirection: "column", alignItems: "stretch" },
    box: { flex: 1, minWidth: 0, gap: space.x1 },
    boxPhone: { gap: space.x1 },
    well: {
      paddingVertical: space.x3,
      paddingHorizontal: space.x4,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.control,
      backgroundColor: colors.surface2,
    },
    reading: { fontFamily: fonts.body, fontSize: pointerType.body, lineHeight: 24, color: colors.text },
    foot: {
      width: "100%",
      maxWidth: noteColumnWidth + space.x8 * 2,
      alignSelf: "center",
      paddingHorizontal: space.x8,
      paddingVertical: space.x4,
      gap: space.x2,
    },
    footPhone: { paddingHorizontal: layout.readingMargin, paddingVertical: space.x3, borderTopWidth: 1, borderTopColor: colors.line },
    actions: { flexDirection: "row", gap: space.x2 },
    actionsPhone: { gap: space.x3 },
    fill: { flexGrow: 1, flexShrink: 1, flexBasis: 0 },
    unseen: { position: "absolute", width: 1, height: 1, overflow: "hidden" },
  });

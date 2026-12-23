import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { noteColumnWidth } from "../../app/frame";
import { writeClipboard } from "../../design/clipboard";
import { layout, space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { PaperContext, RowButton, SettingsGroup, SettingsPage, SettingsRow } from "../settings/rows/SettingsRow";
import { ActivityRows } from "./ActivityRows";
import { ACTIVITY_PATH, emptyValue, repairPrompt, strayRows, type ActivityView } from "./activity";

/**
 * `activity.md`, opened.
 *
 * The console's file tree lists it like any other note, a tab holds it like
 * any other note, and a link to it is a link to a note — because it **is** a
 * note, in the customer's own bucket, in Markdown. What this replaces is only
 * the editor: a list of dated lines is a thing to read rather than a thing to
 * type into, and the raw file's machine comments are noise to everybody except
 * the parser.
 *
 * ## Why a viewer rather than a page of its own
 *
 * The alternative was a route — `/console/@name/activity` — and it was built
 * and thrown away. A route makes activity a *place*, which is what the meeting
 * that asked for this explicitly did not ask for; worse, it makes the file and
 * the screen two different things, so a person who opens `activity.md` in the
 * tree lands in a text editor full of HTML comments and wonders which one is
 * real. This way there is one answer: the file is real, and this is how the
 * console draws it. `isDrawingPath` is the same trade for `.excalidraw`.
 *
 * The row at the foot says so out loud, because a rendering that hides what
 * it is rendering is how a product ends up owning somebody's data by accident.
 *
 * ## The column is the note's column
 *
 * `noteColumnWidth` and `layout.pagePadX`, centred — the same measure and the
 * same gutters `LiveEditor` spends in CSS and `noteGutterFor` describes. Not a
 * resemblance: pressing the pencil here swaps this list for that editor over
 * the same file, and a page that drew its own column would jump sideways at
 * the press.
 */
export function ActivityPage({
  activity,
  onOpen,
  shared,
  now,
  source,
}: {
  activity: ActivityView;
  onOpen: (path: string) => void;
  /** Whether anybody else is in this context — it changes the empty state. */
  shared: boolean;
  now: number;
  /**
   * The file as stored, for the one question the entries cannot answer: has
   * somebody edited a row so that it is no longer a row? See `strayRows`.
   */
  source?: string;
}) {
  const styles = useThemedStyles(sheet);
  const [copied, setCopied] = useState(false);
  /*
    Counted from the file in hand rather than from the entries: the whole point
    is the rows that are *in the file* and did not become entries. Memoised
    because this walks every line of a file that may reach 400 entries. A member
    never gets here with anything in `source` — they cannot read the file, only
    the rendering — so the empty string is the ordinary case and answers zero.
  */
  const stray = useMemo(() => strayRows(source ?? ""), [source]);
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <View style={styles.column}>
        <PaperContext.Provider value="noteSheet">
          <SettingsPage title="Activity" titleTestID="activity-title">
            <ActivityRows entries={activity.entries} now={now} me={activity.me} empty={emptyValue(shared)} onOpen={onOpen} />
            <SettingsGroup>
              {stray > 0 ? (
                /*
                SOMEBODY EDITED THE MACHINE'S HALF, AND IS TOLD RATHER THAN STOPPED.

                These lines are still in the file; what they are not is rows,
                because the `<!--ctx …-->` copy is what a row is read from, and
                the region they sit in is rebuilt on the next change. Saying
                nothing is how a person edits a file, watches rows disappear,
                and concludes the product ate them.

                A button that swept them up is the wrong answer: a one-press
                "fix" that deletes what somebody typed is the product taking
                the file back. So it hands over the words to ask an AI client
                for, and the person decides.
              */
                <SettingsRow
                  icon="pencil"
                  title={stray === 1 ? "1 line here can't be read" : `${stray} lines here can't be read`}
                  value={`${stray === 1 ? "Its comment is" : "Their comments are"} gone, so the next change drops ${stray === 1 ? "it" : "them"}. Your AI app can put ${stray === 1 ? "it" : "them"} back`}
                  wrap
                  testID="activity-stray"
                  control={
                    <RowButton
                      label={copied ? "Copied" : "Copy fix"}
                      accessibilityLabel="Copy a prompt for your AI app"
                      onPress={() => {
                        void writeClipboard(repairPrompt()).then((ok) => setCopied(ok));
                      }}
                      testID="activity-stray-copy"
                    />
                  }
                />
              ) : null}
              <SettingsRow icon="note" title="This page is a note too" value={`${ACTIVITY_PATH}, in your own storage`} />
            </SettingsGroup>
          </SettingsPage>
        </PaperContext.Provider>
      </View>
    </ScrollView>
  );
}

const sheet = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.noteSheet },
    /*
      `alignItems` on the container and the measure on a child inside it, rather
      than `alignSelf` on the container itself: a vertical `ScrollView`'s
      content container is its own flex parent, and `alignSelf` there is the
      arrangement that draws centred on web and hard left on native. This one
      is the same on both.
    */
    content: {
      alignItems: "center",
      paddingHorizontal: layout.pagePadX,
      paddingTop: space.x8,
      paddingBottom: space.x8,
      width: "100%",
    },
    /** The note's measure, so the pencil does not move the text sideways. */
    column: { width: "100%", maxWidth: noteColumnWidth },
  });

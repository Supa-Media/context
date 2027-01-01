import { StyleSheet, View } from "react-native";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { space } from "../../../../design/tokens";
import { HolderFace } from "../HolderFace";
import type { OrgHolder, OrgLoad } from "../model";
import { useOrg } from "../orgUi";
import { counted, waitedWords } from "../readingWords";
import { Group } from "./panelParts";

const FACE = 24;

/** What waits on whoever holds the position: how many asks and for how long, beside what is usual here. One pile for all the positions they hold. */
export function WaitingOn({ holder, load }: { holder: OrgHolder; load: OrgLoad }) {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  // The line ends at the longest pile here, so the same face is as far along on every panel.
  const most = Math.max(ui.usual * 2, 4, ...[...ui.load.values()].map((each) => each.open));
  const share = (n: number) => `${Math.min(1, n / most) * 100}%` as const;
  return (
    <Group title={`Waiting on ${holder.name}`} testID="org-waiting-on">
      <Text variant="paneSub" style={styles.words}>
        {load.open === 0 ? (
          "Nothing is waiting."
        ) : (
          <>
            <Text variant="paneSub" style={styles.count}>{counted(load.open, "ask")}</Text>
            {`${load.oldestAt === null ? "." : `, the oldest for ${waitedWords(load.oldestAt, ui.now)}.`} The usual is ${ui.usual}.`}
          </>
        )}
      </Text>
      <View style={styles.gauge} aria-hidden>
        <View style={styles.line} />
        <View style={styles.track}>
          <View style={[styles.usual, { left: share(ui.usual) }]} />
          <View style={[styles.face, { left: share(load.open) }]}><HolderFace holder={holder} size={FACE} /></View>
        </View>
      </View>
      <Text variant="paneSub" style={styles.quiet}>{`Answered ${load.closed7d.toLocaleString("en-US")} in 7 days.`}</Text>
    </Group>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    words: { color: colors.text },
    count: { color: colors.text, fontWeight: "600" },
    quiet: { color: colors.muted },
    gauge: { height: FACE, marginTop: space.x2, marginBottom: space.x1 },
    line: { position: "absolute", left: 0, right: 0, top: FACE / 2, borderTopWidth: 1.5, borderTopColor: colors.lineStrong },
    // Half a face in from either end, so one at the very end still stands on the line.
    track: { position: "absolute", left: FACE / 2, right: FACE / 2, top: 0, bottom: 0 },
    usual: { position: "absolute", top: space.x1, height: FACE - space.x2, borderLeftWidth: 1.5, borderLeftColor: colors.text2, borderStyle: "dashed" },
    face: { position: "absolute", top: 0, marginLeft: -FACE / 2 },
  });

/** What a message carries besides words: its pictures, drawn, and its files, to save. */

import { useContext, useState } from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import type { AttachedFile } from "@context/shared/src/noteFiles.cjs";
import { radii, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { saveBlob } from "../../../../tex/chat/appChatFiles";
import { TexChatFileChip } from "../../../../tex/chat/TexChatFileChip";
import { onPhone } from "../data/attachments";
import { FilesContext, NoteContext } from "./filesPort";
import { useMailLook } from "./look";
import { Pictures } from "./PictureShow";
import { openFile, shownOf } from "./shown";
import { usePicture } from "./usePicture";

export function AttachedFiles({ files }: { files: readonly AttachedFile[] }) {
  return (
    <View style={FIXED.rows}>
      {[files.filter((file) => file.picture), files.filter((file) => !file.picture)].map((row, i) =>
        row.length === 0 ? null : (
          <View key={i} style={FIXED.row}>
            {row.map((file) => (file.picture ? <Picture key={file.leaf} file={file} alone={row.length === 1} /> : <Doc key={file.leaf} file={file} />))}
          </View>
        ),
      )}
    </View>
  );
}

/**
 * A picture keeps its height from the start, and one of several its width too, so nothing around it moves when it
 * lands. All of it is drawn, and pressing it opens it full size over the page.
 */
function Picture({ file, alone }: { file: AttachedFile; alone: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const port = useContext(FilesContext);
  const note = useContext(NoteContext);
  const { open, kept } = useContext(Pictures);
  const { read, failed, retry } = usePicture(shownOf(file, port, note), kept);
  if (failed) return <TexChatFileChip testID="agent-mail-picture-failed" name={file.name} detail="Didn’t load. Try again" pressLabel={`${file.name} didn’t load. Try again`} onPress={retry} />;
  const size = read?.size ?? { width: 4, height: 3 };
  const ratio = size.width / size.height;
  const box = alone ? { height: ALONE.height, width: Math.min(ALONE.most, Math.max(ALONE.least, ALONE.height * ratio)) } : { height: 140, width: look.compact ? 124 : 200 };
  return (
    <Pressable
      onPress={() => open(file.leaf)}
      disabled={read === null}
      role="button"
      accessibilityLabel={`${file.name}, ${read === null ? "loading" : "open full size"}`}
      aria-haspopup="dialog"
      style={[alone && read !== null ? FIXED.slot : styles.picture, box]}
      testID="agent-mail-picture"
    >
      {read === null ? null : alone ? (
        // Its edge is its own, and it fills it: a wide one takes less than the height kept for it, and no box is drawn round the rest.
        <View style={[styles.picture, FIXED.itself, { aspectRatio: ratio }]}>
          <Image source={{ uri: read.url }} accessibilityIgnoresInvertColors resizeMode={read.size === null || ratio < ALONE.least / ALONE.height ? "contain" : "cover"} style={FIXED.fill} />
        </View>
      ) : (
        <Image source={{ uri: read.url }} accessibilityIgnoresInvertColors resizeMode="contain" style={FIXED.fill} />
      )}
    </Pressable>
  );
}
const ALONE = { height: 180, least: 64, most: 420 };

function Doc({ file }: { file: AttachedFile }) {
  const port = useContext(FilesContext);
  const note = useContext(NoteContext);
  const [say, setSay] = useState<string | undefined>(undefined);
  const save = async () => {
    setSay("Opening");
    const held = await openFile(port, note, file.leaf);
    setSay(held === null ? "Didn’t open. Try again" : !onPhone(held) && saveBlob(held, file.name) ? undefined : "Open it on a computer");
  };
  return <TexChatFileChip testID="agent-mail-file" name={file.name} detail={say} pressLabel={`Save ${file.name}${say === undefined ? "" : `. ${say}`}`} onPress={() => void save()} />;
}

const FIXED = StyleSheet.create({
  rows: { gap: space.x2 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, maxWidth: "100%" },
  slot: { maxWidth: "100%", justifyContent: "center" },
  itself: { width: "100%", maxHeight: "100%" },
  fill: { width: "100%", height: "100%" },
});
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    picture: { maxWidth: "100%", overflow: "hidden", borderRadius: radii.card, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface3 },
  });

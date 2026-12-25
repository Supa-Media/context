/** What a message carries besides words: its pictures, drawn, and its files, to save. */

import { useContext, useEffect, useState } from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import type { AttachedFile } from "@context/shared/src/noteFiles.cjs";
import { radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { saveBlob } from "../../../tex/chat/appChatFiles";
import { TexChatFileChip } from "../../../tex/chat/TexChatFileChip";
import { heldHere, onPhone, type FilesPort, type Held } from "../data/attachments";
import { drawable } from "./drawable";
import { FilesContext, NoteContext } from "./filesPort";
import { PictureView, type Size } from "./PictureView";

const open = async (port: FilesPort | null, note: string | null, leaf: string): Promise<Held | null> => heldHere(leaf) ?? (port === null || !note ? null : await port.read(note, leaf).catch(() => null));

export function AttachedFiles({ files }: { files: readonly AttachedFile[] }) {
  return (
    <View style={FIXED.rows}>
      {[files.filter((file) => file.picture), files.filter((file) => !file.picture)].map((row, i) =>
        row.length === 0 ? null : (
          <View key={i} style={FIXED.row}>
            {row.map((file) => (file.picture ? <Picture key={file.leaf} file={file} /> : <Doc key={file.leaf} file={file} />))}
          </View>
        ),
      )}
    </View>
  );
}

/** A picture's own size. The web's load event no longer names its image by the time it is handed on. */
const sizeOf = (uri: string) => new Promise<Size | null>((done) => Image.getSize(uri, (width, height) => done(width > 0 && height > 0 ? { width, height } : null), () => done(null)));

/** A picture keeps its height from the start, so nothing around it moves when it lands. Pressing it opens it full size over the page. */
function Picture({ file }: { file: AttachedFile }) {
  const styles = useThemedStyles(makeStyles);
  const port = useContext(FilesContext);
  const note = useContext(NoteContext);
  const [url, setUrl] = useState<string | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);
  const [full, setFull] = useState(false);
  useEffect(() => {
    let here = true;
    void open(port, note, file.leaf).then(async (held) => {
      const drawn = held === null ? null : await drawable(held).catch(() => null);
      const its = drawn === null ? null : await sizeOf(drawn);
      if (!here) return;
      setSize(its);
      setUrl(drawn);
      setFailed(drawn === null);
    });
    return () => {
      here = false;
    };
  }, [port, note, file.leaf, asked]);
  if (failed) return <TexChatFileChip testID="agent-mail-picture-failed" name={file.name} detail="Didn’t load. Try again" pressLabel={`${file.name} didn’t load. Try again`} onPress={() => (setFailed(false), setAsked(asked + 1))} />;
  const ratio = size === null ? 4 / 3 : size.width / size.height;
  return (
    <>
      <Pressable
        onPress={() => setFull(true)}
        disabled={url === null}
        role="button"
        accessibilityLabel={`${file.name}, ${url === null ? "loading" : "open full size"}`}
        aria-haspopup="dialog"
        style={[styles.picture, { width: Math.min(240, Math.max(96, 180 * ratio)) }]}
        testID="agent-mail-picture"
      >
        {url === null ? null : <Image source={{ uri: url }} accessibilityIgnoresInvertColors resizeMode="cover" style={FIXED.fill} />}
      </Pressable>
      {full && url !== null ? <PictureView url={url} name={file.name} size={size} onClose={() => setFull(false)} /> : null}
    </>
  );
}

function Doc({ file }: { file: AttachedFile }) {
  const port = useContext(FilesContext);
  const note = useContext(NoteContext);
  const [say, setSay] = useState<string | undefined>(undefined);
  const save = async () => {
    setSay("Opening");
    const held = await open(port, note, file.leaf);
    setSay(held === null ? "Didn’t open. Try again" : !onPhone(held) && saveBlob(held, file.name) ? undefined : "Open it on a computer");
  };
  return <TexChatFileChip testID="agent-mail-file" name={file.name} detail={say} pressLabel={`Save ${file.name}${say === undefined ? "" : `. ${say}`}`} onPress={() => void save()} />;
}

const FIXED = StyleSheet.create({
  rows: { gap: space.x2 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, maxWidth: "100%" },
  fill: { width: "100%", height: "100%" },
});
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    picture: { height: 180, maxWidth: "100%", overflow: "hidden", borderRadius: radii.card, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface3 },
  });

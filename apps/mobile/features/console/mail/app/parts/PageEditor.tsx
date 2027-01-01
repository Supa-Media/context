/** The app's own note editor, as a page body: whoever holds the note passes what the editor takes. */

import { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { NoteEditor } from "../../../files/NoteEditor";
import type { NoteEditorProps } from "../../../files/noteEditor/props";
import type { PageHead } from "../ports";
import { commentIn } from "./pageComment";

export function PageEditor({ editor, title, onHead }: { editor: NoteEditorProps; title?: string; onHead: (head: PageHead) => void }) {
  const host = useRef<View>(null);
  const mayComment = editor.commenter != null;
  useEffect(() => {
    const comment = mayComment ? commentIn(host.current) : undefined;
    onHead({ ...(title === undefined ? {} : { title }), ...(comment === undefined ? {} : { comment }) });
  }, [mayComment, title, onHead]);
  return (
    <View ref={host} style={styles.host}>
      <NoteEditor {...editor} />
    </View>
  );
}

const styles = StyleSheet.create({ host: { flex: 1, minHeight: 0 } });

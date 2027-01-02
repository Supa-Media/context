/** The app's own note editor, as a page body: whoever holds the note passes what the editor takes. */

import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { NoteEditor } from "@context/mail/host/editor";
import type { NoteEditorProps } from "@context/mail/host/notes";
import type { PageHead } from "../ports";
import { commentIn } from "./pageComment";

// The room and comment state go back to the editor exactly as the host supplied them.
interface PageBody {
  render(props: NoteEditorProps): ReactNode;
}
const renderPage: PageBody["render"] = (props: NoteEditorProps & Pick<ComponentProps<typeof NoteEditor>, "presence" | "texInNote">) => <NoteEditor {...props} />;

export function PageEditor({ editor, title, onHead }: { editor: NoteEditorProps; title?: string; onHead: (head: PageHead) => void }) {
  const host = useRef<View>(null);
  const mayComment = editor.commenter != null;
  useEffect(() => {
    const comment = mayComment ? commentIn(host.current) : undefined;
    onHead({ ...(title === undefined ? {} : { title }), ...(comment === undefined ? {} : { comment }) });
  }, [mayComment, title, onHead]);
  return (
    <View ref={host} style={styles.host}>
      {renderPage(editor)}
    </View>
  );
}

const styles = StyleSheet.create({ host: { flex: 1, minHeight: 0 } });

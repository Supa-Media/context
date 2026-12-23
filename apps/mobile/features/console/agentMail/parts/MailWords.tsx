/** A message's words: the chat's own safe Markdown (`chatBlocks`), at the page's reading size, and what it quotes. */

import { Linking, StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { fonts, radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { chatBlocks, type ChatInline } from "../../../tex/chat/appChatMarkdown";
import { quoteParts } from "../data/compose";
import { useMailLook } from "./look";

/** A page a message links to. */
export interface PageLink {
  href: string;
  path: string;
  title: string;
}

export function MailWords({ text, onOpenPage }: { text: string; onOpenPage: (page: PageLink) => void }) {
  const styles = useThemedStyles(makeStyles);
  const parts = quoteParts(text);
  if (!parts.some((part) => part.quote)) return <Words text={text} onOpenPage={onOpenPage} />;
  return (
    <View style={styles.stack}>
      {parts.map((part, i) =>
        part.quote ? (
          <View key={i} role={"blockquote" as never} style={styles.quote} testID="agent-mail-quoted">
            <Words text={part.text} onOpenPage={onOpenPage} quoted />
          </View>
        ) : (
          <Words key={i} text={part.text} onOpenPage={onOpenPage} />
        ),
      )}
    </View>
  );
}

function Words({ text, onOpenPage, quoted = false }: { text: string; onOpenPage: (page: PageLink) => void; quoted?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const size = { fontSize: look.body, lineHeight: look.bodyLine, ...(quoted ? QUOTED : {}) };
  const runs = (content: ChatInline[]) => content.map((run, i) => <Run key={i} run={run} size={size} styles={styles} onOpenPage={onOpenPage} />);
  return (
    <View style={styles.stack}>
      {chatBlocks(text).map((block, i) => {
        if (block.kind === "bullet" || block.kind === "ordered") {
          return (
            <View key={i} style={styles.list}>
              {block.items.map((item, n) => (
                <View key={n} style={styles.item}>
                  <Text style={[styles.words, size, styles.marker]}>{block.kind === "bullet" ? "•" : `${n + 1}.`}</Text>
                  <Text style={[styles.words, size, styles.itemWords]} selectable>
                    {runs(item)}
                  </Text>
                </View>
              ))}
            </View>
          );
        }
        if (block.kind === "notecard") {
          return (
            <Text key={i} style={[styles.words, size]} selectable>
              {runs([{ kind: "note", text: block.title, href: block.href, path: block.path, url: block.url }])}
            </Text>
          );
        }
        return (
          <Text key={i} style={[styles.words, size, block.kind === "heading" && styles.strong]} selectable>
            {runs(block.content)}
          </Text>
        );
      })}
    </View>
  );
}

function Run({ run, size, styles, onOpenPage }: { run: ChatInline; size: { fontSize: number; lineHeight: number; fontStyle?: "italic" }; styles: ReturnType<typeof makeStyles>; onOpenPage: (page: PageLink) => void }) {
  if (run.kind === "code") return <Text style={[styles.code, size]}>{run.text}</Text>;
  const marks = [run.strong === true && styles.strong, run.em === true && styles.em];
  if (run.kind === "text") return <Text style={[styles.words, size, marks]}>{run.text}</Text>;
  const press = run.kind === "note" ? () => onOpenPage({ href: run.href, path: run.path, title: run.text }) : () => void Linking.openURL(run.href);
  return (
    <Text
      role="link"
      onPress={press}
      {...({ onKeyDown: (event: { key: string }) => (event.key === "Enter" ? press() : undefined) } as object)}
      style={[size, styles.link, marks]}
      testID={run.kind === "note" ? "agent-mail-page-link" : undefined}
    >
      {run.text}
    </Text>
  );
}

const QUOTED = { fontStyle: "italic" } as const;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    stack: { gap: space.x3 },
    // The note's own quote: a 2px ink bar, italic, 85% ink (UI guide, 12).
    quote: { borderLeftWidth: 2, borderLeftColor: colors.text, paddingLeft: space.x3, opacity: 0.85 },
    words: { color: colors.text },
    strong: { fontWeight: "600" },
    em: { fontStyle: "italic" },
    link: { color: colors.noteLink },
    code: { fontFamily: fonts.mono, color: colors.text, backgroundColor: colors.surface3, borderRadius: radii.sm },
    list: { gap: 6 },
    item: { flexDirection: "row", gap: space.x2 },
    marker: { minWidth: 12, color: colors.muted },
    itemWords: { flex: 1 },
  });

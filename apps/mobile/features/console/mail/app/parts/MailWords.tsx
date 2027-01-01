/** A message's words: the chat's own safe Markdown (`chatBlocks`), at the page's reading size, and what it quotes. */

import { Linking, Platform, StyleSheet, View, type GestureResponderEvent } from "react-native";
import { Text } from "../../../../design/components/Text";
import { fonts, radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { chatBlocks, type ChatInline } from "../../../../tex/chat/appChatMarkdown";
import type { MailAddress } from "../../page/mailAddress";
import { quoteParts } from "../data/compose";
import { useNoteLinks } from "../data/noteLinks";
import { useMailLook } from "./look";

/** A page a message links to. */
export interface PageLink {
  href: string;
  path: string;
  title: string;
  /** The workspace it is in, where that isn't the one whose mail this is. */
  workspace?: string;
  sheetRow?: string;
  /** The comment the link names, opened with the page. */
  comment?: string;
  /** Set for a link to a chat, which opens as itself and not as a page. */
  address?: MailAddress;
}

export function MailWords({ text, quiet = false, onOpenPage }: { text: string; /** Said by the app of the topic, not by anyone in it: small and muted. */ quiet?: boolean; onOpenPage: (page: PageLink) => void }) {
  const styles = useThemedStyles(makeStyles);
  const parts = quoteParts(text);
  if (!parts.some((part) => part.quote)) return <Words text={text} quiet={quiet} onOpenPage={onOpenPage} />;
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

function Words({ text, onOpenPage, quoted = false, quiet = false }: { text: string; onOpenPage: (page: PageLink) => void; quoted?: boolean; quiet?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const colors = useColors();
  const links = useNoteLinks();
  const size = { fontSize: quiet ? look.meta : look.body, lineHeight: quiet ? 18 : look.bodyLine, ...(quoted ? QUOTED : {}), ...(quiet ? { color: colors.muted } : {}) };
  const runs = (content: ChatInline[]) => content.map((run, i) => <Run key={i} run={run} size={size} styles={styles} onOpenPage={onOpenPage} />);
  return (
    <View style={styles.stack}>
      {chatBlocks(links?.link(text) ?? text).map((block, i) => {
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

function Run({ run, size, styles, onOpenPage }: { run: ChatInline; size: { fontSize: number; lineHeight: number; fontStyle?: "italic"; color?: string }; styles: ReturnType<typeof makeStyles>; onOpenPage: (page: PageLink) => void }) {
  const links = useNoteLinks();
  if (run.kind === "code") return <Text style={[styles.code, size]}>{run.text}</Text>;
  const marks = [run.strong === true && styles.strong, run.em === true && styles.em];
  if (run.kind === "text") return <Text style={[styles.words, size, marks]}>{run.text}</Text>;
  const written = run.kind === "note" ? run.url : run.href;
  const page = links === null ? (run.kind === "note" ? { href: run.href, path: run.path, title: run.text } : null) : links.read(written);
  // An address written out is shown as the page's name.
  const words = page !== null && run.text === written ? page.title : run.text;
  const press = (event: GestureResponderEvent) => {
    if (page === null && WEB) return;
    // A press for a new tab is the browser's own.
    const { metaKey, ctrlKey, shiftKey, altKey } = event.nativeEvent as unknown as Partial<MouseEvent>;
    if (metaKey === true || ctrlKey === true || shiftKey === true || altKey === true) return;
    event.preventDefault();
    if (page === null) void Linking.openURL(written);
    else onOpenPage({ ...page, title: words });
  };
  return (
    <Text
      role="link"
      onPress={press}
      {...(WEB ? ({ href: written, hrefAttrs: { target: "_blank", rel: "noopener noreferrer" } } as object) : {})}
      style={[size, styles.link, marks]}
      testID={page !== null ? "agent-mail-page-link" : undefined}
    >
      {words}
    </Text>
  );
}

/** A browser follows a link itself: its status bar, its menu, and a new tab by any press that asks for one. */
const WEB = Platform.OS === "web";
const QUOTED = { fontStyle: "italic" } as const;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    stack: { gap: space.x2 },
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

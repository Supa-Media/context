/**
 * A shared note, drawn as a document.
 *
 * Takes the blocks `markdown.ts` produced and renders them with React Native
 * primitives — `Text` and `View`, nothing that interprets markup. That is the
 * point rather than a limitation: this is **somebody else's note**, and the
 * parser has already decided what each run of text is. Nothing here can turn a
 * string into markup, because nothing here is given the chance to.
 *
 * Links are the one interactive element, and `safeHref` has already rejected
 * every scheme but http(s), mailto and tel. A rejected one arrived as plain
 * text and is not tappable at all.
 */

import { createContext, useContext, type ReactNode } from "react";
import { Image, Linking, Text as RNText, StyleSheet, View } from "react-native";
import { spotifyPlayerLink } from "@context/shared/src/siteDesign/spotify";
import { Button } from "../design/components/Button";
import { TextLink } from "../design/components/TextLink";
import { Text } from "../design/components/Text";
import { fonts, leading, pointerType as t, radii } from "../design/tokens";
import { useThemedStyles, type Colors } from "../design/theme";
import type { EmojiPictures } from "./emojiPictures";
import { ImageRow, Pictures } from "./ImageRow";
import type { Block, Inline } from "./markdown";
import { NO_PUBLISHED_IMAGES, type PublishedImages } from "./publishedImages";
import { SITE_HEADING_SIZE, SITE_WIDE_HEADING_SIZE, makeSiteStyles, makeSiteWideStyles } from "./siteLook";

/**
 * Which voice the document is drawn in: `note` for a shared note, `site` for a
 * page on a published website — larger body type and serif headings, the one
 * face the public site adds. Same blocks, same safety rules; only styles differ.
 */
/** `siteWide` is the site look on a desktop-width screen. */
export type NoteLook = "note" | "site" | "siteWide";

const Look = createContext<NoteLook>("note");

/**
 * Where a link to a page on the same site goes — see `sitePathHref`. Only the
 * website page supplies one; without it such a link is drawn as its words.
 */
const SiteLink = createContext<((href: string) => void) | null>(null);

/**
 * The workspace emoji the page carries (`emojiPictures.ts`). A `:name:` with
 * no picture here is drawn as its words, as it would be anywhere else.
 */
const Emoji = createContext<EmojiPictures>({});

function useBodyStyles() {
  const note = useThemedStyles(makeStyles);
  const site = useThemedStyles(makeSiteStyles);
  const wide = useThemedStyles(makeSiteWideStyles);
  const look = useContext(Look);
  if (look === "note") return note;
  return look === "site" ? { ...note, ...site } : { ...note, ...site, ...wide };
}

/**
 * `renderCode` — the one place this renderer hands a block to somebody else.
 *
 * It exists for the form fence, which a *collect* link draws as a form you can
 * fill in rather than as the block's source. Deliberately a hook and not a
 * `case "form"` here: this file's rule is that nothing in it can turn a string
 * into markup, and that stays true when the only escape hatch is a function
 * the caller passed in, for one block kind, returning `null` to fall through
 * to the ordinary code block.
 *
 * Every caller that does not pass one renders exactly what it rendered before.
 */
const NO_EMOJI: EmojiPictures = {};

export function NoteBody({
  blocks,
  renderCode,
  look = "note",
  onSiteLink,
  emoji = NO_EMOJI,
  images = NO_PUBLISHED_IMAGES,
}: {
  blocks: readonly Block[];
  renderCode?: (block: { text: string; language?: string }) => ReactNode | null;
  look?: NoteLook;
  onSiteLink?: (href: string) => void;
  emoji?: EmojiPictures;
  /** The pasted pictures a published page carries (`publishedImages.ts`). */
  images?: PublishedImages;
}) {
  return (
    <Look.Provider value={look}>
      <SiteLink.Provider value={onSiteLink ?? null}>
        <Emoji.Provider value={emoji}>
          <Pictures.Provider value={images}>
            <Blocks blocks={blocks} renderCode={renderCode} />
          </Pictures.Provider>
        </Emoji.Provider>
      </SiteLink.Provider>
    </Look.Provider>
  );
}

function Blocks({
  blocks,
  renderCode,
}: {
  blocks: readonly Block[];
  renderCode?: (block: { text: string; language?: string }) => ReactNode | null;
}) {
  const styles = useBodyStyles();
  return (
    <View style={styles.body}>
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} renderCode={renderCode} />
      ))}
    </View>
  );
}

function BlockView({
  block,
  renderCode,
}: {
  block: Block;
  renderCode?: (block: { text: string; language?: string }) => ReactNode | null;
}) {
  const styles = useBodyStyles();
  const look = useContext(Look);
  const siteLink = useContext(SiteLink);
  if (block.kind === "code" && renderCode !== undefined) {
    const replaced = renderCode(block);
    if (replaced !== null && replaced !== undefined) return <>{replaced}</>;
  }
  switch (block.kind) {
    case "heading":
      return (
        <Text
          variant="paneTitle"
          role="heading"
          aria-level={block.level}
          style={[styles.heading, headingStyle(block.level, look), block.level === 6 && styles.lastHeading]}
        >
          <Runs runs={block.content} />
        </Text>
      );

    case "paragraph":
      if (isButtonRow(block.content, siteLink !== null)) return <ButtonRow runs={block.content} />;
      return (
        <Text variant="body" style={styles.paragraph}>
          <Runs runs={block.content} />
        </Text>
      );

    case "bullet":
      return (
        <View style={styles.list}>
          {block.items.map((item, index) => (
            <View key={index} style={styles.item}>
              <Text variant="body" style={styles.marker}>
                •
              </Text>
              <Text variant="body" style={styles.itemText}>
                <Runs runs={item} />
              </Text>
            </View>
          ))}
        </View>
      );

    case "ordered":
      return (
        <View style={styles.list}>
          {block.items.map((item, index) => (
            <View key={index} style={styles.item}>
              <Text variant="body" style={styles.marker}>
                {index + 1}.
              </Text>
              <Text variant="body" style={styles.itemText}>
                <Runs runs={item} />
              </Text>
            </View>
          ))}
        </View>
      );

    case "quote":
      return (
        <View style={styles.quote}>
          <Text variant="body" style={styles.quoteText}>
            <Runs runs={block.content} />
          </Text>
        </View>
      );

    case "code":
      return (
        <View style={styles.code}>
          {/* `selectable` because a shared note's code is usually the reason
              it was shared, and a reader who cannot copy it has to retype it. */}
          <Text variant="code" selectable style={styles.codeText}>
            {block.text}
          </Text>
        </View>
      );

    case "rule":
      return <View style={styles.rule} />;

    case "player":
      return (
        <Text variant="body" style={styles.paragraph}>
          <Runs runs={[{ kind: "link", text: "Open in Spotify", href: spotifyPlayerLink(block.player) }]} />
        </Text>
      );

    case "images":
      return <ImageRow images={block.images} align={block.align} />;

    case "table":
      return (
        <View style={styles.table}>
          <View style={[styles.row, styles.headRow]}>
            {block.header.map((cell, index) => (
              <Text key={index} variant="body" style={[styles.cell, styles.cellFace, styles.headCell]}>
                <Runs runs={cell} />
              </Text>
            ))}
          </View>
          {block.rows.map((row, rowIndex) => (
            <View key={rowIndex} style={styles.row}>
              {row.map((cell, index) => (
                <Text key={index} variant="body" style={[styles.cell, styles.cellFace]}>
                  <Runs runs={cell} />
                </Text>
              ))}
            </View>
          ))}
        </View>
      );
  }
}

/*
 * Runs are bare `Text`, not the body variant: a nested variant carries its own
 * size and face, which pinned every run in a heading to body size — a heading
 * of plain words drew at 16 whatever its level. Bare, a run inherits the
 * block's type and adds only its own emphasis.
 */
function Runs({ runs }: { runs: readonly Inline[] }) {
  const styles = useBodyStyles();
  const siteLink = useContext(SiteLink);
  const pictures = useContext(Emoji);
  return (
    <>
      {runs.map((run, index) => {
        switch (run.kind) {
          case "strong":
            return (
              <RNText key={index} style={styles.strong}>
                {run.text}
              </RNText>
            );
          case "em":
            return (
              <RNText key={index} style={styles.em}>
                {run.text}
              </RNText>
            );
          case "strike":
            return (
              <RNText key={index} style={styles.strike}>
                {run.text}
              </RNText>
            );
          case "mark":
            return (
              <RNText key={index} style={styles.mark}>
                {run.text}
              </RNText>
            );
          case "underline":
            return (
              <RNText key={index} style={styles.underline}>
                {run.text}
              </RNText>
            );
          case "code":
            return (
              <RNText key={index} style={styles.inlineCode}>
                {run.text}
              </RNText>
            );
          case "emoji": {
            const picture = pictures[run.name];
            if (picture === undefined) return <RNText key={index}>{run.text}</RNText>;
            // Inside the line of text, the height of its capitals: an Image in
            // a Text is drawn inline on both platforms.
            return (
              <Image
                key={index}
                source={{ uri: picture }}
                style={styles.emoji}
                resizeMode="contain"
                accessibilityLabel={run.text}
              />
            );
          }
          case "kbd":
            return (
              <RNText key={index} style={styles.kbd}>
                {run.text}
              </RNText>
            );
          case "button":
          case "link": {
            const onPage = run.href.startsWith("/");
            if (onPage && siteLink === null) {
              return <RNText key={index}>{run.text}</RNText>;
            }
            return (
              <RNText
                key={index}
                style={styles.link}
                accessibilityRole="link"
                // `openURL` rather than an anchor: the href was vetted by
                // `safeHref`, and the platform still gets the final say about
                // whether it can open it.
                onPress={() => {
                  if (onPage) siteLink?.(run.href);
                  else void Linking.openURL(run.href).catch(() => {});
                }}
              >
                {run.text}
              </RNText>
            );
          }
          default:
            return (
              <RNText key={index}>
                {run.text}
              </RNText>
            );
        }
      })}
    </>
  );
}

/**
 * A paragraph that is only `[<kbd>…</kbd>](…)` buttons, and the spaces between
 * them, is drawn as the app's own action row: the first one the primary
 * button, the rest links beside it. A button inside a sentence stays a link, because a box in the
 * middle of a line of text is harder to read than the words.
 *
 * A button to a path on this site, where there is no site to move within (a
 * shared note), is never drawn as a button that does nothing: the row falls
 * back to the paragraph, which draws it as its words, like any such link.
 */
export function isButtonRow(runs: readonly Inline[], onSite: boolean): boolean {
  let buttons = 0;
  for (const run of runs) {
    if (run.kind === "button") {
      if (!onSite && run.href.startsWith("/")) return false;
      buttons += 1;
    }
    else if (run.kind !== "text" || run.text.trim() !== "") return false;
  }
  return buttons > 0;
}

function ButtonRow({ runs }: { runs: readonly Inline[] }) {
  const styles = useBodyStyles();
  const siteLink = useContext(SiteLink);
  const buttons = runs.filter((run): run is Extract<Inline, { kind: "button" }> => run.kind === "button");
  return (
    <View style={styles.buttons}>
      {buttons.map((run, index) => {
        const onPage = run.href.startsWith("/");
        const follow = () => {
          if (onPage) siteLink?.(run.href);
          else void Linking.openURL(run.href).catch(() => {});
        };
        // The app's rule for an action row: one primary, the rest links.
        return index === 0 ? (
          <Button key={index} label={run.text} kind="primary" style={{ alignSelf: "center" }} onPress={follow} testID="note-button" />
        ) : (
          <TextLink key={index} label={run.text} onPress={follow} testID="note-button" />
        );
      })}
    </View>
  );
}

/**
 * Sizes only; the face and colour come from `paneTitle`.
 *
 * Four sizes for six levels (the type scale has no more): `h4` is the first at
 * the size of the interface, `h5` and `h6` share the smallest, and `h6` is muted
 * so the last step still shows.
 */
const HEADING_SIZE = StyleSheet.create({
  h1: { fontSize: t.h2, lineHeight: leading(t.h2, 1.25), marginTop: 6 },
  h2: { fontSize: t.h3, lineHeight: leading(t.h3, 1.3), marginTop: 20 },
  h3: { fontSize: t.body, lineHeight: leading(t.body, 1.35), marginTop: 16 },
  h4: { fontSize: t.lede, lineHeight: leading(t.lede, 1.4), marginTop: 14 },
  h5: { fontSize: t.meta, lineHeight: leading(t.meta, 1.4), marginTop: 12 },
  h6: { fontSize: t.meta, lineHeight: leading(t.meta, 1.4), marginTop: 12 },
});

/**
 * Keyed `h1`…`h6`, not `1`…`6`.
 *
 * `StyleSheet.create` with numeric keys hands back numeric ids that a lookup
 * by `block.level` silently misses — so every heading rendered at the same
 * size. Invisible to a test that asserts on the parsed level; obvious in a
 * screenshot.
 */
const headingStyle = (level: 1 | 2 | 3 | 4 | 5 | 6, look: NoteLook) =>
  (look === "site" ? SITE_HEADING_SIZE : look === "siteWide" ? SITE_WIDE_HEADING_SIZE : HEADING_SIZE)[
    `h${level}` as const
  ];

// A shared note's text is read in Libron (`fonts.reading`); a website page
// keeps its own voice, which `siteLook.ts` puts back.
const makeStyles = (colors: Colors) => StyleSheet.create({
  body: { gap: 12 },
  heading: { color: colors.text, fontFamily: fonts.reading },
  lastHeading: { color: colors.muted },
  paragraph: { color: colors.text2, fontFamily: fonts.reading, lineHeight: leading(14.5, 1.75) },
  list: { gap: 6, paddingLeft: 4 },
  item: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  marker: { color: colors.muted, fontFamily: fonts.reading, minWidth: 18 },
  itemText: { flexGrow: 1, flexShrink: 1, color: colors.text2, fontFamily: fonts.reading, lineHeight: leading(14.5, 1.7) },
  quote: {
    borderLeftWidth: 2,
    borderLeftColor: colors.line,
    paddingLeft: 14,
    paddingVertical: 2,
  },
  quoteText: { color: colors.muted, fontFamily: fonts.reading, fontStyle: "italic" },
  code: {
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.well,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  codeText: { color: colors.text2, fontFamily: fonts.mono, fontSize: t.meta },
  rule: { height: 1, backgroundColor: colors.line, marginVertical: 8 },
  table: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.lg,
    overflow: "hidden",
  },
  row: { flexDirection: "row", borderTopWidth: 1, borderTopColor: colors.line },
  headRow: { borderTopWidth: 0, backgroundColor: colors.well },
  cell: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    paddingVertical: 9,
    paddingHorizontal: 12,
    color: colors.text2,
    fontSize: t.ui,
  },
  cellFace: { fontFamily: fonts.reading },
  headCell: { color: colors.text, fontWeight: "600" },
  strong: { color: colors.text, fontWeight: "600" },
  em: { fontStyle: "italic" },
  strike: { textDecorationLine: "line-through", color: colors.muted },
  mark: { backgroundColor: colors.markWash, color: colors.text },
  underline: { textDecorationLine: "underline" },
  inlineCode: {
    fontFamily: fonts.mono,
    fontSize: t.meta,
    color: colors.text,
  },
  link: { color: colors.noteLink },
  emoji: { width: 20, height: 20, marginBottom: -3 },
  kbd: {
    fontFamily: fonts.mono,
    fontSize: t.meta,
    color: colors.text,
    backgroundColor: colors.well,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.xs,
    paddingHorizontal: 5,
  },
  buttons: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 18, marginVertical: 6 },
});

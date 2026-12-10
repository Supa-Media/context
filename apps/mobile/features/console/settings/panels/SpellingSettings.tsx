import { useSyncExternalStore } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { LoopChoice } from "../../../design/components/sketch/LoopChoice";
import { Switch } from "../../../design/components/Switch";
import { Text } from "../../../design/components/Text";
import { pointerType, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import {
  SPELLING_LANGUAGES,
  forgetWord,
  getSpelling,
  setShowMarkdown,
  setSpellingEnabled,
  setSpellingLanguage,
  subscribeSpelling,
} from "../../files/spelling/store";
import { settingsSectionLabel } from "../sections";
import { FlatRow, Group, PageLede, PageTitle } from "./FlatRows";

/**
 * Settings › Writing. Show Markdown first (owner, 2026-11-08: a regular editor
 * that supports Markdown, so the symbols stay hidden unless asked for; see
 * `livePreview/symbols.ts`), then spelling (Dev2, 2026-10-27, board 4): one switch for spelling
 * fixes, the dictionary's language, and the words the person added with
 * a way to take each back.
 *
 * Drawn as the settings home is (R10): one column, flat rows, sentence-case
 * group headings, no cards. Reads and writes `spelling/store.ts`, which shows a
 * change at once and saves it on the account (`useSpellingSync`), so the page
 * and every open note agree without waiting on the server.
 */
export function SpellingSettings() {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const spelling = useSyncExternalStore(subscribeSpelling, getSpelling, getSpelling);
  const words = [...spelling.words].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));

  return (
    <View style={styles.page}>
      <PageTitle>{settingsSectionLabel("spelling")}</PageTitle>
      <PageLede>How notes look while you write, on every device you sign in on.</PageLede>

      <Group title="Editor">
        <FlatRow
          icon="brackets"
          title={<Text variant="rowTitle">Show Markdown</Text>}
          sub={
            <Text variant="rowSub">Show symbols like ** and # where you are typing. Off, bold is just bold.</Text>
          }
          control={
            <Switch
              value={spelling.showMarkdown}
              onValueChange={setShowMarkdown}
              label="Show Markdown"
              testID="writing-show-markdown"
            />
          }
        />
      </Group>

      <Group title="Spelling">
        <FlatRow
          icon="checkCircle"
          title={<Text variant="rowTitle">Check spelling</Text>}
          sub={
            <Text variant="rowSub">
              Fixes for misspelled words: right-click a word to see them. Nothing is underlined.
            </Text>
          }
          control={
            <Switch
              value={spelling.enabled}
              onValueChange={setSpellingEnabled}
              label="Check spelling"
              testID="spelling-enabled"
            />
          }
        />
        <FlatRow
          divided
          icon="globe"
          title={<Text variant="rowTitle">Language</Text>}
          sub={<Text variant="rowSub">Which English the dictionary spells.</Text>}
          control={
            <View style={styles.choices} role="radiogroup" aria-label="Language" testID="spelling-language">
              {SPELLING_LANGUAGES.map((option) => (
                <LoopChoice
                  key={option.key}
                  label={option.label}
                  on={option.key === spelling.language}
                  onPress={() => setSpellingLanguage(option.key)}
                  testID={`spelling-language-${option.key}`}
                />
              ))}
            </View>
          }
        />
      </Group>

      <Group title="Your dictionary">
        <Text variant="paneSub">
          {words.length === 0
            ? "Words you add from a word's right-click menu show up here. Nothing yet."
            : "Words you added. They are never offered a fix, in any workspace."}
        </Text>
        {words.length === 0 ? null : (
          <View style={styles.words} testID="spelling-words">
            {words.map((word) => (
              <View key={word.toLowerCase()} style={styles.word}>
                <Text style={styles.wordText} numberOfLines={1}>
                  {word}
                </Text>
                <Pressable
                  onPress={() => forgetWord(word)}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${word} from your dictionary`}
                  hitSlop={8}
                  style={styles.remove}
                  testID={`spelling-forget-${word.toLowerCase()}`}
                >
                  <Icon name="close" size={12} color={colors.muted} />
                </Pressable>
              </View>
            ))}
          </View>
        )}
      </Group>

      {spelling.status === "failed" ? (
        <Text variant="hint" style={styles.problem} testID="spelling-offline">
          The dictionary couldn't load, so your browser's own checker is on for now.
        </Text>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { width: "100%", maxWidth: 600, alignSelf: "center", gap: space.x6 },
    choices: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, flexShrink: 0 },
    words: { flexDirection: "row", flexWrap: "wrap", columnGap: space.x4, rowGap: space.x2 },
    word: { flexDirection: "row", alignItems: "center", gap: 4, maxWidth: 240 },
    wordText: { fontSize: pointerType.ui, lineHeight: 18, color: colors.text },
    remove: { padding: 2 },
    problem: { color: colors.muted },
  });

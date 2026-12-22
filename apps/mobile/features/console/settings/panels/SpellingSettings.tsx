import { useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { SwipeChoice } from "../../../design/components/sketch/SwipeChoice";
import { Switch } from "../../../design/components/Switch";
import { Text } from "../../../design/components/Text";
import { leading, pointerType, radii } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import {
  SPELLING_LANGUAGES,
  forgetWord,
  getSpelling,
  setShowMarkdown,
  setSpellingEnabled,
  setSpellingLanguage,
  subscribeSpelling,
} from "../../files/spelling/store";
import { RowButton, RowDetail, RowProblem, SettingsGroup, SettingsPage, SettingsRow } from "../rows/SettingsRow";
import { settingsSectionLabel } from "../sections";

/**
 * Settings › Writing. Show Markdown first (owner, 2026-11-08: a regular editor
 * that supports Markdown, so the symbols stay hidden unless asked for; see
 * `livePreview/symbols.ts`), then spelling (Dev2, 2026-10-27, board 4): one switch for spelling
 * fixes, the dictionary's language, and the words the person added with
 * a way to take each back.
 *
 * Reads and writes `spelling/store.ts`, which shows a change at once and saves
 * it on the account (`useSpellingSync`), so the page and every open note agree
 * without waiting on the server.
 */
export function SpellingSettings() {
  const styles = useThemedStyles(makeStyles);
  const [open, setOpen] = useState(false);
  const spelling = useSyncExternalStore(subscribeSpelling, getSpelling, getSpelling);
  const words = [...spelling.words].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));

  return (
    <SettingsPage title={settingsSectionLabel("spelling")}>
      <SettingsGroup>
        <SettingsRow
          icon="pencil"
          title="Show Markdown"
          value="Symbols like ** and #"
          control={<Switch value={spelling.showMarkdown} onValueChange={setShowMarkdown} label="Show Markdown" testID="writing-show-markdown" />}
        />
        <SettingsRow
          icon="pencil"
          title="Check spelling"
          control={<Switch value={spelling.enabled} onValueChange={setSpellingEnabled} label="Check spelling" testID="spelling-enabled" />}
        />
        <SettingsRow
          icon="globe"
          title="Language"
          control={
            <View style={styles.languages} role="radiogroup" aria-label="Language" testID="spelling-language">
              {SPELLING_LANGUAGES.map((option) => (
                <SwipeChoice
                  radio
                  key={option.key}
                  label={option.key === "en-US" ? "US" : "UK"}
                  accessibilityLabel={option.label}
                  on={option.key === spelling.language}
                  onPress={() => setSpellingLanguage(option.key)}
                  testID={`spelling-language-${option.key}`}
                />
              ))}
            </View>
          }
        />
        <SettingsRow
          icon="archive"
          title="Your dictionary"
          value={words.length === 0 ? "No words yet" : `${words.length} ${words.length === 1 ? "word" : "words"}`}
          control={
            words.length === 0 ? null : (
              <RowButton
                label={open ? "Close" : "View"}
                expanded={open}
                accessibilityLabel={open ? "Close your dictionary" : "View your dictionary"}
                onPress={() => setOpen(!open)}
                testID="spelling-words-view"
              />
            )
          }
        />
        {open && words.length > 0 ? (
          <RowDetail>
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
                    hitSlop={6}
                    style={styles.remove}
                    testID={`spelling-forget-${word.toLowerCase()}`}
                  >
                    <Icon name="close" size={12} />
                  </Pressable>
                </View>
              ))}
            </View>
          </RowDetail>
        ) : null}
        {spelling.status === "failed" ? (
          <RowProblem testID="spelling-offline">The dictionary couldn't load, so your browser's own checker is on for now.</RowProblem>
        ) : null}
      </SettingsGroup>
    </SettingsPage>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    languages: { flexDirection: "row", gap: 8, flexShrink: 0 },
    words: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    word: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      maxWidth: 240,
      paddingLeft: 10,
      paddingRight: 4,
      paddingVertical: 3,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.lineStrong,
    },
    wordText: {
      flexShrink: 1,
      fontSize: pointerType.meta,
      lineHeight: leading(pointerType.meta, 1.55),
      color: colors.text,
    },
    remove: { padding: 3, borderRadius: radii.pill },
  });

/**
 * The Model row of a bot that pays with an OpenRouter key: every model OpenRouter lists, searched, one picked with the
 * highlighter (mocks approved by Seyi, 2026-12-27). A model whose host may keep notes says so under its name, and again
 * below the list once picked. While the list loads, or when it doesn't, the bot's own model stays drawn and kept.
 */

import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View, type ViewStyle } from "react-native";
import { maskImage } from "../../../../design/css";
import { Icon } from "../../../../design/components/Icon";
import { TextField } from "../../../../design/components/Input";
import { PickedName } from "../../../../design/components/PickedName";
import { StatusWords } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { layout, radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { useMailLook } from "../../../agentMail/parts/look";
import { GONE_NOTE, KEEPS_WORDS, OPEN_NOTE, PRIVATE_NOTE, findModels, openRouterPrice, type OpenRouterModel } from "./openRouterModels";
import { Note } from "./RunParts";
import { RowText } from "./RowText";
import type { BotRunIO } from "./useBotRunIO";

/** The list, undefined while it is read and null when it couldn't be, with `again` to ask once more. */
export interface OpenRouterList {
  readonly models: readonly OpenRouterModel[] | null | undefined;
  readonly again: () => void;
}

/** Read once the Model row is drawn on such a bot, so the row can say the model's name rather than its id. */
export function useOpenRouterModels(io: BotRunIO, bot: string, active: boolean): OpenRouterList {
  const [models, setModels] = useState<OpenRouterList["models"]>(undefined);
  const [asked, setAsked] = useState(0);
  const read = io.openRouterModels;
  useEffect(() => {
    if (!active) return;
    let live = true;
    setModels(undefined);
    void (read === undefined ? Promise.resolve(null) : read(bot)).then((next) => live && setModels(next), () => live && setModels(null));
    return () => {
      live = false;
    };
  }, [active, asked, bot, read]);
  return { models, again: useCallback(() => setAsked((n) => n + 1), []) };
}

export function OpenRouterPicker({ list, own, value, onPick }: { list: OpenRouterList; /** The model its card names now. */ own: string; value: string; onPick: (id: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const colors = useColors();
  const [typed, setTyped] = useState("");
  const [atEnd, setAtEnd] = useState(false);
  const { models, again } = list;
  const link = [styles.link, { fontSize: look.meta }];
  if (models === undefined || models === null) {
    return (
      <>
        <View style={styles.list}>
          <ModelRow id={own} name={own} on />
        </View>
        {models === undefined ? (
          <Note testID="bot-run-model-loading">Loading models…</Note>
        ) : (
          <View style={styles.failed} role="alert" testID="bot-run-model-failed">
            <StatusWords tone="blocked" variant="treeMeta" style={styles.link}>Models didn’t load.</StatusWords>
            <TextLink label="Try again" onPress={again} style={link} testID="bot-run-model-again" />
          </View>
        )}
      </>
    );
  }
  const found = findModels(models, typed, own);
  const picked = models.find((model) => model.id === value);
  const more = found.length > ROWS_SHOWN && !atEnd;
  return (
    <>
      <View style={styles.field}>
        <TextField label="Search models" labelHidden size="md" value={typed} onChangeText={(next) => { setTyped(next); setAtEnd(false); }} placeholder={`Search ${models.length} models`} autoCapitalize="none" autoCorrect={false} style={[styles.input, typed !== "" && styles.withClear]} testID="bot-run-model-search" />
        {typed === "" ? null : (
          <View style={styles.clearSlot}>
            <Pressable role="button" accessibilityLabel="Clear search" hitSlop={8} onPress={() => setTyped("")} style={styles.clear} testID="bot-run-model-clear">
              <Icon name="close" size={10} color={colors.text2} />
            </Pressable>
          </View>
        )}
      </View>
      <View>
        <View style={styles.heads}>
          <Text variant="treeMeta">Model</Text>
          <Text variant="treeMeta">Per 1M tokens, in / out</Text>
        </View>
        <View style={styles.list}>
          {found.length === 0 ? (
            <View style={styles.none} role="status" testID="bot-run-model-none">
              <Text variant="treeMeta">{`No model matches “${typed.trim()}”.`}</Text>
              <TextLink label="Clear search" onPress={() => setTyped("")} style={link} testID="bot-run-model-none-clear" />
            </View>
          ) : (
            <ScrollView
              // A new search starts at its top.
              key={typed}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              style={[styles.scroll, more && FADE]}
              scrollEventThrottle={32}
              onScroll={({ nativeEvent: { contentOffset, layoutMeasurement, contentSize } }) => setAtEnd(contentOffset.y + layoutMeasurement.height >= contentSize.height - 1)}
              testID="bot-run-model-list"
            >
              <View role="radiogroup" accessibilityLabel="Model">
                {found.map((model, index) => (
                  <ModelRow key={model.id} id={model.id} name={model.name} model={model} on={model.id === value} rule={index > 0} onPick={onPick} />
                ))}
              </View>
            </ScrollView>
          )}
        </View>
      </View>
      {picked === undefined ? <Note warn testID="bot-run-model-gone">{GONE_NOTE}</Note> : <Note testID="bot-run-model-note">{picked.private ? PRIVATE_NOTE : OPEN_NOTE}</Note>}
    </>
  );
}

function ModelRow({ id, name, model, on, rule = false, onPick }: { id: string; name: string; model?: OpenRouterModel; on: boolean; rule?: boolean; onPick?: (id: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const under = model === undefined ? "" : [model.maker, model.private ? "" : KEEPS_WORDS].filter(Boolean).join(" · ");
  return (
    <Pressable role="radio" aria-checked={on} disabled={onPick === undefined} onPress={() => onPick?.(id)} style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, hovered === true && !on && onPick !== undefined && styles.rowHover]} testID={`bot-run-model-${id}`}>
      <View style={[styles.rowIn, rule && styles.rule]}>
        <View style={styles.words}>
          <PickedName on={on} seed={`model:${id}`}>
            <RowText style={styles.name} numberOfLines={1}>{name}</RowText>
          </PickedName>
          {under === "" ? null : <Text variant="treeMeta" numberOfLines={1}>{under}</Text>}
        </View>
        {model === undefined ? null : <Text variant="treeMeta" style={styles.price}>{openRouterPrice(model)}</Text>}
      </View>
    </Pressable>
  );
}

const ROW = 53;
/** Five rows and most of a sixth, so it reads as a list that goes on. */
const ROWS_SHOWN = 6;
const FADE = maskImage("linear-gradient(to bottom, black calc(100% - 32px), transparent)") as ViewStyle;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    field: { position: "relative" },
    input: { backgroundColor: colors.surface },
    link: { alignSelf: "center" },
    withClear: { paddingRight: 36 },
    clearSlot: { position: "absolute", right: 0, top: 0, bottom: 0, justifyContent: "center" },
    clear: { width: 36, height: 28, alignItems: "center", justifyContent: "center" },
    heads: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: space.x2 + 2, paddingBottom: space.x1 + 2 },
    list: { borderRadius: radii.card, backgroundColor: colors.surface, overflow: "hidden" },
    scroll: { maxHeight: ROW * ROWS_SHOWN },
    row: { minHeight: layout.minTouchTarget, paddingHorizontal: space.x2 + 2 },
    rowHover: { backgroundColor: colors.chipFill },
    rowIn: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: ROW, paddingVertical: space.x1 + 2 },
    rule: { borderTopWidth: 1, borderTopColor: colors.line },
    words: { flexGrow: 1, flexShrink: 1, minWidth: 0, alignItems: "flex-start" },
    name: { color: colors.text },
    price: { flexShrink: 0, color: colors.text2 },
    none: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.x1, paddingHorizontal: space.x2 + 2, paddingVertical: space.x3 },
    failed: { flexDirection: "row", alignItems: "center", gap: space.x2 },
  });

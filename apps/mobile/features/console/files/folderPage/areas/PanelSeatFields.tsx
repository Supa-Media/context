/**
 * The side panel's editable rows, drawn as the owner's prototype draws them
 * (the owner, 2026-11-24: "why cant I make changes inline? wth is the point of
 * a side panel if its just going to link to this ugly pop up"): Owner and,
 * for a person owner, the area's one Delegate (a bot or Tex that acts for
 * them here; the owner, 2026-11-25: "1 delegate per area", and a person is
 * never one) as values that open a list under themselves, the modes as chips, and the holder's
 * card (phone and email; or an agent's access and vault item; or a bot's
 * person and its prompt) as fields typed where they are drawn. Then the approval rules,
 * one line each, and the area's notes.
 *
 * Every choice is written as it is made, through the same save the seat
 * pop-up uses; typed text is written when it loses focus. Nothing here opens
 * a pop-up.
 */

import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Platform, Pressable, StyleSheet, TextInput, View, useWindowDimensions, type TextStyle } from "react-native";
import { densityFor } from "../../../../app/frame";
import { Icon, type IconName } from "../../../../design/components/Icon";
import { Text } from "../../../../design/components/Text";
import { SwipeChoice } from "../../../../design/components/sketch/SwipeChoice";
import { useFieldFont } from "../../../../design/fieldFont";
import { fonts, pointerType, radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import type { OwnerSearch } from "../../owners";
import { displayName } from "../../paths";
import { OwnerFace, type Face } from "../Glyphs";
import type { ItemEntry } from "../model";
import type { OwnedArea } from "@context/shared/src/areaBots.cjs";
import { reachOf } from "@context/shared/src/botApps.cjs";
import { AddBotForm, UploadLogo, botDetail, usePeopleList } from "./PanelBotFields";
import { healthWordsTone, cardPresence, unreachable, useBotHealth, type CardPresence } from "./botHealth";
import { StatusWords } from "../../../../design/components/StatusWords";
import { KEY_WIDTH, Row } from "./panelFields";
import { SeatPicker } from "./SeatPicker";
import { MODES, actingLabel, fileKind, type Card, type Mode, type Seat, type SeatEdit } from "./seat";

/** What the panel needs to edit an owner where it is drawn. */
export interface PanelSeatTools {
  people: OwnerSearch;
  agents: readonly string[];
  isAgent: (owner: string) => boolean;
  cardFor: (holder: string, kind: Card["kind"]) => Card;
  label: (owner: string) => string;
  /** Adds a name to the workspace's agents; absent for somebody who may not. */
  addAgent?: (name: string) => Promise<string | null>;
  /** The workspace's handle, `@supa`, named in a bot's prompt. */
  workspace?: string;
  /** The workspace's id, where a bot's webhook is saved; absent where none can be. */
  workspaceId?: string;
  /** Every area `holder` owns, named in its setup prompt (a bot can own several). */
  ownedAreas?: (holder: string) => readonly OwnedArea[];
  /** Where a holder's card is, named in a bot's prompt so it puts its logo there. */
  cardPath?: (holder: string) => string;
  /** Opens a bot's own page, `bots/<bot>/`, where its setup and health are. */
  openBot?: (holder: string) => void;
  /** Stores a picture (a bot's logo); absent where the reader may not write. */
  storePicture?: (picture: { bytes: ArrayBuffer; contentType: string }) => Promise<{ leaf: string } | { error: string }>;
}

export type PanelWrite = (patch: Partial<SeatEdit>, cards?: readonly Card[]) => void;

/** Owner, delegate, modes and how to reach the holder, as label and value rows. */
export function PanelOwnerRows({
  seat,
  tools,
  canEdit,
  faceOf,
  inherited,
  write,
}: {
  seat: Seat;
  tools: PanelSeatTools;
  canEdit: boolean;
  faceOf: (owner: string | null) => Face;
  /** "Held through Leadership", when the owner comes from an area above. */
  inherited: string | null;
  write: PanelWrite;
}) {
  const styles = useThemedStyles(makeStyles);
  const { people, agents, isAgent, cardFor, label, addAgent, storePicture } = tools;
  const same = (a: string | null, b: string) => a !== null && a.trim().toLowerCase() === b.trim().toLowerCase();
  // The list belongs to the area it was opened on: the panel showing another area shows it closed.
  const [open, setOpen] = useState<{ which: "owner" | "delegate"; folder: string } | null>(null);
  const picking = canEdit && open?.folder === seat.folder ? open.which : null;
  const ownerRef = useRef<View>(null);
  const delegateRef = useRef<View>(null);
  const [addingBot, setAddingBot] = useState(false);
  const known = usePeopleList(people, picking === "owner" || addingBot);
  const bots = agents.filter((agent) => cardFor(agent, "agent").bot !== "");
  const plain = agents.filter((agent) => !bots.includes(agent));
  const owner = seat.owner;
  const ownerIsAgent = owner !== null && isAgent(owner);
  const card = owner === null ? null : cardFor(owner, ownerIsAgent ? "agent" : "person");
  // An area a bot owns has no delegate; a person owner has at most one here.
  const delegate = owner === null || ownerIsAgent ? null : seat.delegate;
  // With no line of its own, the area shows the owner's executive assistant from their card, never "Nobody".
  const acting = delegate ?? (card?.kind === "person" ? card.assistant ?? null : null);
  const delegateBot = delegate === null ? null : bots.find((bot) => same(bot, delegate)) ?? null;
  const writeCard = (patch: Partial<Card>) => {
    if (card === null) return;
    const next = { ...card, ...patch };
    if (JSON.stringify(next) !== JSON.stringify(card)) write({}, [next]);
  };
  const addBot = async (name: string, whose: string, app: string): Promise<string | null> => {
    if (addAgent === undefined) return "Bots can’t be added here.";
    if (!agents.some((agent) => same(agent, name))) {
      const why = await addAgent(name);
      if (why !== null) return why;
    }
    const bot: Card = { ...cardFor(name, "agent"), holder: name, kind: "agent", bot: app, belongsTo: whose, reach: reachOf(null, app) };
    setAddingBot(false);
    write({ owner: name, delegate: null }, [bot]);
    return null;
  };
  const toggleMode = (mode: Mode) => write({ modes: seat.modes.includes(mode) ? seat.modes.filter((each) => each !== mode) : [...seat.modes, mode] });

  const toggle = (which: "owner" | "delegate") => setOpen(picking === which ? null : { which, folder: seat.folder });
  // Closing puts focus back on the value the list was opened from.
  const close = () => {
    (picking === "owner" ? ownerRef : delegateRef).current?.focus?.();
    setOpen(null);
  };
  const choose = (word: string | null) => {
    const which = picking;
    close();
    // A bot taking the area holds it outright, with no delegate.
    if (which === "owner") write({ owner: word, ...(word !== null && isAgent(word) ? { delegate: null } : {}) });
    else write({ delegate: word });
  };
  const picker = (which: "owner" | "delegate") =>
    picking !== which ? null : (
      <SeatPicker
        key={which}
        input={{
          which,
          owner,
          people: which === "owner" ? unique([...(owner === null ? [] : [owner]), ...known]).filter((word) => !isAgent(word)) : [],
          bots,
          plain,
          cardFor,
          label,
          faceOf,
          ...(tools.ownedAreas === undefined ? {} : { ownedAreas: tools.ownedAreas }),
        }}
        chosen={which === "owner" ? owner : delegate}
        onChoose={choose}
        onClose={close}
        {...(which === "owner" && addAgent !== undefined
          ? {
              onAddBot: () => {
                setOpen(null);
                setAddingBot(true);
              },
            }
          : {})}
      />
    );

  return (
    <View style={styles.grid}>
      <Row label="Owner">
        <View style={styles.inline}>
          <DropValue editable={canEdit} label="Change owner" expanded={picking === "owner"} onPress={() => toggle("owner")} pressRef={ownerRef} testID="area-panel-owner">
            <OwnerFace face={faceOf(owner)} size={18} />
            <Text variant="tree" style={[styles.value, owner === null && styles.muted]} numberOfLines={1}>
              {owner === null ? "Nobody yet" : label(owner)}
            </Text>
          </DropValue>
          {/* A bot whose card names no logo yet: anyone who can edit the card adds it (the owner, 2026-11-25). */}
          {canEdit && storePicture !== undefined && card !== null && card.kind === "agent" && card.bot !== "" && card.avatar === "" ? (
            <UploadLogo store={storePicture} onStored={(leaf) => writeCard({ avatar: leaf })} />
          ) : null}
        </View>
      </Row>
      {picker("owner")}
      {/* A bot's setup is on its own page now (Dev, 2026-11-27); here, how it is doing and the way there. */}
      {card !== null && owner !== null && ownerIsAgent && card.bot !== "" ? (
        <BotStatus name={owner} reach={card.reach} presence={cardPresence(card)} detail={botDetail(card, label)} label={label} {...(tools.openBot === undefined ? {} : { onOpen: tools.openBot })} />
      ) : null}
      {inherited === null ? null : <Text variant="treeMeta" style={[styles.muted, styles.under]}>{inherited}</Text>}
      {addingBot ? <AddBotForm people={known} label={label} onAdd={addBot} onCancel={() => setAddingBot(false)} /> : null}
      {owner === null || ownerIsAgent ? null : (
        <>
          <Row label={actingLabel(delegate, card)}>
            <DropValue editable={canEdit} label="Change who acts for the owner" expanded={picking === "delegate"} onPress={() => toggle("delegate")} pressRef={delegateRef} testID="area-panel-delegate">
              {acting === null ? null : <OwnerFace face={faceOf(acting)} size={18} />}
              <Text variant="tree" style={[styles.value, acting === null && styles.muted]} numberOfLines={1}>
                {acting === null ? "Nobody" : label(acting)}
              </Text>
            </DropValue>
          </Row>
          {picker("delegate")}
          {delegate === null || picking === "delegate" ? null : (
            <Text variant="treeMeta" style={[styles.muted, styles.under]}>{`Acts for ${label(owner)} here, with this area's modes and rules.`}</Text>
          )}
        </>
      )}
      <Row label="Modes">
        <View style={styles.modes} role="group" aria-label="Modes">
          {/* A holder picks each mode as a loop; a reader sees only the modes that are on, as plain words. */}
          {canEdit
            ? MODES.map((mode) => (
                <SwipeChoice key={mode} label={mode} on={seat.modes.includes(mode)} onPress={() => toggleMode(mode)} accessibilityLabel={`${mode} mode`} testID={`area-panel-mode-${mode}`} />
              ))
            : MODES.filter((mode) => seat.modes.includes(mode)).map((mode) => (
                <Text key={mode} variant="tree" testID={`area-panel-mode-${mode}`}>{mode}</Text>
              ))}
        </View>
      </Row>
      {card === null || owner === null || (ownerIsAgent && card.bot !== "") ? null : ownerIsAgent ? (
        <>
          <Row label="Reach">
            <InlineField value={card.access} label="Where and how to reach it" placeholder={canEdit ? "Where and how to reach it" : "Not set"} editable={canEdit} onCommit={(access) => writeCard({ access })} style={styles.field} testID="area-panel-access" />
          </Row>
          <Row label="Vault">
            <InlineField value={card.vault} label="Vault item with the login" placeholder={canEdit ? "The vault item's name" : "Not set"} editable={canEdit} onCommit={(vault) => writeCard({ vault })} style={styles.field} testID="area-panel-vault" />
          </Row>
        </>
      ) : (
        <>
          <Row label="Phone">
            <InlineField value={card.phone} label="Phone" placeholder={canEdit ? "Add a number" : "Not set"} editable={canEdit} onCommit={(phone) => writeCard({ phone })} style={styles.field} keyboard="phone-pad" testID="area-panel-phone" />
          </Row>
          <Row label="Email">
            <InlineField value={card.email} label="Email" placeholder={canEdit ? "Add an email" : "Not set"} editable={canEdit} onCommit={(email) => writeCard({ email })} style={styles.field} keyboard="email-address" testID="area-panel-email" />
          </Row>
          {delegateBot === null ? null : <BotStatus name={delegateBot} reach={cardFor(delegateBot, "agent").reach} presence={cardPresence(cardFor(delegateBot, "agent"))} detail={botDetail(cardFor(delegateBot, "agent"), label)} label={label} {...(tools.openBot === undefined ? {} : { onOpen: tools.openBot })} />}
        </>
      )}
      {owner === null || (ownerIsAgent && card?.bot !== "") ? null : (
        <Text variant="treeMeta" style={[styles.muted, styles.hint]}>{`How to reach ${label(owner)} is one card, shown on every area they hold.`}</Text>
      )}
    </View>
  );
}

/** A bot holding the area: its health and whose it is, and its page, where its setup is. */
function BotStatus({ name, reach, presence, detail, label, onOpen }: { name: string; reach: string; presence: CardPresence; detail: string; label: (owner: string) => string; onOpen?: (holder: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const health = useBotHealth(name, reach, presence);
  return (
    <View style={[styles.under, styles.status]} testID="area-panel-bot-status">
      <View style={styles.statusHead}>
        {health === undefined ? null : <StatusWords tone={healthWordsTone(health.tone)} variant="treeMeta">{health.word}</StatusWords>}
        <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>
          {health === undefined ? detail : ` · ${detail}`}
        </Text>
      </View>
      {health === undefined || !health.bad ? null : <Text variant="treeMeta" style={styles.text2}>{health.why}</Text>}
      <Pressable role="link" onPress={() => onOpen?.(name)} style={styles.add} testID="area-panel-bot-open">
        <Text variant="treeMeta" style={styles.link}>{unreachable(health) ? `Set it up on ${label(name)}'s page` : `Open ${label(name)}'s page`}</Text>
      </Pressable>
    </View>
  );
}

function unique(words: readonly string[]): string[] {
  const seen = new Set<string>();
  return words.filter((word) => {
    const key = word.trim().toLowerCase();
    if (key === "" || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** A value with a chevron that opens its list under itself, and closes it. */
function DropValue({ editable, label, expanded, onPress, pressRef, testID, children }: { editable: boolean; label: string; expanded: boolean; onPress: () => void; pressRef: Ref<View>; testID: string; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const phone = densityFor(useWindowDimensions().width) === "compact";
  if (!editable) return <View style={styles.drop}>{children}</View>;
  return (
    <View style={styles.dropWrap}>
      <Pressable
        ref={pressRef}
        onPress={onPress}
        role="button"
        aria-expanded={expanded}
        accessibilityLabel={label}
        style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.drop, styles.dropPress, phone && styles.dropPhone, hovered && styles.hover]}
        testID={testID}
      >
        {children}
        <Icon name={expanded ? "chevronUp" : "chevronDown"} size={14} color={colors.text2} />
      </Pressable>
    </View>
  );
}

/** Text that is edited where it is drawn, written when it loses focus or on Enter. */
export function InlineField({
  value,
  label,
  placeholder,
  editable,
  onCommit,
  style,
  keyboard,
  multiline = false,
  testID,
}: {
  value: string;
  label: string;
  placeholder: string;
  editable: boolean;
  onCommit: (text: string) => void;
  style: TextStyle;
  keyboard?: "phone-pad" | "email-address";
  multiline?: boolean;
  testID: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [text, setText] = useState(value);
  const [focused, setFocused] = useState(false);
  useEffect(() => setText(value), [value]);
  const fieldFont = useFieldFont(style.fontSize);
  const commit = () => {
    if (text.trim() !== value.trim()) onCommit(text.trim());
  };
  return (
    <TextInput
      value={text}
      onChangeText={setText}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onSubmitEditing={commit}
      editable={editable}
      multiline={multiline}
      {...(multiline ? { blurOnSubmit: true } : {})}
      {...(keyboard === undefined ? {} : { keyboardType: keyboard, autoCapitalize: "none" as const, autoCorrect: false })}
      accessibilityLabel={label}
      placeholder={placeholder}
      placeholderTextColor={colors.muted}
      style={[styles.input, editable && styles.inputEditable, focused && styles.inputFocused, style, fieldFont]}
      testID={testID}
    />
  );
}

/** The rules agents read before they act, one line each, edited where they are drawn. */
export function PanelRules({ seat, canEdit, write }: { seat: Seat; canEdit: boolean; write: PanelWrite }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [adding, setAdding] = useState(false);
  const rules = seat.approvals;
  const put = (index: number, text: string) => {
    const next = [...rules];
    if (text.trim() === "") next.splice(index, 1);
    else next[index] = text.trim();
    write({ approvals: next });
  };
  return (
    <View style={styles.rules}>
      {rules.map((rule, index) => (
        <View key={`${index}:${rule}`} style={styles.ruleRow}>
          <InlineField value={rule} label="Approval rule" placeholder="A rule" editable={canEdit} multiline onCommit={(text) => put(index, text)} style={styles.rule} testID={`area-panel-rule-${index}`} />
          {canEdit ? (
            <Pressable role="button" accessibilityLabel="Remove rule" onPress={() => put(index, "")} hitSlop={6} style={styles.remove} testID={`area-panel-rule-remove-${index}`}>
              <Icon name="close" size={11} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>
      ))}
      {adding ? (
        <NewRule
          onDone={(text) => {
            setAdding(false);
            if (text.trim() !== "") write({ approvals: [...rules, text.trim()] });
          }}
        />
      ) : canEdit ? (
        <Pressable role="button" onPress={() => setAdding(true)} style={styles.add} testID="area-panel-add-rule">
          <Text variant="treeMeta" style={styles.link}>+ Add a rule</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function NewRule({ onDone }: { onDone: (text: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [text, setText] = useState("");
  const fieldFont = useFieldFont(pointerType.meta);
  return (
    <TextInput
      value={text}
      onChangeText={setText}
      onBlur={() => onDone(text)}
      onSubmitEditing={() => onDone(text)}
      autoFocus
      accessibilityLabel="New approval rule"
      placeholder="e.g. Spending over $20 needs the owner's approval."
      placeholderTextColor={colors.muted}
      style={[styles.input, styles.inputFocused, styles.rule, fieldFont]}
      testID="area-panel-rule-new"
    />
  );
}

const KIND_ICON: Record<ReturnType<typeof fileKind>, IconName> = { folder: "folder", note: "file", page: "file", sheet: "grid", file: "file" };
const KIND_WORD: Record<ReturnType<typeof fileKind>, string> = { folder: "folder", page: "Page", sheet: "CSV", note: "", file: "" };

/** The area's own notes, pages, sheets and folders; one press opens one. */
export function PanelNotes({ files, onOpen }: { files: readonly ItemEntry[]; onOpen: (path: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <View>
      {files.map((entry) => {
        const kind = fileKind(entry);
        const name = displayName(entry.name).replace(/\.page$/, "");
        return (
          <Pressable
            key={entry.path}
            onPress={() => onOpen(entry.path)}
            role="link"
            accessibilityLabel={name}
            style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.note, hovered && styles.hover]}
            testID={`area-panel-note-${entry.path}`}
          >
            <Icon name={KIND_ICON[kind]} size={14} color={colors.muted} />
            <Text variant="tree" style={styles.noteName} numberOfLines={1}>{name}</Text>
            {KIND_WORD[kind] === "" ? null : <Text variant="treeMeta" style={styles.muted}>{KIND_WORD[kind]}</Text>}
          </Pressable>
        );
      })}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    grid: { gap: space.x2 },
    inline: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: space.x2 },
    under: { marginLeft: KEY_WIDTH + space.x2 },
    hint: { marginTop: space.x1 },
    status: { gap: 2, marginTop: -2 },
    statusHead: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
    text2: { color: colors.text2 },
    muted: { color: colors.muted },
    value: { flexShrink: 1, minWidth: 0, color: colors.text },
    // Only as wide as the value, so its hover is not a bar across the panel.
    dropWrap: { alignSelf: "flex-start", maxWidth: "100%" },
    drop: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 26 },
    dropPress: { paddingHorizontal: 6, marginLeft: -6, borderRadius: radii.sm, justifyContent: "flex-start" },
    dropPhone: { minHeight: 44 },
    hover: { backgroundColor: colors.chipFill },
    // One line at every width (Mock Verifier, #665): the loop pads each word, so no gap is needed between them.
    modes: { flexDirection: "row", flexWrap: "nowrap", gap: 0, marginLeft: -space.x1 },
    field: { fontSize: pointerType.ui },
    input: {
      fontFamily: fonts.body,
      color: colors.text,
      paddingVertical: 3,
      paddingHorizontal: 6,
      marginLeft: -6,
      borderWidth: 1,
      borderColor: "transparent",
      borderRadius: radii.sm,
      ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
    },
    inputEditable: {},
    inputFocused: { borderColor: colors.accent, backgroundColor: colors.surface },
    rules: { gap: space.x1 },
    ruleRow: { flexDirection: "row", alignItems: "flex-start", gap: space.x1 },
    rule: { flexGrow: 1, flexShrink: 1, minWidth: 0, fontSize: pointerType.meta },
    remove: { padding: space.x1, marginTop: 2, borderRadius: radii.sm },
    add: { alignSelf: "flex-start", paddingVertical: 2 },
    link: { color: colors.noteLink },
    note: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 30, paddingHorizontal: space.x1, marginHorizontal: -space.x1, borderRadius: radii.sm },
    noteName: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  });

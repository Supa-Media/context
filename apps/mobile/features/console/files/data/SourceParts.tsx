/**
 * The parts of a source's folder page (boards 07, 09 and 10): the files it
 * holds, its settings as about.md has them, its keys by name, the call that
 * sends a row, and a few of a sheet's latest rows.
 */

import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { ListGroup, ListRow } from "../../../design/components/ListRow";
import { TableHead, TableRow, type Column } from "../../../design/components/Table";
import { Text } from "../../../design/components/Text";
import { fonts, pointerType, radii } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { CopyGlyph, FileGlyph, LockGlyph, SheetGlyph } from "./Marks";
import type { Setting } from "./words";

export interface FileLine {
  readonly name: string;
  /** Where it opens; null for a dataset worked out on read, which is no file. */
  readonly path: string | null;
  readonly sheet: boolean;
  /** A sheet's columns, in mono: `repo, number, title`. */
  readonly columns?: string;
  /** A note's line: "Settings for this source, shown below". */
  readonly kind?: string;
  readonly rows?: string;
  readonly last?: string;
}

const FILE_COLUMNS: readonly Column[] = [{ label: "File", width: 210 }, { label: "Holds" }, { label: "Rows", width: 90, align: "right" }, { label: "Last row", width: 132, align: "right" }];
/** A note has no rows to count, so its line takes that column's room; the cell stays, and the last column still lines up. */
const NOTE_COLUMNS = FILE_COLUMNS.map((column): Column => (column.label === "Rows" ? { ...column, width: 0 } : column));

/** The files a source holds: the shared table on a pointer, the shared list row on a phone. */
export function FileRows({ files, compact, onOpen }: { files: readonly FileLine[]; compact: boolean; onOpen: (path: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  if (files.length === 0) {
    return (
      <View style={styles.files}>
        <Words text="No files yet." quiet />
      </View>
    );
  }
  if (compact) {
    return (
      <View style={styles.files}>
        <ListGroup>
          {files.map((file) => (
            <ListRow key={file.name} title={file.name} icon={file.sheet ? "table" : "file"} side={file.rows === "" ? undefined : file.rows} role="link" {...opens(file, onOpen)} testID="data-file-row" />
          ))}
        </ListGroup>
      </View>
    );
  }
  return (
    <View style={styles.files} role="table">
      {files.map((file, index) => (
        <TableRow
          key={file.name}
          inset={0}
          columns={file.sheet ? FILE_COLUMNS : NOTE_COLUMNS}
          last={index === files.length - 1}
          label={file.name}
          {...opens(file, onOpen)}
          testID="data-file-row"
          cells={[<FileName key="name" file={file} />, <FileHolds key="holds" file={file} />, file.rows ?? "", file.last ?? ""]}
        />
      ))}
    </View>
  );
}

const opens = ({ path }: FileLine, onOpen: (path: string) => void) => (path === null ? {} : { onPress: () => onOpen(path) });

function FileName({ file }: { file: FileLine }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <View style={styles.file}>
      {file.sheet ? <SheetGlyph size={15} color={colors.chromeMuted} /> : <FileGlyph size={15} color={colors.chromeMuted} />}
      <Text style={styles.fileName} numberOfLines={1}>
        {file.name}
      </Text>
    </View>
  );
}

function FileHolds({ file }: { file: FileLine }) {
  const styles = useThemedStyles(makeStyles);
  // A sheet's columns end in "…" at the edge; a note's line is a sentence, so in a narrow window it takes a second line.
  return file.columns === undefined ? (
    <Text style={styles.kind} numberOfLines={2}>
      {file.kind ?? ""}
    </Text>
  ) : (
    <Text style={styles.columns} numberOfLines={1}>
      {file.columns}
    </Text>
  );
}

/** Key and value rows, as a note's properties are drawn on the boards. */
export function PropsGrid({ rows, compact }: { rows: readonly { key: string; value: ReactNode; lock?: boolean }[]; compact: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <View style={styles.props}>
      {rows.map((row) => (
        <View key={row.key} style={styles.propRow}>
          <View style={[styles.propKey, compact && styles.propKeyCompact]}>
            {row.lock === true ? <LockGlyph size={12} color={colors.chromeMuted} /> : null}
            <Text style={styles.keyText}>{row.key}</Text>
          </View>
          <View style={styles.propValue}>{row.value}</View>
        </View>
      ))}
    </View>
  );
}

/** A value as code; `long` keeps one that may run past the column (an address) on one line, cut with "…". */
export function Code({ text, long = false }: { text: string; long?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return long ? (
    <Text style={[styles.code, styles.codeLong]} numberOfLines={1}>
      {text}
    </Text>
  ) : (
    <Text style={styles.code}>{text}</Text>
  );
}

export function Words({ text, quiet = false, small = false }: { text: string; quiet?: boolean; small?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return <Text style={[styles.words, quiet && styles.quiet, small && styles.small]}>{text}</Text>;
}

/** A source's settings: lists as code chips, the sign-in line with its lock and in muted words. */
export function SettingsGrid({ settings, compact }: { settings: readonly Setting[]; compact: boolean }) {
  return (
    <PropsGrid
      compact={compact}
      rows={settings.map((setting) => ({
        key: setting.key,
        lock: setting.signIn === true,
        value: setting.code ? (
          <>
            {setting.values.map((value) => (
              <Code key={value} text={value} />
            ))}
          </>
        ) : (
          <Words text={setting.values.join(", ")} quiet={setting.signIn === true} />
        ),
      }))}
    />
  );
}

export interface KeyLine {
  readonly id: string;
  readonly name: string;
  /** "Made Nov 3", or "Made by Seyi, Nov 3" where the maker is known. */
  readonly made: string;
  readonly rows: string;
  readonly used: string;
}

/** Keys by name, what each added and when it was last used: never the key. */
export function KeyList({ keys, onRevoke }: { keys: readonly KeyLine[]; onRevoke?: (id: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <View style={styles.keys}>
      {keys.map((key, at) => (
        <View key={key.id} style={[styles.key, at > 0 && styles.keyRule]} testID="data-key-row">
          <LockGlyph size={14} color={colors.text2} />
          <View style={styles.keyTitle}>
            <Text style={styles.keyName} numberOfLines={1}>
              {key.name}
            </Text>
            <Text style={styles.keyMade} numberOfLines={1}>
              {key.made}
            </Text>
          </View>
          <Text style={styles.keyCount}>{key.rows}</Text>
          <Text style={styles.keyCount}>{key.used}</Text>
          {onRevoke === undefined ? null : (
            <Pressable role="button" accessibilityLabel={`Revoke ${key.name}`} onPress={() => onRevoke(key.id)} style={styles.revoke}>
              <Text style={styles.revokeText}>Revoke</Text>
            </Pressable>
          )}
        </View>
      ))}
    </View>
  );
}

/** The call that sends a row, with Copy: `$CONTEXT_KEY` in place of any key. */
export function CodeBlock({ lines, onCopy }: { lines: readonly ReactNode[]; onCopy?: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <View style={styles.codeBlock}>
      {lines.map((line, at) => (
        <Text key={at} style={styles.codeLine}>
          {line}
        </Text>
      ))}
      {onCopy === undefined ? null : (
        <Pressable role="button" accessibilityLabel="Copy" onPress={onCopy} style={styles.copy}>
          <CopyGlyph size={12} color={colors.text} />
          <Text style={styles.copyText}>Copy</Text>
        </Pressable>
      )}
    </View>
  );
}

/** A string in the snippet's green, and a command in the key blue. */
export function CodeString({ text }: { text: string }) {
  const styles = useThemedStyles(makeStyles);
  return <Text style={styles.codeString}>{text}</Text>;
}
export function CodeCommand({ text }: { text: string }) {
  const styles = useThemedStyles(makeStyles);
  return <Text style={styles.codeCommand}>{text}</Text>;
}

/**
 * A few rows of a sheet, numbers on the right. The same small table on a phone: it shows the sheet's own columns.
 * There the first column, a date, takes only its own room, so a status after a long folder is a whole word.
 */
export function MiniTable({ columns, rows, compact }: { columns: readonly { name: string; numeric: boolean }[]; rows: readonly (readonly string[])[]; compact: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const drawn = columns.map(({ name, numeric }, at): Column => {
    if (numeric) return { label: name, width: compact ? 48 : 56, align: "right" };
    if (compact) return at === 0 ? { label: name, width: 52 } : { label: name, flex: 1 };
    return { label: name, flex: at === 1 ? 2 : 1 };
  });
  return (
    <View style={styles.mini} role="table">
      <TableHead inset={0} columns={drawn} />
      {rows.map((row, r) => (
        <TableRow key={r} inset={0} columns={drawn} cells={row} last={r === rows.length - 1} />
      ))}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    files: { marginBottom: 24 },
    file: { flexDirection: "row", alignItems: "center", gap: 12, maxWidth: "100%" },
    fileName: { flexShrink: 1, fontSize: pointerType.ui, lineHeight: 18, color: colors.text },
    columns: { fontFamily: fonts.mono, fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
    // Two lines, the row's padding and its hairline fit in the row's own 52.
    kind: { fontSize: pointerType.meta, lineHeight: 17, color: colors.muted },
    props: { borderTopWidth: 1, borderTopColor: colors.line, marginBottom: 24 },
    propRow: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: colors.line, minHeight: 34 },
    propKey: { width: 140, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 7, paddingHorizontal: 4 },
    propKeyCompact: { width: 104 },
    keyText: { fontSize: pointerType.meta, lineHeight: 20, color: colors.muted },
    propValue: { flexGrow: 1, flexShrink: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, paddingVertical: 7, paddingHorizontal: 4 },
    code: {
      fontFamily: fonts.mono,
      fontSize: pointerType.meta,
      lineHeight: 18,
      color: colors.text2,
      backgroundColor: colors.chipFill,
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: radii.xs,
    },
    codeLong: { flexShrink: 1, minWidth: 0, maxWidth: "100%" },
    words: { fontSize: pointerType.ui, lineHeight: 20, color: colors.text },
    quiet: { color: colors.muted },
    small: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
    keys: { borderWidth: 1, borderColor: colors.line, borderRadius: radii.card, overflow: "hidden", backgroundColor: colors.cardSurface, marginBottom: 24 },
    key: { flexDirection: "row", alignItems: "center", gap: 12, height: 46, paddingHorizontal: 12 },
    keyRule: { borderTopWidth: 1, borderTopColor: colors.line },
    keyTitle: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    keyName: { fontSize: pointerType.ui, lineHeight: 17, fontWeight: "600", color: colors.text },
    keyMade: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
    keyCount: { width: 120, textAlign: "right", fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
    revoke: { width: 56, alignItems: "flex-end" },
    revokeText: { fontSize: pointerType.meta, lineHeight: 16, fontWeight: "500", color: colors.critText },
    codeBlock: {
      backgroundColor: colors.cardSurface,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.card,
      paddingVertical: 12,
      paddingHorizontal: 14,
      marginBottom: 24,
      overflow: "hidden",
    },
    codeLine: { fontFamily: fonts.mono, fontSize: pointerType.meta, lineHeight: 19, color: colors.text2, whiteSpace: "pre" } as never,
    // Spelled out, not inherited: a nested Text would otherwise take the design Text's own face.
    codeString: { fontFamily: fonts.mono, fontSize: pointerType.meta, lineHeight: 19, color: colors.okText },
    codeCommand: { fontFamily: fonts.mono, fontSize: pointerType.meta, lineHeight: 19, color: colors.codeKey },
    copy: {
      position: "absolute",
      top: 8,
      right: 8,
      height: 26,
      paddingHorizontal: 10,
      borderRadius: radii.md,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: colors.chipFill,
      borderWidth: 1,
      borderColor: colors.line,
    },
    copyText: { fontSize: pointerType.meta, lineHeight: 16, fontWeight: "600", color: colors.text },
    mini: { marginBottom: 24 },
  });

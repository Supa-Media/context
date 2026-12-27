import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { ScreenScroll } from "../app/Screen";
import { Banner } from "../design/components/Banner";
import { BackButton } from "../design/components/BackButton";
import { CloseButton } from "../design/components/CloseButton";
import { Button } from "../design/components/Button";
import { Card, Row as CardRow } from "../design/components/Card";
import { Dialog, DialogActions } from "../design/components/Dialog";
import { EmptyState } from "../design/components/EmptyState";
import { FieldList } from "../design/components/Field";
import { Icon } from "../design/components/Icon";
import { ChoiceGroup, FormError, TextField } from "../design/components/Input";
import { type Column, nextSort, type Sorted, TableHead, TableRow } from "../design/components/Table";
import { ListGroup, ListRow } from "../design/components/ListRow";
import { Loading } from "../design/components/Loading";
import { Row as MenuRow, Separator as MenuSeparator } from "../design/components/MenuRow";
import { SideScroll } from "../design/components/SideScroll";
import { StatusWords } from "../design/components/StatusWords";
import { SwipeChoice } from "../design/components/sketch/SwipeChoice";
import { Switch } from "../design/components/Switch";
import { Text, type TextVariant } from "../design/components/Text";
import { useColors, useScheme, useThemedStyles, type Colors } from "../design/theme";
import { fonts, pointerType, radii, space, touchType } from "../design/tokens";

/**
 * `/preview/kit` — every shared component in the theme kit, laid out as one
 * sheet so the design can be reviewed and commented on piece by piece
 * (SUPA-337, asked by Sayo on Dec 24, 2026: "an artifact with all the
 * components laid out").
 *
 * The sheet draws only kit components and tokens, on fake data, grouped by
 * family in the order of the component count
 * (projects/ui-standardization/component-count-2026-12-24.md). Each family
 * shows the states the kit can be put in from outside (default, selected,
 * disabled, error, empty, loading); hover and press are live, so pointing at
 * any piece shows them. A family with no kit component yet (Table) says so
 * instead of drawing a home-made one.
 *
 * Nothing here reads the account, Convex or the router: a reviewer opens the
 * URL by hand, signed in or not.
 */

const FAMILIES = [
  "Type",
  "Colour",
  "Radius",
  "Spacing",
  "Button",
  "Input",
  "Menu",
  "Card / panel",
  "Table",
  "List row",
  "Dialog / sheet",
  "Loading",
  "Side scroller",
  "Status and notices",
] as const;

const TYPE_VARIANTS: ReadonlyArray<{ variant: TextVariant; use: string }> = [
  { variant: "pageTitle", use: "A page's name" },
  { variant: "noteTitle", use: "An open note's title" },
  { variant: "paneTitle", use: "A pane's title" },
  { variant: "sectionHead", use: "A section inside a page" },
  { variant: "body", use: "Running text" },
  { variant: "rowTitle", use: "A row's name" },
  { variant: "rowSub", use: "A row's second line" },
  { variant: "meta", use: "Counts, times, paths" },
  { variant: "eyebrow", use: "A small label over a group" },
  { variant: "mono", use: "Code and ids" },
  { variant: "hint", use: "Help under a field" },
  { variant: "error", use: "What went wrong" },
];

const COLOUR_GROUPS: ReadonlyArray<{ title: string; keys: ReadonlyArray<keyof Colors> }> = [
  { title: "Grounds", keys: ["ground", "surface", "surface2", "surface3", "well"] },
  { title: "Lines and words", keys: ["line", "lineStrong", "text", "text2", "muted"] },
  { title: "Here, active, yours", keys: ["accent", "accentDim", "accentText", "hereWash"] },
  { title: "Status", keys: ["ok", "okWash", "warn", "warnWash", "crit", "critWash", "sharedText", "sharedWash"] },
];

const RADII: ReadonlyArray<{ name: string; corner: number; use: string }> = [
  { name: "inner", corner: radii.sm, use: "Row, chip, input, small button" },
  { name: "container", corner: radii.control, use: "Button, text box, list row" },
  { name: "outer", corner: radii.popup, use: "Card, menu, dialog" },
];

const SPACES: ReadonlyArray<{ name: keyof typeof space; step: number }> = (Object.keys(space) as (keyof typeof space)[]).map(
  (name) => ({ name, step: space[name] }),
);

const PEOPLE = [
  { name: "Harbor refit", detail: "Edited 2 minutes ago · 14 notes" },
  { name: "Spring launch plan", detail: "Edited yesterday · 6 notes" },
  { name: "Board minutes", detail: "Edited Dec 18 · 31 notes" },
];

const SCROLLER_ITEMS = ["All notes", "Projects", "Meetings", "People", "Research", "Drafts", "Shared with me", "Archive", "Bots"];

export function ComponentSheet() {
  const styles = useThemedStyles(makeStyles);
  const scheme = useScheme();
  return (
    <ScreenScroll style={styles.ground} contentContainerStyle={styles.scroll}>
      <View style={styles.wrap}>
        <Text variant="eyebrow">Context · component sheet · {scheme}</Text>
        <Text variant="pageTitle" role="heading" aria-level={1}>
          Every shared component
        </Text>
        <Text variant="rowSub" style={styles.lede}>
          The theme kit&apos;s official pieces, one family per section, each in its states, on made-up data. Point at a
          piece to see its hover and press. A family with no shared piece yet says so.
        </Text>
        <View style={styles.index}>
          {FAMILIES.map((family, i) => (
            <Text key={family} variant="meta">
              {i + 1}. {family}
            </Text>
          ))}
        </View>

        <TypeSection />
        <ColourSection />
        <RadiusSection />
        <SpacingSection />
        <ButtonSection />
        <InputSection />
        <MenuSection />
        <CardSection />
        <TableSection />
        <ListRowSection />
        <DialogSection />
        <LoadingSection />
        <ScrollerSection />
        <StatusSection />
      </View>
    </ScreenScroll>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 the frame                                  */
/* -------------------------------------------------------------------------- */

function Family({ n, title, kit, children }: { n: number; title: string; kit: string; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.family} testID={`kit-family-${n}`}>
      <View style={styles.familyHead}>
        <Text variant="sectionHead" role="heading" aria-level={2}>
          {n}. {title}
        </Text>
        <Text variant="meta">{kit}</Text>
      </View>
      <View style={styles.states}>{children}</View>
    </View>
  );
}

/** One state of a piece, captioned. */
function State({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.state, wide && styles.stateWide]}>
      <Text variant="eyebrow">{label}</Text>
      <View style={styles.stateBody}>{children}</View>
    </View>
  );
}

const noop = () => {};

/* -------------------------------------------------------------------------- */
/*                                   tokens                                   */
/* -------------------------------------------------------------------------- */

function TypeSection() {
  const styles = useThemedStyles(makeStyles);
  return (
    <Family n={1} title="Type" kit="Text variants on the type scale">
      <State label="Text variants" wide>
        {TYPE_VARIANTS.map(({ variant, use }) => (
          <View key={variant} style={styles.specRow}>
            <Text variant="meta" style={styles.specName}>
              {variant}
            </Text>
            <Text variant={variant} numberOfLines={1} style={styles.specSample}>
              {use}
            </Text>
          </View>
        ))}
      </State>
      <State label="Type scale (px)" wide>
        <View style={styles.wrapRow}>
          {(Object.keys(pointerType) as (keyof typeof pointerType)[]).map((name) => (
            <Text key={name} variant="meta">
              {name} {pointerType[name]}
            </Text>
          ))}
        </View>
      </State>
    </Family>
  );
}

function ColourSection() {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <Family n={2} title="Colour" kit="Graphite (dark) and Paper (light) palettes">
      {COLOUR_GROUPS.map((group) => (
        <State key={group.title} label={group.title}>
          {group.keys.map((key) => (
              <View key={key} style={styles.swatchRow}>
                <View style={[styles.swatch, { backgroundColor: colors[key] }]} />
                <Text variant="meta">{key}</Text>
                <Text variant="mono" style={styles.swatchValue}>
                  {colors[key]}
                </Text>
              </View>
            ))}
        </State>
      ))}
    </Family>
  );
}

function RadiusSection() {
  const styles = useThemedStyles(makeStyles);
  return (
    <Family n={3} title="Radius" kit="Three corners that nest: 6, 10, 14">
      {RADII.map((r) => (
        <State key={r.name} label={`${r.name} · ${r.corner}`}>
          <View style={[styles.radiusBox, { borderRadius: r.corner }]} />
          <Text variant="meta">{r.use}</Text>
        </State>
      ))}
    </Family>
  );
}

function SpacingSection() {
  const styles = useThemedStyles(makeStyles);
  return (
    <Family n={4} title="Spacing" kit="A 4px step, x1 to x8">
      <State label="Steps" wide>
        {SPACES.map((s) => (
          <View key={s.name} style={styles.specRow}>
            <Text variant="meta" style={styles.specName}>
              {s.name} · {s.step}
            </Text>
            <View style={[styles.spaceBar, { width: s.step * 4 }]} />
          </View>
        ))}
      </State>
    </Family>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 components                                 */
/* -------------------------------------------------------------------------- */

function ButtonSection() {
  const styles = useThemedStyles(makeStyles);
  const plus = ({ size, color }: { size: number; color: string }) => <Icon name="plus" size={size} color={color} />;
  const more = ({ size, color }: { size: number; color: string }) => <Icon name="more" size={size} color={color} />;
  return (
    <Family n={5} title="Button" kit="Button: kind primary / quiet / icon × size sm / md / lg">
      {(["primary", "quiet"] as const).map((kind) => (
        <State key={kind} label={kind}>
          <View style={styles.wrapRow}>
            <Button kind={kind} size="sm" label="Small" onPress={noop} />
            <Button kind={kind} size="md" label="Medium" onPress={noop} />
            <Button kind={kind} size="lg" label="Large" onPress={noop} />
          </View>
          <View style={styles.wrapRow}>
            <Button kind={kind} size="md" label="With icon" icon={plus} onPress={noop} />
            <Button kind={kind} size="md" label="Disabled" disabled onPress={noop} />
          </View>
        </State>
      ))}
      <State label="danger">
        <View style={styles.wrapRow}>
          <Button kind="primary" tone="danger" size="md" label="Delete forever" onPress={noop} />
          <Button kind="primary" tone="danger" size="md" label="Disabled" disabled onPress={noop} />
        </View>
      </State>
      <State label="icon">
        <View style={styles.wrapRow}>
          <Button kind="icon" size="sm" label="More" icon={more} onPress={noop} />
          <Button kind="icon" size="md" label="New note" icon={plus} onPress={noop} />
          <Button kind="icon" size="md" label="Disabled" icon={plus} disabled onPress={noop} />
        </View>
      </State>
      <State label="back (left) and close (right): one or the other">
        <View style={styles.wrapRow}>
          <BackButton to="Projects" onPress={noop} />
          <BackButton to="Projects" bare onPress={noop} />
          <CloseButton onPress={noop} />
          <CloseButton size="sm" onPress={noop} />
        </View>
        <View style={styles.wrapRow}>
          <BackButton to="Projects" touch onPress={noop} />
          <CloseButton touch onPress={noop} />
        </View>
      </State>
      <State label="consent (Approve and Deny weigh the same)">
        <View style={styles.wrapRow}>
          <Button variant="decision" label="Deny" onPress={noop} />
          <Button variant="decisionPrimary" label="Approve" onPress={noop} />
        </View>
      </State>
    </Family>
  );
}

function InputSection() {
  const [name, setName] = useState("Harbor refit");
  const [empty, setEmpty] = useState("");
  const [bad, setBad] = useState("sayo@");
  const [plan, setPlan] = useState<"free" | "team" | null>("team");
  const [on, setOn] = useState(true);
  return (
    <Family n={6} title="Input" kit="TextField, ChoiceGroup, Switch, FormError">
      <State label="default (filled)">
        <TextField label="Project name" value={name} onChangeText={setName} />
      </State>
      <State label="empty, with hint">
        <TextField label="Description" hint="One line people see in the list" placeholder="What is this for?" value={empty} onChangeText={setEmpty} optional />
      </State>
      <State label="error">
        <TextField label="Email" value={bad} onChangeText={setBad} error="That email is missing its domain" />
      </State>
      <State label="disabled">
        <TextField label="Workspace address" value="context.lc/supa" editable={false} />
      </State>
      <State label="sizes sm / md / lg">
        <TextField label="Small" labelHidden placeholder="Small" value="" onChangeText={noop} size="sm" />
        <TextField label="Medium" labelHidden placeholder="Medium" value="" onChangeText={noop} size="md" />
        <TextField label="Large" labelHidden placeholder="Large" value="" onChangeText={noop} size="lg" />
      </State>
      <State label="choice">
        <ChoiceGroup
          label="Plan"
          options={[
            { value: "free", label: "Free", detail: "One person" },
            { value: "team", label: "Team", detail: "Up to 20 people" },
          ]}
          value={plan}
          onChange={setPlan}
        />
      </State>
      <State label="switch on / off / disabled">
        <Switch label="Email me a summary" value={on} onValueChange={setOn} />
        <Switch label="Off" value={false} onValueChange={noop} />
        <Switch label="Disabled" value disabled onValueChange={noop} />
      </State>
      <State label="form error">
        <FormError headline="Couldn't save your changes" next="Check your connection and try again." />
      </State>
    </Family>
  );
}

function MenuSection() {
  const styles = useThemedStyles(makeStyles);
  return (
    <Family n={7} title="Menu" kit="Menu (opens from its button) with MenuRow rows">
      {([false, true] as const).map((touch) => (
        <State key={String(touch)} label={touch ? "rows, phone (48)" : "rows, pointer (44)"}>
          <View style={styles.menuBox}>
            <MenuRow id="open" gutter label="Open in new tab" shortcut={touch ? undefined : "⌘↵"} touch={touch} onActivate={noop} />
            <MenuRow id="rename" gutter ruled label="Rename" focused touch={touch} onActivate={noop} />
            <MenuRow id="moveTo" gutter ruled label="Move to" submenu touch={touch} onActivate={noop} />
            <MenuRow id="visibility" gutter ruled label="Only me" detail="Who can read this note" checked touch={touch} onActivate={noop} />
            <MenuRow id="pin" gutter ruled label="Pin (disabled)" disabled touch={touch} onActivate={noop} />
            <MenuSeparator />
            <MenuRow id="delete" gutter label="Delete forever…" danger touch={touch} onActivate={noop} />
          </View>
        </State>
      ))}
    </Family>
  );
}

function CardSection() {
  const styles = useThemedStyles(makeStyles);
  return (
    <Family n={8} title="Card / panel" kit="Card, Card Row, FieldList">
      <State label="card with facts">
        <Card>
          <Text role="heading" aria-level={3} style={styles.cardTitle}>Harbor refit</Text>
          <Text variant="rowSub">Owner: Seyi · Due Jan 12</Text>
          <CardRow divided style={styles.cardFoot}>
            <Text variant="meta">14 notes</Text>
            <Text variant="meta" style={styles.push}>
              Edited 2 minutes ago
            </Text>
          </CardRow>
        </Card>
      </State>
      <State label="field list">
        <Card>
          <FieldList
            fields={[
              { label: "Plan", value: "Team" },
              { label: "Members", value: "6" },
              { label: "Storage", value: "1.2 GB of 50 GB" },
            ]}
          />
        </Card>
      </State>
      <State label="empty">
        <Card>
          <EmptyState icon="folder" headline="No projects yet" detail="A project groups the notes for one piece of work." action={{ label: "New project", onPress: noop }} />
        </Card>
      </State>
    </Family>
  );
}

const TABLE_COLUMNS: readonly Column[] = [
  { label: "Project", flex: 3, sortKey: "name" },
  { label: "Waiting on", flex: 2 },
  { label: "Notes", width: 72, align: "right", sortKey: "notes" },
];
const TABLE_ROWS = [
  { name: "Harbor refit", waits: "Lin", notes: 14 },
  { name: "Spring launch plan", waits: "Ana", notes: 6 },
  { name: "Board minutes", waits: "Nobody", notes: 31 },
];

function TableSection() {
  const [sorted, setSorted] = useState<Sorted>({ key: "name", dir: "asc" });
  const flip = sorted.dir === "asc" ? 1 : -1;
  const rows = [...TABLE_ROWS].sort((a, b) => flip * (sorted.key === "notes" ? a.notes - b.notes : a.name.localeCompare(b.name)));
  return (
    <Family n={9} title="Table" kit="Table: TableHead, TableRow">
      <State label="press a column's name to sort; on a phone a table becomes list rows" wide>
        <View role="table">
          <TableHead inset={0} columns={TABLE_COLUMNS} sorted={sorted} onSort={(key) => setSorted((was) => nextSort(was, key))} />
          {rows.map((row, i) => (
            <TableRow inset={0} key={row.name} columns={TABLE_COLUMNS} cells={[row.name, row.waits, String(row.notes)]} last={i === rows.length - 1} onPress={noop} label={row.name} />
          ))}
        </View>
      </State>
    </Family>
  );
}

function ListRowSection() {
  const [picked, setPicked] = useState(0);
  const [open, setOpen] = useState(false);
  return (
    <Family n={10} title="List row" kit="ListGroup with ListRow">
      <State label="an icon, one fact, one thing on the right; the first is picked" wide>
        <ListGroup title="Projects" aside="3">
          {PEOPLE.map((p, i) => (
            <ListRow key={p.name} title={p.name} sub={p.detail} icon="folder" side="2 hr" picked={picked === i} onPress={() => setPicked(i)} />
          ))}
        </ListGroup>
      </State>
      <State label="new, a status, opens in place, kept but idle" wide>
        <ListGroup>
          <ListRow title="Tomas shared a note" sub="From Tomas" side="4 min" fresh onPress={noop} />
          <ListRow title="Studio computer" sub={<StatusWords tone="waiting">Waiting for its code</StatusWords>} icon="laptop" onPress={noop} />
          <ListRow title="Older texts" expanded={open} onPress={() => setOpen((was) => !was)} />
          <ListRow title="Archived project" sub="Read only" icon="archive" idle />
        </ListGroup>
      </State>
      <State label="a button of its own, beside the row's press" wide>
        <ListGroup title="Trash">
          <ListRow title="Interview notes" sub="You deleted it" icon="file" side="28 days left" button={<Button kind="quiet" size="sm" label="Restore" accessibilityLabel="Restore Interview notes" onPress={noop} />} onPress={noop} />
          <ListRow title="Old site" sub="12 notes" icon="folder" side="21 days left" button={<Button kind="quiet" size="sm" label="Restore" accessibilityLabel="Restore Old site" onPress={noop} />} />
        </ListGroup>
      </State>
    </Family>
  );
}

function DialogSection() {
  const styles = useThemedStyles(makeStyles);
  const [open, setOpen] = useState<null | "dialog" | "sheet" | "alert">(null);
  return (
    <Family n={11} title="Dialog / sheet" kit="Dialog, DialogActions">
      <State label="open one" wide>
        <View style={styles.wrapRow}>
          <Button kind="quiet" size="md" label="Open dialog" hasPopup="dialog" onPress={() => setOpen("dialog")} testID="kit-open-dialog" />
          <Button kind="quiet" size="md" label="Open phone dialog" hasPopup="dialog" onPress={() => setOpen("sheet")} testID="kit-open-sheet" />
          <Button kind="quiet" size="md" label="Open alert" hasPopup="dialog" onPress={() => setOpen("alert")} testID="kit-open-alert" />
        </View>
        <Text variant="meta">On a phone a dialog is the same card in the middle, with full-width buttons.</Text>
      </State>
      {open === "dialog" ? (
        <Dialog title="Rename project" onClose={() => setOpen(null)}>
          <TextField label="Name" value="Harbor refit" onChangeText={noop} />
          <DialogActions>
            <Button variant="dialog" label="Cancel" onPress={() => setOpen(null)} />
            <Button variant="dialogPrimary" label="Rename" onPress={() => setOpen(null)} />
          </DialogActions>
        </Dialog>
      ) : null}
      {open === "sheet" ? (
        <Dialog title="Share Harbor refit" sheet onClose={() => setOpen(null)}>
          <Text variant="body">Anyone in Supa Media can read it. Only you can edit.</Text>
          <DialogActions>
            <Button variant="dialogPrimary" label="Done" onPress={() => setOpen(null)} />
          </DialogActions>
        </Dialog>
      ) : null}
      {open === "alert" ? (
        <Dialog title="Delete Harbor refit?" alert onClose={() => setOpen(null)}>
          <Text variant="body">Its 14 notes go to the trash for 30 days.</Text>
          <DialogActions>
            <Button variant="dialog" label="Cancel" onPress={() => setOpen(null)} />
            <Button variant="dialogDanger" label="Delete" onPress={() => setOpen(null)} />
          </DialogActions>
        </Dialog>
      ) : null}
    </Family>
  );
}

function LoadingSection() {
  const styles = useThemedStyles(makeStyles);
  return (
    <Family n={12} title="Loading" kit="Loading: pane / line / wordless">
      <State label="pane">
        <View style={styles.loadingPane}>
          <Loading words="Loading your mail" place="pane" />
        </View>
      </State>
      <State label="line (more of a list)">
        <Loading words="Loading more" place="line" />
      </State>
      <State label="wordless (narrow column)">
        <Loading words="Loading" place="line" wordless />
      </State>
    </Family>
  );
}

function ScrollerSection() {
  const styles = useThemedStyles(makeStyles);
  return (
    <Family n={13} title="Side scroller" kit="SideScroll (edges fade, never cut a word)">
      <State label="tabs that overflow" wide>
        <SideScroll contentContainerStyle={styles.scrollerRow}>
          {SCROLLER_ITEMS.map((item, i) => (
            <SwipeChoice key={item} label={item} on={i === 0} onPress={noop} />
          ))}
        </SideScroll>
      </State>
    </Family>
  );
}

function StatusSection() {
  return (
    <Family n={14} title="Status and notices" kit="StatusWords, Banner, EmptyState">
      <State label="status words">
        <StatusWords tone="ok">Synced</StatusWords>
        <StatusWords tone="waiting">Waiting on Sayo</StatusWords>
        <StatusWords tone="blocked">Sign-in failed</StatusWords>
        <StatusWords tone="done">Shipped</StatusWords>
        <StatusWords tone="quiet">Draft</StatusWords>
      </State>
      <State label="banners">
        <Banner status="ok" title="Saved" compact>
          Every change is backed up.
        </Banner>
        <Banner status="waiting" title="Reconnecting" compact>
          Changes are kept on this device.
        </Banner>
        <Banner status="blocked" title="Couldn't sync" compact>
          Try again in a minute.
        </Banner>
      </State>
      <State label="empty page">
        <EmptyState icon="trash" headline="Nothing in the trash" detail="Deleted notes stay here for 30 days." />
      </State>
    </Family>
  );
}

/* -------------------------------------------------------------------------- */
/*                                   styles                                   */
/* -------------------------------------------------------------------------- */

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { backgroundColor: colors.ground },
    scroll: { paddingVertical: space.x8, paddingHorizontal: space.x4 },
    wrap: { width: "100%", maxWidth: 1120, alignSelf: "center", gap: space.x3 },
    lede: { maxWidth: 640 },
    index: { flexDirection: "row", flexWrap: "wrap", columnGap: space.x4, rowGap: space.x1, marginBottom: space.x4 },
    family: {
      gap: space.x3,
      paddingTop: space.x6,
      marginTop: space.x4,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.lineStrong,
    },
    familyHead: { gap: space.x1 },
    states: { flexDirection: "row", flexWrap: "wrap", gap: space.x4 },
    state: {
      flexGrow: 1,
      flexBasis: 300,
      minWidth: 260,
      gap: space.x2,
      padding: space.x4,
      borderRadius: radii.card,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
      backgroundColor: colors.surface,
    },
    stateWide: { flexBasis: "100%" },
    stateBody: { gap: space.x3 },
    wrapRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x2 },
    specRow: { flexDirection: "row", alignItems: "center", gap: space.x3 },
    specName: { width: 110 },
    specSample: { flexShrink: 1 },
    swatchRow: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    swatch: {
      width: space.x6,
      height: space.x6,
      borderRadius: radii.sm,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.lineStrong,
    },
    swatchValue: { marginLeft: "auto" },
    radiusBox: {
      width: 96,
      height: 64,
      borderWidth: 1,
      borderColor: colors.lineStrong,
      backgroundColor: colors.surface2,
    },
    spaceBar: { height: space.x2, backgroundColor: colors.accent, borderRadius: radii.sm },
    menuBox: {
      alignSelf: "flex-start",
      minWidth: 240,
      paddingVertical: space.x1,
      borderRadius: radii.panel,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.lineStrong,
      backgroundColor: colors.menuSurface,
    },
    cardTitle: { fontFamily: fonts.reading, fontSize: touchType.h3, lineHeight: 26, fontWeight: "600", color: colors.text, marginBottom: 6 },
    cardFoot: { marginTop: 12, paddingBottom: 0 },
    push: { marginLeft: "auto" },
    listRow: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingVertical: space.x2, paddingHorizontal: space.x3 },
    grow: { flex: 1, minWidth: 0 },
    loadingPane: { height: 120, borderRadius: radii.sm, backgroundColor: colors.surface2 },
    scrollerRow: { gap: space.x2, alignItems: "center" },
  });

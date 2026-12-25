/**
 * A Cloudflare bot's Run order row, opened (SUPA-359, projects/bot-login-ranking-screen): which model providers back up
 * its main one, and in what order. The list is the gateway's (`apps/mcp/src/botOrder/`), one row for each provider; the
 * main one stays first, changed in the Harness row. Backups move with the arrows and are left out with "Use as backup".
 *
 * A card with no `fallbacks:` line runs on the bot's own sign-in first. It shows that order as it is, and moving to the
 * shared logins is a button of its own with what it costs said beside it, never a side effect of a move.
 */

import { createElement, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Platform, StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { CheckBox } from "../../../../design/components/CheckBox";
import { Icon } from "../../../../design/components/Icon";
import { PressRow } from "../../../../design/components/PressRow";
import { SolidButton } from "../../../../design/components/SolidButton";
import { Text } from "../../../../design/components/Text";
import { layout, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { RowText } from "./RowText";
import type { Provider, ProviderId, RunOrder } from "./runOrder";
import { dropWords, usesLine, type OrderState } from "./runOrderWords";
import type { BotRunIO } from "./useBotRunIO";

export interface OrderControl {
  readonly state: OrderState;
  readonly reload: () => void;
  readonly save: (backups: readonly ProviderId[], revision: string) => Promise<{ error: string; stale?: boolean } | null>;
}

/** The bot's order, read while `on` and again when `key` (what it depends on: its harness, billing and environment) changes. */
export function useRunOrder(io: BotRunIO, bot: string, on: boolean, key: string): OrderControl {
  const [state, setState] = useState<OrderState>({ kind: "loading" });
  const latest = useRef(io);
  latest.current = io;
  const asked = useRef(0);
  const reload = useCallback(() => {
    const ask = ++asked.current;
    setState({ kind: "loading" });
    void Promise.resolve(latest.current.order?.(bot))
      .catch(() => undefined)
      .then((answer) => {
        if (ask === asked.current) setState(answer === undefined || "error" in answer ? { kind: "failed" } : { kind: "ready", order: answer });
      });
  }, [bot]);
  useEffect(() => {
    if (on) reload();
    return () => {
      asked.current += 1;
    };
  }, [on, key, reload]);
  const save = useCallback(
    async (backups: readonly ProviderId[], revision: string) => {
      const ask = asked.current;
      const answer = await Promise.resolve(latest.current.saveOrder?.(bot, backups, revision)).catch(() => undefined);
      if (answer === undefined) return { error: "Couldn’t save." };
      if ("error" in answer) return answer;
      if (ask !== asked.current) return null;
      if (answer.order === null) reload();
      else {
        const order = answer.order;
        setState((was) => ({ kind: "ready", order, saved: (was.kind === "ready" ? (was.saved ?? 0) : 0) + 1 }));
      }
      return null;
    },
    [bot, reload],
  );
  return { state, reload, save };
}

/**
 * Saving and loading switch off or take away the very button pressed, and a browser then drops the focus to the top of
 * the page. This gives it back: to the button that stands there now, or the first tick when that one is off.
 */
function keepFocus(root: View | null) {
  if (Platform.OS !== "web" || root === null) return;
  const box = root as unknown as HTMLElement;
  const at = document.activeElement;
  if (at !== null && at !== document.body && (!box.contains(at) || at.getAttribute("aria-disabled") !== "true")) return;
  const on = ':not([aria-disabled="true"])';
  (box.querySelector<HTMLElement>(`[data-testid="bot-run-order-foot"] [role="button"]${on}`) ?? box.querySelector<HTMLElement>(`[role="checkbox"]${on}`))?.focus();
}

export function RunOrderEditor({ control: given }: { control: OrderControl }) {
  const { state } = given;
  const root = useRef<View>(null);
  const pressed = useRef(false);
  const control: OrderControl = {
    ...given,
    reload: () => {
      pressed.current = true;
      given.reload();
    },
    save: async (backups, revision) => {
      pressed.current = true;
      const why = await given.save(backups, revision);
      if (why !== null) pressed.current = false;
      return why;
    },
  };
  useEffect(() => {
    if (!pressed.current || state.kind === "loading") return;
    pressed.current = false;
    keepFocus(root.current);
  }, [state]);
  return (
    <View ref={root} style={EDITOR}>
      <Text variant="treeMeta">The bot tries these from the top. A login that has hit its limit is skipped for a while.</Text>
      {state.kind === "loading" ? (
        <>
          <Said role="status" testID="bot-run-order-loading">Loading logins…</Said>
          <Foot><SolidButton label="Save changes" size="lg" disabled testID="bot-run-order-save" /></Foot>
        </>
      ) : state.kind === "failed" ? (
        <>
          <Said role="alert" testID="bot-run-order-failed">Couldn’t load logins. Try again.</Said>
          <Foot><SolidButton label="Retry" size="lg" onPress={control.reload} testID="bot-run-order-retry" /></Foot>
        </>
      ) : (
        <Order key={`${state.order.revision} ${state.saved ?? 0}`} order={state.order} saved={state.saved !== undefined} control={control} refocus={() => keepFocus(root.current)} />
      )}
    </View>
  );
}

/** What to focus once a move or a tick has redrawn the list. */
type Focus = `${ProviderId}-${"up" | "down" | "use"}`;

function Order({ order, saved: justSaved, control, refocus }: { order: RunOrder; saved: boolean; control: OrderControl; refocus: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const known = [...order.backups, ...order.available];
  const saved = order.backups.map((each) => each.id);
  const [backups, setBackups] = useState<readonly ProviderId[]>(saved);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ error: string; stale?: boolean } | null>(null);
  const [heard, setHeard] = useState("");
  const targets = useRef(new Map<Focus, View | null>());
  const focusNext = useRef<Focus | null>(null);
  const target = (id: Focus) => (view: View | null) => {
    targets.current.set(id, view);
  };
  // A moved row's arrow loses the focus with its place in the page, and one at an end is off: focus goes on from there.
  useEffect(() => {
    const id = focusNext.current;
    focusNext.current = null;
    if (id === null || Platform.OS !== "web") return;
    const box = targets.current.get(id) as unknown as HTMLElement | null | undefined;
    box?.querySelector<HTMLElement>('[role="button"], [role="checkbox"]')?.focus();
  }, [backups]);

  // Back from a save the list is drawn again: a screen reader hears so.
  useEffect(() => {
    if (!justSaved) return;
    setHeard("Saved");
    if (Platform.OS !== "web") AccessibilityInfo.announceForAccessibility("Saved");
  }, [justSaved]);
  const land = useRef(refocus);
  land.current = refocus;
  useEffect(() => {
    if (problem !== null) land.current();
  }, [problem]);

  const changed = backups.join() !== saved.join();
  const change = (next: readonly ProviderId[], words: string, focus: Focus) => {
    focusNext.current = focus;
    setBackups(next);
    setProblem(null);
    setHeard(words);
    if (Platform.OS !== "web") AccessibilityInfo.announceForAccessibility(words);
  };
  const first = order.main.position === null ? 1 : 2;
  const move = (provider: Provider, by: -1 | 1) => {
    const from = backups.indexOf(provider.id);
    const to = from + by;
    const next = backups.filter((id) => id !== provider.id);
    next.splice(to, 0, provider.id);
    const way = by === -1 ? "up" : "down";
    const ends = to === (by === -1 ? 0 : backups.length - 1);
    change(next, `${provider.name} moved to position ${to + first}`, `${provider.id}-${ends ? (way === "up" ? "down" : "up") : way}`);
  };
  const toggle = (provider: Provider) => {
    const on = backups.includes(provider.id);
    change(
      on ? backups.filter((id) => id !== provider.id) : [...backups, provider.id],
      on ? `${provider.name} is no longer a backup` : `${provider.name} added at position ${backups.length + first}`,
      `${provider.id}-use`,
    );
  };
  const save = async () => {
    setBusy(true);
    const why = await control.save(backups, order.revision);
    setBusy(false);
    setProblem(why);
  };

  const editable = order.sharing && order.sharedLogins > 0;
  const rows = backups.flatMap((id) => known.filter((each) => each.id === id));
  const unused = editable ? known.filter((each) => !backups.includes(each.id)) : [];
  const drops = dropWords(order.drops, order.environment, changed);
  const nothing = order.main.position === null && rows.length === 0;

  return (
    <>
      {nothing ? null : (
        <List ordered testID="bot-run-order-list">
          <Row provider={order.main} number={order.main.position} line={usesLine(order.main, true)} {...(order.harnessChanges ? { hint: "Change the main one in Harness" } : {})} />
          {rows.map((each, index) => (
            <Row key={each.id} provider={each} number={index + first} line={usesLine(each, false)} {...(editable ? { use: { on: true, busy, press: () => toggle(each), target: target(`${each.id}-use`) } } : {})}>
              {editable ? (
                <>
                  <Arrow way="up" name={each.name} off={busy || index === 0} press={() => move(each, -1)} target={target(`${each.id}-up`)} id={each.id} />
                  <Arrow way="down" name={each.name} off={busy || index === rows.length - 1} press={() => move(each, 1)} target={target(`${each.id}-down`)} id={each.id} />
                </>
              ) : null}
            </Row>
          ))}
        </List>
      )}
      {editable && rows.length === 0 ? <Said testID="bot-run-order-none">{`No backups. If every ${order.main.name} login hits its limit, this bot has nothing else to try.`}</Said> : null}
      {unused.length === 0 ? null : (
        <View>
          <RowText role="heading" aria-level={3} style={styles.heading}>Not used</RowText>
          <List testID="bot-run-order-unused">
            {unused.map((each) => (
              <Row key={each.id} provider={each} number={null} line={usesLine(each, false)} use={{ on: false, busy, press: () => toggle(each), target: target(`${each.id}-use`) }} />
            ))}
          </List>
        </View>
      )}
      {order.sharedLogins === 0 ? (
        <Said testID="bot-run-order-empty">
          {order.environment === null ? "This bot has no environment. Pick one with a login to set a run order." : `No logins in ${order.environment} yet. Add one in the environment to set a run order.`}
        </Said>
      ) : null}
      {order.sharedLogins > 0 && !order.sharing ? <Said testID="bot-run-order-cost">If you switch, this bot will use the shared logins first. Its work will count against their plans.</Said> : null}
      {order.sharedLogins > 0 && drops !== null ? <Said testID="bot-run-order-drops">{drops}</Said> : null}
      {problem === null ? null : <Said role="alert" testID="bot-run-order-problem">{problem.stale === true ? `${problem.error.replace(/'/g, "’")}${changed ? " Your changes here will be lost." : ""}` : `${problem.error} ${order.sharing ? "Your changes are still here." : "Nothing changed."}`}</Said>}
      <Foot>
        {problem?.stale === true ? (
          <SolidButton label="Reload" size="lg" onPress={control.reload} testID="bot-run-order-reload" />
        ) : order.sharedLogins > 0 && !order.sharing ? (
          <SolidButton label={busy ? "Saving…" : problem === null ? "Use shared logins" : "Try again"} size="lg" disabled={busy} onPress={() => void save()} testID="bot-run-order-share" />
        ) : (
          <SolidButton label={busy ? "Saving…" : problem === null ? "Save changes" : "Try again"} size="lg" disabled={busy || !changed || !editable} onPress={() => void save()} testID="bot-run-order-save" />
        )}
        {editable ? <Text variant="treeMeta" testID="bot-run-order-changed">{changed ? "Unsaved changes" : justSaved ? "Saved" : "No changes"}</Text> : null}
      </Foot>
      {order.sharedLogins === 0 ? null : <Text variant="treeMeta">Applies on next run</Text>}
      <View role="status" aria-live="polite" style={styles.heard} testID="bot-run-order-heard">
        <Text variant="treeMeta">{heard}</Text>
      </View>
    </>
  );
}

/** A real `<ol>` in a browser, which react-native-web has no role for; `list-style: none` alone drops it in Safari. */
function List({ ordered = false, testID, children }: { ordered?: boolean; testID: string; children: ReactNode }) {
  if (Platform.OS !== "web") return <View role="list" testID={testID}>{children}</View>;
  return createElement(ordered ? "ol" : "ul", { role: "list", "data-testid": testID, style: { listStyle: "none", margin: 0, padding: 0 } }, children);
}

interface Use {
  on: boolean;
  busy: boolean;
  press: () => void;
  target: (view: View | null) => void;
}

function Row({ provider, number, line, hint, use, children }: { provider: Provider; number: number | null; line: string; hint?: string; use?: Use; children?: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View role="listitem" style={styles.row} testID={`bot-run-order-${provider.id}`}>
      <RowText style={styles.number}>{number === null ? "" : String(number)}</RowText>
      <View style={styles.who}>
        <RowText style={styles.name}>{provider.name}</RowText>
        <Text variant="treeMeta">{line}</Text>
        {hint === undefined ? null : <Text variant="treeMeta">{hint}</Text>}
        {use === undefined ? null : (
          <View ref={use.target}>
            <PressRow role="checkbox" ariaChecked={use.on} disabled={use.busy} accessibilityLabel={`Use ${provider.name} as a backup`} onPress={use.press} style={styles.use} testID={`bot-run-order-use-${provider.id}`}>
              <CheckBox on={use.on} />
              <Text variant="treeMeta" style={styles.useWord}>Use as backup</Text>
            </PressRow>
          </View>
        )}
      </View>
      {children}
    </View>
  );
}

function Arrow({ way, name, id, off, press, target }: { way: "up" | "down"; name: string; id: ProviderId; off: boolean; press: () => void; target: (view: View | null) => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View ref={target}>
      <Button
        label={`Move ${name} ${way}`}
        kind="icon"
        size="md"
        disabled={off}
        onPress={press}
        icon={({ size, color }) => (
          <View style={way === "down" ? styles.down : undefined}>
            <Icon name="arrowUp" size={size} color={color} />
          </View>
        )}
        style={off ? styles.arrowOff : styles.arrow}
        testID={`bot-run-order-${way}-${id}`}
      />
    </View>
  );
}

/** A state or a warning as plain words, in the text color so it is read before the button under it. */
function Said({ children, role, testID }: { children: ReactNode; role?: "alert" | "status"; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <RowText style={styles.said} {...(role === undefined ? {} : { role })} testID={testID}>
      {children}
    </RowText>
  );
}

function Foot({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return <View style={styles.foot} testID="bot-run-order-foot">{children}</View>;
}

// The rows' own editor spacing (`BotRunRows`), kept inside the one box the focus is looked for in.
const EDITOR = { gap: space.x3 } as const;
const ARROW = { width: layout.minTouchTarget, height: layout.minTouchTarget } as const;
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, paddingVertical: space.x3, borderBottomWidth: 1, borderBottomColor: colors.line },
    number: { width: space.x4, color: colors.text },
    who: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
    name: { color: colors.text },
    // PressRow draws the focus ring; the browser's own outline would be a second frame, as in `Button`.
    // That ring stands 3 outside the row: the space above and at the sides keeps it off the words and the box.
    use: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: space.x2, minHeight: layout.minTouchTarget, marginTop: space.x1, marginLeft: -space.x1, paddingHorizontal: space.x1, ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null) },
    useWord: { color: colors.text },
    arrow: { ...ARROW, borderColor: colors.controlLine },
    arrowOff: { ...ARROW, borderColor: colors.controlLine, borderStyle: "dashed" },
    down: { transform: [{ rotate: "180deg" }] },
    heading: { color: colors.text, fontWeight: "600" },
    said: { color: colors.text },
    foot: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x3 },
    // Read by a screen reader as it changes, never drawn.
    heard: { position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 },
  });

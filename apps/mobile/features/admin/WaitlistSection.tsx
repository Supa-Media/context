/**
 * The Waitlist tab: who asked to be let in, and letting them in.
 *
 * Context.LC is invite-only, so this is a chore somebody does most days
 * rather than a figure to read: the list is newest first, each waiting row
 * has its own Let in, and a selection gets Let in and Remove together.
 *
 * Every press is answered with what the server says changed — see
 * `./waitlist` for why the sentence counts `changed` rather than the rows
 * that were pressed. Letting somebody in mails them once, server side, so a
 * second press or an overlapping selection never mails anyone twice.
 */

import { useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import {
  Button,
  Card,
  Notice,
  Text,
  leading,
  radii,
  space,
  useThemedStyles,
  type Colors,
} from "../design";
import { TextLink } from "../design/components/TextLink";
import { pointerType } from "../design/tokens";
import { EmptyNote, NoticeLine, Panel, Skeleton, useCompact } from "./AdminKit";
import { CommunityLinks } from "./CommunityLinks";
import { ReferralsView } from "./ReferralsView";
import { messageFor } from "./SecretDialogs";
import { ViewSwitch } from "../design/components/ViewSwitch";
import { SignupAlerts } from "./SignupAlerts";
import { totalReferrals } from "./referrals";
import type { WAITLIST_PLACES } from "./place";
import { useOwnedOr } from "./useOwnedOr";
import { WaitlistAdd } from "./WaitlistAdd";
import { WaitlistFilter } from "./WaitlistFilter";
import { WaitlistRows } from "./WaitlistRows";
import { WaitlistUntold } from "./WaitlistUntold";
import {
  WAITLIST_FILTERS,
  admittedSentence,
  adsSentence,
  landingSentence,
  people,
  removedSentence,
  type WaitlistStatus,
} from "./waitlist";

/** What the last press did: a sentence, and any pasted entries that were not addresses. */
interface Outcome {
  tone: "ok" | "warn";
  sentence: string;
  invalid: readonly string[];
}

/** The waitlist's own lists, and the referrals beside them. */
export type WaitlistView = WaitlistStatus | "friends";

type WaitlistPlace = (typeof WAITLIST_PLACES)[number];

/** The view an address names (`/admin/waitlist/let-in`); bare is Waiting. */
export function waitlistView(place: string | null): WaitlistView {
  if (place === "let-in") return "admitted";
  if (place === "removed" || place === "friends") return place;
  return "waiting";
}

/** The address segment for a view: the inverse of `waitlistView`, `null` for the default. */
export function waitlistPlace(view: WaitlistView): WaitlistPlace | null {
  if (view === "waiting") return null;
  return view === "admitted" ? "let-in" : view;
}

const VIEWS: readonly { key: WaitlistView; label: string }[] = [
  ...WAITLIST_FILTERS,
  { key: "friends", label: "Invited by friends" },
];

/**
 * `view`/`onView` are the list on show, which the route keeps in the address
 * (`/admin/waitlist/<view>`); without them the tab keeps its own.
 */
export function WaitlistSection(props: { view?: WaitlistView; onView?: (view: WaitlistView) => void } = {}) {
  const styles = useThemedStyles(makeStyles);
  const compact = useCompact();
  const [view, setView] = useOwnedOr<WaitlistView>(props.view, props.onView, "waiting");
  // The waitlist's counts stay on the chips while referrals are showing.
  const status: WaitlistStatus = view === "friends" ? "waiting" : view;
  const friends = view === "friends";
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [search, setSearch] = useState("");
  const [answered, setAnswered] = useState(false);
  // The server scans for each search, so it hears the field once typing pauses.
  const applied = useDebounced(search.trim(), 300);
  const list = useQuery(api.functions.admin.listWaitlist, {
    status,
    ...(applied === "" ? {} : { search: applied }),
    ...(answered ? { answered: true } : {}),
  });
  const filtering = applied !== "" || answered;
  const admit = useMutation(api.functions.admin.admitWaitlist);
  const remove = useMutation(api.functions.admin.removeFromWaitlist);
  const referrals = useQuery(api.functions.admin.listReferrals, {});
  const landing = useQuery(api.functions.admin.waitlistLandingCounts, {});

  // A selection belongs to the list it was made on.
  useEffect(() => setSelected(new Set()), [view]);

  const rows = useMemo(() => list?.rows ?? [], [list]);
  // Only what is still on screen counts: a row somebody else let in drops
  // out of Waiting, and must drop out of the selection with it.
  const picked = useMemo(() => rows.filter((row) => selected.has(row.id)).map((row) => row.id), [rows, selected]);

  async function run(kind: "admit" | "remove", ids: readonly string[]) {
    setBusy(true);
    setOutcome(null);
    try {
      const args = { ids: ids as Id<"waitlist">[] };
      const result = kind === "admit" ? await admit(args) : await remove(args);
      setSelected(new Set());
      setOutcome({
        tone: "ok",
        sentence: kind === "admit" ? admittedSentence(result.changed) : removedSentence(result.changed),
        invalid: [],
      });
    } catch (caught) {
      setOutcome({ tone: "warn", sentence: messageFor(caught, "That did not work. Try again."), invalid: [] });
    } finally {
      setBusy(false);
    }
  }

  const toggle = (id: string) =>
    setSelected((was) => {
      const next = new Set(was);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = () =>
    setSelected(picked.length === rows.length ? new Set() : new Set(rows.map((row) => row.id)));

  const counts = list?.counts;
  const landingLine = landing === undefined ? null : landingSentence(landing);
  const adsLine = landing === undefined ? null : adsSentence(landing);
  return (
    <View style={styles.section}>
      <View style={[styles.head, compact && styles.headCompact]}>
        <View style={styles.titles}>
          <Text variant="rowTitle" role="heading" aria-level={2} style={styles.title}>
            Waitlist
          </Text>
          <Text variant="meta" style={compact ? styles.textCompact : null}>
            People who asked to be let in, by email or phone. Letting someone in tells them: an email, or a text if they joined by phone.
          </Text>
        </View>
        {adding || friends ? null : (
          <Button
            label="Add people"
            variant="dialogPrimary"
            onPress={() => {
              setOutcome(null);
              setAdding(true);
            }}
            style={compact ? styles.addCompact : styles.add}
            testID="admin-waitlist-add-open"
          />
        )}
      </View>

      <SignupAlerts />
      <WaitlistUntold onDone={(tone, sentence) => setOutcome({ tone, sentence, invalid: [] })} />

      {adding ? (
        <WaitlistAdd
          onClose={() => setAdding(false)}
          onDone={(sentence, invalid) => {
            setAdding(false);
            setOutcome({ tone: invalid.length > 0 ? "warn" : "ok", sentence, invalid });
          }}
        />
      ) : null}

      {outcome ? (
        <Notice tone={outcome.tone} testID="admin-waitlist-outcome">
          <NoticeLine mark={outcome.tone === "ok" ? "✓" : "!"} tone={outcome.tone}>
            {outcome.sentence}
            {outcome.invalid.length > 0
              ? ` Not an email or a phone with its country code, so skipped: ${outcome.invalid.join(", ")}.`
              : ""}
          </NoticeLine>
        </Notice>
      ) : null}

      <ViewSwitch
        options={VIEWS.map((entry) => ({
          value: entry.key,
          label: entry.label,
          count:
            entry.key === "friends"
              ? referrals === undefined
                ? null
                : totalReferrals(referrals.counts)
              : entry.key === "removed" || counts === undefined
                ? null
                : counts[entry.key],
        }))}
        value={view}
        onChange={setView}
        label="Waitlist"
        wrap
        testID="admin-waitlist-filter"
      />

      {friends ? <ReferralsView list={referrals} /> : null}

      {!friends && landingLine !== null ? (
        <Text variant="meta" style={compact ? styles.textCompact : null} testID="admin-waitlist-landing">
          {landingLine}
        </Text>
      ) : null}
      {!friends && adsLine !== null ? (
        <Text variant="meta" style={compact ? styles.textCompact : null} testID="admin-waitlist-ads">
          {adsLine}
        </Text>
      ) : null}

      {friends ? null : (
        <WaitlistFilter
          search={search}
          onSearch={setSearch}
          answered={answered}
          onAnswered={setAnswered}
          result={filtering ? (list?.filter ?? null) : null}
          total={counts === undefined || status === "removed" ? null : counts[status]}
        />
      )}

      {!friends && picked.length > 0 ? (
        <View style={[styles.bulk, compact && styles.bulkCompact]} testID="admin-waitlist-bulk">
          <Text style={styles.bulkCount}>{picked.length} selected</Text>
          <View style={styles.bulkActions}>
            <Button
              label="Let in"
              accessibilityLabel={`Let ${people(picked.length)} in`}
              variant="dialogPrimary"
              disabled={busy}
              onPress={() => run("admit", picked)}
              testID="admin-waitlist-bulk-admit"
            />
            {status === "waiting" ? (
              <Button
                label="Remove"
                accessibilityLabel={`Remove ${people(picked.length)}`}
                variant="danger"
                disabled={busy}
                onPress={() => run("remove", picked)}
                testID="admin-waitlist-bulk-remove"
              />
            ) : null}
            <TextLink label="Clear" onPress={() => setSelected(new Set())} />
          </View>
        </View>
      ) : null}

      {friends ? null : list === undefined ? (
        <Card>
          <Skeleton width={120} height={14} />
          <Skeleton width="100%" height={120} style={styles.skGap} />
        </Card>
      ) : (
        <Panel flush>
          {rows.length === 0 && filtering ? (
            <View style={styles.noMatch} testID="admin-waitlist-no-match">
              <Text variant="meta">
                {applied !== "" ? `No answers mention “${applied}”.` : "Nobody here has answered yet."}
              </Text>
              <TextLink
                label={applied !== "" ? "Clear search" : "Show everyone"}
                onPress={() => {
                  setSearch("");
                  setAnswered(false);
                }}
              />
            </View>
          ) : rows.length === 0 ? (
            <EmptyNote
              title={
                status === "waiting"
                  ? "Nobody is waiting"
                  : status === "admitted"
                    ? "Nobody has been let in yet"
                    : "Nobody has been removed"
              }
              testID="admin-waitlist-empty"
            />
          ) : (
            <WaitlistRows
              rows={rows}
              status={status}
              highlight={applied}
              actions={{
                // Let in is the errand on Waiting, and the undo on Removed.
                selectable: status !== "admitted",
                selected,
                onToggle: toggle,
                onToggleAll: toggleAll,
                onAdmit: status === "waiting" ? (id) => run("admit", [id]) : undefined,
                busy,
              }}
            />
          )}
        </Panel>
      )}

      {!friends && list?.more ? (
        <Text variant="foot" style={compact ? styles.textCompact : null}>
          Showing the newest {rows.length}.
        </Text>
      ) : null}

      <CommunityLinks />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { gap: space.x4 },
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x3 },
    headCompact: { flexDirection: "column", alignItems: "stretch" },
    titles: { flexShrink: 1, gap: 2 },
    title: { fontSize: pointerType.lede, lineHeight: leading(pointerType.lede, 1.4) },
    add: { paddingVertical: 6, paddingHorizontal: 13 },
    addCompact: { alignSelf: "stretch", paddingVertical: 11 },
    textCompact: { fontSize: pointerType.ui, lineHeight: leading(pointerType.ui, 1.55) },

    bulk: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: space.x3,
      paddingVertical: space.x2,
      paddingHorizontal: space.x4,
      borderRadius: radii.card,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surface,
    },
    bulkCompact: { flexWrap: "wrap" },
    bulkCount: {
      fontSize: pointerType.ui,
      lineHeight: leading(pointerType.ui, 1.55),
      fontWeight: "600",
      color: colors.text,
      fontVariant: ["tabular-nums"],
    },
    bulkActions: { flexDirection: "row", alignItems: "center", gap: space.x2 },

    skGap: { marginTop: 18 },
    noMatch: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x2, padding: space.x4 },
  });

/** `value`, once it has stopped changing for `ms`. */
function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

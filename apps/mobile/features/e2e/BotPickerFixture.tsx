import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { FolderView } from "../console/files/FolderView";
import type { FolderPageHost } from "../console/files/folderPage/FolderPage";
import type { ListNote } from "../console/files/listBlock/model";
import type { FileEntry, FolderListing } from "../console/files/types";
import { useColors } from "../design/theme";
import { drawRebuiltAreas } from "./areaPieces";
import { LOGOS } from "./BotsPageFixture";
import { FEW_NOTES, FEW_READINGS } from "./fewAreas";

/**
 * `screen=bot-picker`: the Areas page of a busy shared workspace, for the area side panel's Owner and Delegate
 * pickers: two people's bots (some with logos, one named in lower case as typed), Tex, and the plain agents a
 * workspace collects. The Areas are dense, as the mock: five top-level areas with one to three sub-areas each,
 * and a reading for every one but the design area, which says "No metric yet". Fake names only. Writes land in
 * memory; nothing here reaches a gateway. `rebuilt=1` draws the list and the chart as the Areas app does, `areas=none` a
 * workspace with no areas yet, `reader=1` somebody who may only read, and `states=1` what the dense page
 * lacks (`areas=few` is a small workspace instead, `fewAreas.ts`): an objective at the top, Growth with projects, notes and a rule, a target only proposed and a metric with no reading.
 */
const BOTS: [string, string, string, string][] = [
  ["finance", "Finance", "@ada", "grok"],
  ["grok-bot", "Grok Bot", "@ada", "grok"],
  ["atlas", "Atlas", "@ada", "claude"],
  ["ledger", "Ledger", "@ada", "grok"],
  ["relay", "relay", "@ada", "hermes"],
  ["scout", "Scout", "@ada", "antigravity"],
  ["socials", "Socials", "@lin", "grok"],
  ["muse", "Muse", "@lin", "muse"],
  ["quill", "Quill", "@lin", "grok"],
  ["pixel", "Pixel", "@lin", "grok"],
  ["juno", "Juno", "@lin", "claude"],
  ["sage", "sage", "@lin", "grok"],
];
const PLAIN = ["Architect", "Capabilities", "Pipeline", "Reviewer", "Speed", "Velocity"];

/** Top-level areas: five with a metric and one with none ("No metric yet", the design area). */
const AREAS: [string, Record<string, unknown>][] = [
  ["growth", { owner: "@lin", delegate: "Socials", modes: ["Visionary"], metric: "Weekly signups", target: "at least 100" }],
  ["finance", { owner: "Finance", metric: "Net burn", target: "under $600" }],
  ["product", { owner: "@ada", delegate: "Atlas", metric: "Weekly deploys", target: "at least 300" }],
  ["operations", { owner: "Grok Bot", modes: ["Manager"], metric: "Tickets closed", target: "at least 40" }],
  ["design", { owner: "Juno" }],
  ["devops", { owner: "Ledger", metric: "Uptime", target: "at least 99.9%" }],
  // A busy workspace's long list, so the page fills a window (fake names only).
  ["research", { owner: "@ada", delegate: "Scout" }],
  ["support", { owner: "relay" }],
  ["marketing", { owner: "@lin", delegate: "Quill" }],
  ["partnerships", { owner: "@ada" }],
  ["hiring", { owner: "@lin", delegate: "sage" }],
  ["legal", { owner: "Grok Bot", delegate: "Ledger" }],
  ["brand", { owner: "Muse" }],
  ["content", { owner: "Pixel", delegate: "Quill" }],
  ["events", { owner: "@lin" }],
  ["security", { owner: "Atlas", delegate: "Ledger" }],
  ["data", { owner: "@ada", delegate: "Atlas" }],
  ["community", { owner: "Socials" }],
  // Nobody holds it, under a long name: its box offers an owner.
  ["customer-education-and-certification", {}],
];

/** Sub-areas by parent: each has its own about.md, owner and metric. Mix: exceeds, on pace, under, a broken limit. */
const SUB_AREAS: [string, string, Record<string, unknown>][] = [
  ["growth", "paid-ads", { owner: "@lin", metric: "Cost per signup", target: "under $40" }],
  ["growth", "referrals", { owner: "Socials", metric: "Referral signups", target: "at least 300 by 2026-12-31" }],
  ["finance", "payroll", { metric: "Payroll run on time", target: "100%" }],
  ["finance", "receivables", { owner: "Finance", metric: "Collected revenue", target: "at least 50000 by 2026-12-31" }],
  ["product", "checkout", { owner: "@ada", metric: "Checkout errors", target: "0" }],
  ["product", "search", { owner: "Atlas", metric: "Search p95", target: "under 800 ms" }],
  ["operations", "support", { owner: "Socials", metric: "First reply", target: "under 2 h" }],
  ["devops", "ci-cd", { owner: "Ledger", metric: "Build minutes", target: "under 10 min" }],
  ["devops", "backups", { owner: "Ledger", metric: "Restore drills", target: "at least 4" }],
  ["design", "system", { owner: "Juno", metric: "Components shipped", target: "at least 12" }],
];

/** Each area's readings, as its metrics.csv: folder, metric, value, date. Oldest first where a pace line starts. */
const READINGS: [string, string, string, string][] = [
  ["areas", "Weekly actives", "320", "2026-12-08"],
  ["areas/brand", "Mentions", "31", "2026-12-08"],
  ["areas/growth", "Weekly signups", "186", "2026-12-08"],
  ["areas/growth/paid-ads", "Cost per signup", "$52", "2026-12-08"],
  ["areas/growth/referrals", "Referral signups", "40", "2026-10-01"],
  ["areas/growth/referrals", "Referral signups", "260", "2026-12-08"],
  ["areas/finance", "Net burn", "$412", "2026-12-08"],
  ["areas/finance/payroll", "Payroll run on time", "100%", "2026-12-08"],
  ["areas/finance/receivables", "Collected revenue", "10000", "2026-10-01"],
  ["areas/finance/receivables", "Collected revenue", "20000", "2026-12-08"],
  ["areas/product", "Weekly deploys", "412", "2026-12-08"],
  ["areas/product/checkout", "Checkout errors", "3", "2026-12-08"],
  ["areas/product/search", "Search p95", "620 ms", "2026-12-08"],
  ["areas/operations", "Tickets closed", "36", "2026-12-08"],
  ["areas/operations/support", "First reply", "3 h", "2026-12-08"],
  ["areas/devops", "Uptime", "99.95%", "2026-12-08"],
  ["areas/devops/ci-cd", "Build minutes", "8 min", "2026-12-08"],
  ["areas/devops/backups", "Restore drills", "2", "2026-12-08"],
  ["areas/design/system", "Components shipped", "12", "2026-12-08"],
];

/** The metrics.csv text of an area folder, or null when it has no readings. */
function sheetFor(folder: string, readings: typeof READINGS): string | null {
  const rows = readings.filter(([at]) => at === folder);
  if (rows.length === 0) return null;
  return ["metric,value,date", ...rows.map(([, metric, value, date]) => `${metric},${value},${date}`)].join("\n");
}

const NOTES: ListNote[] = [
  { path: "areas/about.md", properties: { agents: [...BOTS.map(([, name]) => name), ...PLAIN] } },
  ...BOTS.map(([slug, name, whose, kind]) => ({
    path: `bots/${slug}/about.md`,
    properties: {
      holder: name,
      kind: "agent",
      bot: kind,
      belongs_to: whose,
      reach: kind === "grok" ? "webhook" : "mail",
      ...(LOGOS[slug] === undefined ? {} : { avatar: `upload-${slug}.png` }),
    },
  })),
  // Each person's executive assistant, so an area reads that or "Acts for owner" by who its line names.
  { path: "areas/people/ada.md", properties: { holder: "@ada", kind: "person", delegate: "Atlas" } } as ListNote,
  { path: "areas/people/lin.md", properties: { holder: "@lin", kind: "person", delegate: "Socials" } } as ListNote,
  ...AREAS.map(([slug, props]) => ({ path: `areas/${slug}/about.md`, properties: props }) as ListNote),
  ...SUB_AREAS.map(([parent, slug, props]) => ({ path: `areas/${parent}/${slug}/about.md`, properties: props }) as ListNote),
];

const STATE_LINES: Record<string, Record<string, unknown>> = {
  "areas/about.md": { owner: "@ada", delegate: "Atlas", metric: "Weekly actives", target: "at least 500" },
  "areas/growth/about.md": { contributes: "drives", approvals: ["Spend over $500"] },
  "areas/brand/about.md": { metrics: ["Mentions \u00b7 proposed target at least 50"] },
  "areas/community/about.md": { metric: "New members", target: "at least 25" },
};
/** What serves Growth, and what is kept in it: every kind of row the side panel has. */
const PANEL_NOTES = ([
  ["projects/referral-codes/about.md", { status: "In progress", owner: "@ada", area: "areas/growth" }],
  ["projects/landing-page-for-the-spring-campaign-in-three-languages/about.md", { status: "In progress", owner: "Socials", area: "areas/growth/paid-ads" }],
  ["projects/newsletter/about.md", { status: "Not started", area: "areas/growth" }],
  ["projects/launch-video/about.md", { status: "Done", owner: "@lin", area: "areas/growth" }],
  ["projects/pricing/about.md", { status: "In progress", owner: "@ada" }],
  ["projects/uptime-page/about.md", { status: "Not started", area: "areas/devops" }],
  ["areas/growth/launch-checklist.md", {}],
  ["areas/growth/channels.page.md", {}],
] as [string, Record<string, unknown>][]).map(([path, properties]) => ({ path, properties }) as ListNote);
const STATES = [...PANEL_NOTES, ...NOTES].map((note) => (STATE_LINES[note.path] === undefined ? note : ({ path: note.path, properties: { ...note.properties, ...STATE_LINES[note.path] } } as ListNote)));

const entry = (kind: "file" | "folder", path: string, name: string): FileEntry => ({
  kind,
  path,
  name,
  visibility: "team",
  inherited: "team",
  exception: false,
  readOnly: false,
});
const LISTING: FolderListing = {
  path: "areas",
  folderDefault: "team",
  entries: AREAS.map(([slug]) => entry("folder", `areas/${slug}`, slug)),
  truncated: false,
  manifestUsable: true,
};

export function BotPickerFixture({ rebuilt = false, none = false, few = false, reader = false, states = false }: { rebuilt?: boolean; none?: boolean; few?: boolean; reader?: boolean; states?: boolean }) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const [notes, setNotes] = useState(() => (few ? FEW_NOTES : states ? STATES : none ? NOTES.filter((note) => !/^areas\/(?!people)[^/]+\/.*about\.md$/.test(note.path)) : NOTES));
  const host = useMemo<FolderPageHost>(() => {
    const write = (path: string, changes: readonly (readonly [string, unknown])[]) =>
      setNotes((was) => {
        const found = was.find((note) => note.path === path);
        const properties = { ...(found?.properties ?? {}) } as Record<string, unknown>;
        for (const [key, value] of changes)
          if (value === null) delete properties[key];
          else properties[key] = value;
        return [...was.filter((note) => note.path !== path), { path, properties } as ListNote];
      });
    return {
      workspaceId: "ws_fixture",
      people: ["Ada", "Lin"],
      me: ["@ada"],
      source: {
        load: async () => ({ notes, complete: true }),
        readBody: async (path: string) => {
          const folder = path.endsWith("/metrics.csv") ? path.slice(0, -"/metrics.csv".length) : null;
          const text = folder === null ? null : sheetFor(folder, few ? FEW_READINGS : READINGS);
          return text === null ? null : { text, encrypted: false };
        },
        searchOwners: async () => ({
          people: [
            { value: "@ada", name: "Ada", isMe: true },
            { value: "@lin", name: "Lin", isMe: false },
          ],
          agents: [],
          truncated: false,
        }),
        readPicture: async (card: string) => LOGOS[card.split("/")[1] ?? ""] ?? null,
        ...(reader
          ? {}
          : {
              setProperty: async (path: string, key: string, value: string | null) => (write(path, [[key, value]]), null),
              setProperties: async (path: string, changes: readonly (readonly [string, unknown])[]) => (write(path, changes), null),
            }),
      },
    } as unknown as FolderPageHost;
  }, [notes, reader, few]);
  drawRebuiltAreas(rebuilt);
  return (
    <ScrollView style={[styles.page, { backgroundColor: colors.surface }]} contentContainerStyle={{ padding: width < 700 ? 16 : 32 }}>
      <View style={styles.inner}>
        <FolderView entry={entry("folder", "areas", "areas")} listing={LISTING} canSetVisibility={!reader} contextLabel="@acme" onSelect={() => {}} page={host} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({ page: { flex: 1 }, inner: { width: "100%" } });

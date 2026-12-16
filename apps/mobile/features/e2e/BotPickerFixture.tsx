import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { FolderView } from "../console/files/FolderView";
import type { FolderPageHost } from "../console/files/folderPage/FolderPage";
import type { ListNote } from "../console/files/listBlock/model";
import type { FileEntry, FolderListing } from "../console/files/types";
import { useColors } from "../design/theme";
import { LOGOS } from "./BotsPageFixture";

/**
 * `screen=bot-picker`: the Areas page of a busy shared workspace, for the area side panel's Owner and Delegate
 * pickers: two people's bots (some with logos, one named in lower case as typed), Tex, and the plain agents a
 * workspace collects. Fake names only. Writes land in memory; nothing here reaches a gateway.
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

const AREAS: [string, Record<string, unknown>][] = [
  ["growth", { owner: "@lin", delegate: "Socials", modes: ["Visionary"] }],
  ["finance", { owner: "Finance" }],
  ["product", { owner: "@ada", delegate: "Atlas" }],
  ["operations", { owner: "Grok Bot" }],
  ["design", { owner: "Juno" }],
  ["devops", { owner: "Ledger" }],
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
];

const NOTES: ListNote[] = [
  { path: "areas/about.md", properties: { agents: [...BOTS.map(([, name]) => name), ...PLAIN] } },
  ...BOTS.map(([slug, name, whose, kind]) => ({
    path: `bots/${slug}/about.md`,
    properties: { holder: name, kind: "agent", bot: kind, belongs_to: whose, reach: kind === "grok" ? "webhook" : "mail", ...(LOGOS[slug] === undefined ? {} : { avatar: `upload-${slug}.png` }) },
  })),
  ...AREAS.map(([slug, props]) => ({ path: `areas/${slug}/about.md`, properties: props }) as ListNote),
];

const entry = (kind: "file" | "folder", path: string, name: string): FileEntry => ({ kind, path, name, visibility: "team", inherited: "team", exception: false, readOnly: false });
const LISTING: FolderListing = { path: "areas", folderDefault: "team", entries: AREAS.map(([slug]) => entry("folder", `areas/${slug}`, slug)), truncated: false, manifestUsable: true };

export function BotPickerFixture() {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const [notes, setNotes] = useState(NOTES);
  const host = useMemo<FolderPageHost>(() => {
    const write = (path: string, changes: readonly (readonly [string, unknown])[]) =>
      setNotes((was) => {
        const found = was.find((note) => note.path === path);
        const properties = { ...(found?.properties ?? {}) } as Record<string, unknown>;
        for (const [key, value] of changes) if (value === null) delete properties[key];
        else properties[key] = value;
        return [...was.filter((note) => note.path !== path), { path, properties } as ListNote];
      });
    return {
      workspaceId: "ws_fixture",
      people: ["Ada", "Lin"],
      me: ["@ada"],
      source: {
        load: async () => ({ notes, complete: true }),
        readBody: async () => null,
        searchOwners: async () => ({ people: [{ value: "@ada", name: "Ada", isMe: true }, { value: "@lin", name: "Lin", isMe: false }], agents: [], truncated: false }),
        readPicture: async (card: string) => LOGOS[card.split("/")[1] ?? ""] ?? null,
        setProperty: async (path: string, key: string, value: string | null) => (write(path, [[key, value]]), null),
        setProperties: async (path: string, changes: readonly (readonly [string, unknown])[]) => (write(path, changes), null),
      },
    } as unknown as FolderPageHost;
  }, [notes]);
  return (
    <ScrollView style={[styles.page, { backgroundColor: colors.surface }]} contentContainerStyle={{ padding: width < 700 ? 16 : 32 }}>
      <View style={styles.inner}>
        <FolderView entry={entry("folder", "areas", "areas")} listing={LISTING} canSetVisibility contextLabel="@acme" onSelect={() => {}} page={host} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({ page: { flex: 1 }, inner: { width: "100%" } });

import { ScrollView, StyleSheet, View } from "react-native";
import { VaultList, type VaultActions } from "../console/vault/VaultList";
import { useThemedStyles, type Colors } from "../design/theme";
import type { VaultEntry } from "../vault/vaultSettings";

/**
 * The Vault in the right rail's side panel, full of keys, for screenshots:
 * `/e2e-fixture?screen=vault-panel`. Eight keys in mixed states (ready, waiting
 * for a yes, not used for a long time, never used, and no AI at all), drawn in
 * a 340-wide column on the page background. Every name, host and address is
 * invented, and nothing reaches a key: the list is narrow, so no key is opened,
 * and the link and value calls only refuse if somebody picks one.
 */

const NOW = Date.UTC(2026, 9, 16, 12);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const claude = { id: "client-claude", name: "Claude Code", at: NOW - 3 * DAY, mine: true };
const chatgpt = { id: "client-chatgpt", name: "ChatGPT", at: NOW - 5 * DAY, mine: true };
const cursor = { id: "client-cursor", name: "Cursor", at: NOW - 40 * DAY, mine: true };

function proxyFor(host: string, options: Partial<NonNullable<VaultEntry["proxy"]>>): NonNullable<VaultEntry["proxy"]> {
  return { host, style: "bearer", name: null, ask: true, clients: [], uses: [], refused: [], waiting: 0, ...options };
}

function key(entryId: string, name: string, savedAt: number, extra: Partial<VaultEntry>): VaultEntry {
  return {
    entryId,
    type: "secret",
    name,
    sites: [],
    envs: [],
    shared: false,
    proxy: null,
    savedAt,
    savedByYou: true,
    ...extra,
  };
}

const entries: VaultEntry[] = [
  key("v-fixture-01", "Stripe test key", NOW - 20 * DAY, {
    envs: ["test"],
    proxy: proxyFor("api.example.com", {
      clients: [claude],
      uses: [{ id: claude.id, name: claude.name, count: 31, at: NOW - 4 * MIN, method: "GET", path: "/v1/customers" }],
    }),
  }),
  key("v-fixture-02", "Convex deploy key", NOW - 12 * DAY, {
    envs: ["dev"],
    proxy: proxyFor("deploy.example.com", { clients: [chatgpt], waiting: 1 }),
  }),
  key("v-fixture-03", "Example Bank login", NOW - 30 * DAY, {
    type: "login",
    sites: ["bank.example.test"],
  }),
  key("v-fixture-04", "Postmark sandbox token", NOW - 6 * DAY, {
    envs: ["sandbox"],
    proxy: proxyFor("mail.example.com", {}),
  }),
  key("v-fixture-05", "Example Cloud API key", NOW - 9 * DAY, {
    envs: ["prod"],
    proxy: proxyFor("cloud.example.com", { clients: [chatgpt] }),
  }),
  key("v-fixture-06", "Old staging key", NOW - 120 * DAY, {
    envs: ["staging"],
    proxy: proxyFor("staging.example.com", {
      clients: [cursor],
      uses: [{ id: cursor.id, name: cursor.name, count: 2, at: NOW - 40 * DAY, method: "GET", path: "/v1/status" }],
    }),
  }),
  key("v-fixture-07", "GitHub deploy token", NOW - 3 * DAY, {
    envs: ["prod"],
    proxy: proxyFor("api.example.dev", {
      clients: [claude],
      uses: [{ id: claude.id, name: claude.name, count: 4, at: NOW - 35 * MIN, method: "POST", path: "/repos/example/app" }],
    }),
  }),
  key("v-fixture-08", "Acme Mail password", NOW - 50 * DAY, {}),
];

/** The panel's actions, from fixed fakes: the list reads them, and nothing is saved, shared or revealed. */
const actions: VaultActions = {
  list: async () => entries,
  cutOff: async (entryId) => entries.find((entry) => entry.entryId === entryId)!,
  allow: async (entryId) => entries.find((entry) => entry.entryId === entryId)!,
  link: async () => "fixture-token",
  calls: {
    describe: async () => {
      throw new Error("The vault fixture opens no key.");
    },
    save: async () => {
      throw new Error("The vault fixture saves nothing.");
    },
    reveal: async () => {
      throw new Error("The vault fixture reveals nothing.");
    },
  },
};

/** The vault list alone, for a frame's right panel (`RailFrameFixture`). */
export function VaultPanelBody() {
  return <VaultList actions={actions} now={new Date(NOW)} layoutWidth={340} />;
}

export function VaultPanelFixture() {
  const styles = useThemedStyles(makeStyles);
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View style={styles.panel}>
        <VaultList actions={actions} now={new Date(NOW)} layoutWidth={340} />
      </View>
    </ScrollView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flexGrow: 1, backgroundColor: colors.ground, paddingVertical: 40, paddingHorizontal: 16, alignItems: "center" },
    // The panel's body: 340 wide, 14 at the sides and 18 at the top and bottom, on the surface.
    panel: { width: 340, backgroundColor: colors.surface, paddingHorizontal: 14, paddingVertical: 18 },
  });

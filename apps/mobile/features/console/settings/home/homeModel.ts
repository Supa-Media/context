/**
 * What the one-page settings home shows, as data: its sections and each
 * row's name, its value and its one action (Dev2, 2026-11-13: rebuilt from the
 * reviewed prototype after "way too much jargon and slop text" and "the
 * layout is horrendous").
 *
 * Pure, so a test can read the page without drawing it. `SettingsHome` draws
 * exactly this and decides nothing of its own beyond how a row looks.
 *
 * ## A row is a name, its value and one action
 *
 * The line under a row's name is the setting's *value* ("3 people", "Free",
 * "fixture-person-1@context.lc"), never a sentence about what the setting is. A row with
 * no value to state shows its name alone. A row either does its thing in
 * place (copy, pick a look, download, sign out) or opens the page that holds
 * the rest of it, and never carries two buttons.
 *
 * ## Everything above the Workspace section follows you
 *
 * Account, Tex and AI apps are this person's, the same in every
 * workspace. The Workspace section is headed by its picker, and every row in
 * it belongs to the workspace picked there (Dev2, 2026-11-12: "no way to
 * switch workspaces or see how settings affect different workspaces").
 *
 * ## Pages reached from another page
 *
 * Meetings, Built-in folders and Custom emoji are rows on General, and
 * Messages backup is a row on Tex's page (`folded` in `sections.ts`; the
 * settings board, approved by the owner, 2026-12-22), so the home stays short.
 *
 * ## Titles are the pages' own names
 *
 * A row opening a page is titled with that page's name ("People & sharing",
 * "Vault", "General"), because Tex and the help notes send people to
 * "Settings → People & sharing", and the row is where that path has to land.
 */

import type { SettingsIconName } from "../rows/settingsDrawings";
import { atName } from "../../format";
import { selectedContext, type ConsoleContext, type ConsoleData } from "../../types";
import { settingsPreview } from "../previews";
import { isFoldedSection, type SettingsSectionKey, type SettingsSectionSpec } from "../sections";

/** What the row's one control does. */
export type HomeAction =
  /** Opens that section's page. */
  | { kind: "open"; key: SettingsSectionKey; label: string }
  /** Copies `text`. */
  | { kind: "copy"; text: string }
  /** The look picker, in place. */
  | { kind: "appearance" }
  /** The whole workspace as folders. */
  | { kind: "download" }
  | { kind: "signOut" };

export interface HomeRow {
  id: string;
  title: string;
  /** One line under the title; `null` draws the title alone. */
  line: string | null;
  icon: SettingsIconName;
  action: HomeAction;
}

export interface HomeSection {
  id: string;
  /** Absent on the last section, whose one row says it all. */
  title?: string;
  /**
   * Whom the section's settings reach: every workspace this person has, or
   * only the one picked at the top of the page (Dev2, 2026-11-12: "no way to
   * see how settings affect different workspaces"). Drawn beside the heading.
   */
  scope: "everywhere" | "workspace";
  rows: HomeRow[];
}

export interface HomeInputs {
  data: ConsoleData;
  /** The sections this context has, already filtered (`settingsSectionsFor`). */
  sections: readonly SettingsSectionSpec[];
  /** The Tex line for this person's phone, when one is configured. */
  texLine?: string | null;
  /** Plan and Website, which read subscriptions (`LiveRowValueSource`). */
  live?: { premium?: string | null; website?: string | null };
  /** This person's quiet hours, as they said them to Tex; `null` when unread or off. */
  quietHours?: string | null;
  /** The crash and usage switches in a word: "On", "Off" or "Some on". */
  reports?: string | null;
  canSignOut: boolean;
}

/**
 * What each section's row says about itself when it opens a page.
 *
 * `line` is the fallback when the context has no value to state; a value from
 * `settingsPreview` wins, because "3 people" answers more than a description.
 */
const OPEN_ROWS: Record<SettingsSectionKey, { title: string; line: string; action: string; icon: SettingsIconName }> = {
  profile: { title: "Profile", line: "", action: "Change", icon: "person" },
  tex: { title: "Voice and check-ins", line: "", action: "Change", icon: "chat" },
  messages: { title: "Messages backup", line: "", action: "Manage", icon: "phone" },
  notifications: { title: "Notifications", line: "", action: "Change", icon: "bell" },
  invitations: { title: "Invitations", line: "", action: "View", icon: "mail" },
  feedback: { title: "Crash and usage reports", line: "", action: "Change", icon: "bug" },
  spelling: { title: "Writing", line: "Markdown, spelling", action: "Change", icon: "pencil" },
  organization: { title: "Organization", line: "Positions and areas", action: "Open", icon: "grid" },
  workspace: { title: "General", line: "", action: "Change", icon: "home" },
  sharing: { title: "People & sharing", line: "", action: "Manage", icon: "people" },
  integrations: { title: "Connected apps", line: "", action: "Manage", icon: "grid" },
  activity: { title: "Activity", line: "", action: "View", icon: "clock" },
  premium: { title: "Plan", line: "", action: "Change", icon: "card" },
  storage: { title: "Hosting", line: "", action: "View", icon: "drive" },
  website: { title: "Website", line: "", action: "Change", icon: "globe" },
  meetings: { title: "Meetings", line: "", action: "Change", icon: "mic" },
  folders: { title: "Built-in folders", line: "", action: "Change", icon: "folder" },
  emoji: { title: "Custom emoji", line: "", action: "Manage", icon: "smile" },
  workspaceApps: { title: "Apps", line: "", action: "Manage", icon: "plugin" },
  plugins: { title: "Plugins", line: "", action: "Manage", icon: "plugin" },
};

function openRow(key: SettingsSectionKey, data: ConsoleData, live: HomeInputs["live"]): HomeRow {
  const spec = OPEN_ROWS[key];
  const value =
    key === "premium" ? (live?.premium ?? null)
    : key === "website" ? (data.demo ? "Off" : (live?.website ?? null))
    : key === "integrations" ? integrationsLine(data)
    : key === "profile" ? null
    : settingsPreview(key, data);
  return {
    id: key,
    title: spec.title,
    line: value ?? (spec.line === "" ? null : spec.line),
    icon: spec.icon,
    action: { kind: "open", key, label: spec.action },
  };
}

/** `settingsPreview` says a bare count for this row; on a line it needs its noun. */
function integrationsLine(data: ConsoleData): string | null {
  const count = settingsPreview("integrations", data);
  if (count === null) return null;
  if (count === "None") return "None yet";
  return count === "1" ? "1 app" : `${count} apps`;
}

export function settingsHome({ data, sections, texLine = null, live, quietHours = null, reports = null, canSignOut }: HomeInputs): HomeSection[] {
  const has = (key: SettingsSectionKey) => sections.some((entry) => entry.key === key && !isFoldedSection(entry));
  const open = (key: SettingsSectionKey) => openRow(key, data, live);
  const pick = (keys: readonly SettingsSectionKey[]) => keys.filter(has).map(open);
  const current = selectedContext(data);
  const personal = data.contexts.find((context) => context.kind === "personal" && context.role === "owner");
  const out: HomeSection[] = [];

  /* Account: you, everywhere. */
  const account: HomeRow[] = pick(["profile"]).map((row) => ({ ...row, line: profileLine(data.viewer.name, personal) }));
  account.push({ id: "appearance", title: "Appearance", line: null, icon: "sun", action: { kind: "appearance" } });
  account.push(...pick(["notifications", "invitations", "spelling"]));
  out.push({ id: "account", title: "Account", scope: "everywhere", rows: account });

  /* Tex: his number to copy, and one page for everything he does for you. */
  const tex: HomeRow[] = [];
  if (texLine !== null && texLine !== "") {
    tex.push({ id: "tex-line", title: "Phone number", line: readableLine(texLine), icon: "phone", action: { kind: "copy", text: texLine } });
  }
  tex.push(...pick(["tex"]).map((row) => ({ ...row, line: quietHours === null || quietHours === "" ? null : `Quiet ${quietHours}` })));
  if (tex.length > 0) out.push({ id: "tex", title: "Tex", scope: "everywhere", rows: tex });

  /* AI apps: one connection reaches every workspace this person is in. */
  if (has("integrations")) out.push({ id: "ai", title: "AI apps", scope: "everywhere", rows: pick(["integrations"]) });

  /* The workspace picked at the head of this section; everything in it is that workspace's own. */
  if (current !== null) {
    const general = pick(["workspace"]).map((row) => ({ ...row, line: current.displayName || atName(current.slug) }));
    const rows = [...general, ...pick(["sharing", "organization", "workspaceApps", "website", "premium", "storage", "plugins", "activity"])];
    /* Leaving is never more than one press (non-negotiable #1), and it is this workspace's. */
    rows.push({
      id: "download",
      title: "Download a copy",
      line: current.role === "owner" ? "All notes, as folders" : "Notes you can see, as folders",
      icon: "archive",
      action: { kind: "download" },
    });
    out.push({ id: "workspace", title: "Workspace", scope: "workspace", rows });
  }

  /* Data controls. */
  if (has("feedback")) {
    out.push({ id: "privacy", title: "Data controls", scope: "everywhere", rows: pick(["feedback"]).map((row) => ({ ...row, line: reports })) });
  }

  /* Signing out, last. Deleting the account is on Profile, where the account is. */
  if (canSignOut) {
    out.push({
      id: "sign-out",
      scope: "everywhere",
      rows: [{ id: "sign-out", title: "Sign out", line: "This device", icon: "out", action: { kind: "signOut" } }],
    });
  }

  return out;
}

/** "Ada Lovelace · @ada": who you are, once each. */
function profileLine(name: string, personal: ConsoleContext | undefined): string {
  if (personal === undefined) return name;
  const handle = atName(personal.slug);
  const shown = personal.displayName?.trim() || name;
  return shown === handle || shown === personal.slug ? handle : `${shown} · ${handle}`;
}

/** "+15555550177" as people write it; anything else as given. */
export function readableLine(line: string): string {
  const match = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(line);
  return match === null ? line : `+1 (${match[1]}) ${match[2]}-${match[3]}`;
}

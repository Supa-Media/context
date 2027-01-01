/** /e2e-fixture?screen=areas-app&at=areas (or areas/signups). at=first starts with no areas. */
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import type { AnswerRow } from "@context/areas/rules/checkIns.js";
import { parseResponsesFile, renderFormBlock, renderResponsesFile } from "../../../../mcp/src/forms.js";
import { densityFor } from "../../app/frame";
import { useAreasAppSlot } from "../../console/files/folderPage/areasSlotHere";
import { REBUILT_AREAS_FLAG } from "../../console/files/folderPage/areas/rebuiltSwitch";
import type { FolderPageHost } from "../../console/files/folderPage/useFolderPage";
import { readFence, type FormSubmission } from "../../console/files/formBlock";
import type { FolderListing } from "../../console/files/types";
import { useColors } from "../../design/theme";
import { projectsStore } from "../projects/projectsStore";

// The local flag answer is scoped to this fixture. Leaving it doesn't change other pages.
const client = {
  watchQuery: () => ({ localQueryResult: () => [REBUILT_AREAS_FLAG], onUpdate: () => () => {} }),
} as unknown as ConvexReactClient;

const ME = "@Kim";
const DAY = 86_400_000;
const LONG = "helping-new-members-find-the-right-person-to-answer-their-first-question";
type Metric = [name: string, target: string, values: string[]];
const percent = (...numbers: number[]) => numbers.map((n) => `${n}%`);

function filesFor(first: boolean) {
  const files: [string, string][] = [["areas/about.md", "# Areas\n"]];
  if (first) return files;
  const now = Date.now();
  const ago = (days: number) => new Date(now - days * DAY).toISOString();
  function area(slug: string, good: string, ...metrics: Metric[]) {
    const folder = `areas/${slug}`;
    const lines = metrics.map(([name, target]) => `  - ${name} · target ${target}`);
    files.push([`${folder}/about.md`, ["---", "area: true", `good: ${good}`, ...(lines.length ? ["metrics:", ...lines] : []), "---", ""].join("\n")]);
    if (!metrics.length) return;
    const rows = metrics.flatMap(([name, , values]) => values.map((value, i) =>
      `${name},${value},${ago((values.length - 1 - i) * 5).slice(0, 10)}`));
    files.push([`${folder}/metrics.csv`, ["metric,value,date", ...rows].join("\n")]);
  }

  area("signups", "Good means most people who try Lumio sign up.",
    ["Signups", "at least 60%", percent(53, 54, 56, 55, 57, 59, 58, 60, 61, 60, 62, 63, 62, 64, 62, 61, 62, 59, 56, 52, 49, 44)],
    ["Time to fill the form", "under 60 s", ["48 s"]],
    ["Invites accepted", "at least 40%", ["31%"]]);
  area("finance", "Good means we spend less than we planned.",
    ["Weekly spend", "under $600 a week", [498, 527, 535, 510, 544, 566, 557, 653, 706, 746, 797, 858, 883, 919].map((n) => `$${n}`)]);
  area("team-energy", "Good means people leave on Friday with something left.");
  area("reliability", "Good means almost every request works.",
    ["Errors", "under 1%", percent(0.8, 0.7, 0.9, 0.6, 0.58, 0.7, 0.4, 0.38, 0.2)]);
  area("search", "Good means people find what they need.",
    ["Found first", "at least 80%", percent(55, 61, 68, 64, 72, 78, 80, 84)]);
  area("website", "Good means a page opens in under two seconds.",
    ["Load time", "under 2 s", ["3.2 s", "3 s", "2.4 s", "2.1 s", "2.4 s", "2 s", "1.9 s", "1.8 s"]]);
  area("hiring", "Good means everyone hears back within a week.");
  area("brand", "Good means people recognise our work.");
  area("voice", "Good means our calls sound clear.",
    ["Clear calls", "at least 98%", percent(85, 89, 88, 92, 93, 98, 96, 99)]);
  area(LONG, "Good means every question gets an answer.");
  files.push(["projects/shorter-sign-up-form/about.md", "---\ntitle: Shorter sign-up form\narea: areas/signups\nstatus: Ships Thursday\n---\n"]);

  type Reply = [daysAgo: number, by: string, standing: "Good" | "Slipping", happening?: string, away?: string];
  function checkIn(slug: string, title: string, asks: string[], replies: Reply[]) {
    const id = slug === LONG ? "new-members" : slug;
    const folder = `data/${id}`;
    const team = slug === "team-energy";
    const form = {
      id, responses: `${folder}/answers.csv`, layout: "table", submit: "member",
      fields: [
        { name: "standing", type: "select", ask: "How’s it going?", required: true, options: ["Good", "Slipping"] },
        ...(team ? [{ name: "away", type: "number", ask: "How many people are away?" }] : []),
        { name: "happening", type: "text", ask: "What’s happening?", max: 600 },
      ],
    };
    const block = renderFormBlock(form);
    if ("error" in block && block.error !== undefined) throw new Error(block.error);
    files.push([`${folder}/about.md`, [
      "---", `title: ${title} check-in`, "source: check-in", `areas: [areas/${slug}]`,
      "every: week", "on: Monday", 'at: "9:00 AM"', "timezone: UTC", `asks: [${asks.join(", ")}]`, "---", "",
      team ? "Five minutes each Monday, so a hard week gets noticed before it becomes a hard month." : "A short look at how it’s going.",
      "", block.text, "", `![[${form.responses}]]`, "",
    ].join("\n")]);
    const answers = replies.map(([days, by, standing, happening = "", away = ""], i) => ({
      id: responseId(i), by, at: ago(days), values: { standing, happening, away }, votes: [],
    }));
    if (answers.length) files.push([form.responses, renderResponsesFile(form, answers, undefined)]);
  }

  // Nobody has said why, and Kim is asked: the card offers "Say why".
  checkIn("finance", "Finance", [ME], []);
  // Kim has three rounds waiting, regardless of the day. Only Lin and Ada have answered this week.
  checkIn("team-energy", "Team energy", ["@Lin", ME], [
    [49, "@Lin", "Good"], [42, "@Lin", "Good"], [35, "@Lin", "Good"], [28, "@Lin", "Good"],
    [21, "@Lin", "Slipping"], [14, "@Lin", "Good"], [7, "@Lin", "Good", "Everyone is back and the release is out.", "0"],
    [0, "@Lin", "Slipping", "Two people are away and support is stretched.", "2"],
  ]);
  checkIn("signups", "Signups", ["@Ada", ME], [
    [50, ME, "Good", "Showing the product before asking for an email did it. Up from 52%."],
    [20, "@Ada", "Good", "Steady after the launch. Nothing to change."],
    [0, "@Ada", "Slipping", "The new form loses people on step 2. A shorter one ships Thursday."],
  ]);
  for (const slug of ["hiring", "brand"]) {
    checkIn(slug, slug === "hiring" ? "Hiring" : "Brand", ["@Lin"],
      [28, 21, 14, 7, 0].map((days) => [days, "@Lin", days === 28 && slug === "hiring" ? "Slipping" : "Good"]));
  }
  checkIn(LONG, "New members", ["@Ada"], []);
  return files;
}

const responseId = (index: number) => `r-${(index + 1).toString(16).padStart(8, "0")}`;

function workspace(first: boolean) {
  const store = projectsStore({ canWrite: true, files: filesFor(first) });
  const cache = new Map<string, FolderListing>();
  store.subscribe(() => cache.clear());
  const listings = {
    listingOf: (path: string) => {
      if (!cache.has(path)) cache.set(path, store.listing(path));
      return cache.get(path);
    },
    loadListing: () => {},
  };
  const host: FolderPageHost = {
    workspaceId: "ws-areas-fixture", people: ["@Ada", "@Lin", ME], botOwnerHandle: ME, source: store.source,
    tasks: {
      io: {
        create: async (path, text) => store.create(path, text),
        move: async (from, to) => store.move(from, to),
        setProperties: store.source.setProperties!,
        edit: async (path, change) => {
          const text = store.text(path);
          if (text === null) return "That note is missing.";
          const next = change(text);
          if (next !== null) store.write(path, next);
          return null;
        },
      },
      refresh: () => {},
      say: () => {},
    },
  };

  async function submit({ formId, values }: FormSubmission, path?: string) {
    const { config } = readFence(store.text(path ?? "") ?? "");
    if (!config || config.id !== formId) return { ok: false, message: "That check-in changed. Open it again." };
    const text = store.text(config.responses);
    const sheet = text === null ? { responses: [] } : parseResponsesFile(text, config) as { responses: AnswerRow[] } | { error: string };
    if ("error" in sheet) return { ok: false, message: sheet.error };
    const row = {
      id: responseId(sheet.responses.length), at: new Date().toISOString(), by: ME, votes: [],
      values: Object.fromEntries(values.map(({ field, value }) => [field, value])),
    };
    store.write(config.responses, renderResponsesFile(config, [...sheet.responses, row], sheet));
    return { ok: true, message: "Sent." };
  }
  return { listings, host, submit };
}

function Slot({ at }: { at: string }) {
  const compact = densityFor(useWindowDimensions().width) === "compact";
  const [data] = useState(() => workspace(at === "first"));
  const [selected, select] = useState(at === "first" ? "areas" : at);
  // This fixture owns the Areas slot alone. The console handles links out to raw notes and projects.
  return useAreasAppSlot(compact, { ...data, selected, onSelect: (path) => {
    if (path === "areas" || (path.startsWith("areas/") && !path.endsWith(".md"))) select(path);
  } });
}

export function AreasAppFixture({ at = "areas" }: { at?: string }) {
  const colors = useColors();
  return (
    <ConvexProvider client={client}>
      <View style={[styles.page, { backgroundColor: colors.noteSheet }]}>
        <Slot key={at} at={at} />
      </View>
    </ConvexProvider>
  );
}

const styles = StyleSheet.create({ page: { flex: 1 } });

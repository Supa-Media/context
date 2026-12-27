/**
 * The Projects fixture's folder with an org chart (`leads=1`): a made-up café with two leads, the positions under them,
 * areas and sub-areas, a folder that only groups areas, and a parked and a finished project. Fake names only.
 */

import type { LeadChart } from "../../console/files/folderPage/projects/projectLeads";
import type { Position } from "../../console/settings/organization/projectAuthority";

const seat = (id: string, title: string, parent: string | null, actor: string | null, areas: string[] = [], kind = "bot"): Position => ({ id, title, parent, actor, kind, areas });

export const LEADS_CHART: LeadChart = {
  root: "areas",
  positions: [
    seat("pos-1", "Owner", null, "@ada", [""], "human"),
    seat("pos-2", "Kitchen lead", "pos-1", "oven-bot", ["kitchen"]),
    seat("pos-3", "Menu & Recipe Writer", "pos-2", "menu-bot"),
    seat("pos-4", "Supplier Lead", "pos-2", "stock-bot", ["kitchen/suppliers"]),
    seat("pos-5", "CFO", "pos-1", "till-bot", ["money"]),
    seat("pos-6", "Payroll clerk", "pos-5", null),
  ],
};

export const LEADS_BOTS = [
  { name: "Oven Bot", keys: ["oven-bot"] },
  { name: "Menu Bot", keys: ["menu-bot"] },
  { name: "Stock Bot", keys: ["stock-bot"] },
  { name: "Till Bot", keys: ["till-bot"] },
] as const;

const project = (name: string, lines: Record<string, string>): [string, string] => [
  `projects/${name}/about.md`,
  ["---", ...Object.entries(lines).map(([key, value]) => `${key}: ${value}`), "---", `# ${name}`, "", "Made up for the fixture.", ""].join("\n"),
];
const area = (path: string, heading: string, lines = "area: true"): [string, string] => [`areas/${path}/about.md`, `---\n${lines}\n---\n# ${heading}\n`];

export const LEADS_FILES: readonly (readonly [string, string])[] = [
  area("kitchen", "Kitchen"),
  area("kitchen/suppliers", "Suppliers"),
  area("kitchen/rooms", "Rooms", "area: false"),
  area("kitchen/rooms/cold-store", "Cold store"),
  area("money", "Money"),
  project("oven-repair", { status: "in progress", priority: "p0", area: "kitchen", owner: "oven-bot", assignee: "oven-bot" }),
  project("autumn-menu", { status: "verifying", priority: "p0", area: "areas/kitchen", owner: "oven-bot", assignee: "menu-bot" }),
  project("allergen-cards", { status: "in progress", priority: "p1", area: "kitchen", owner: "oven-bot", assignee: "Menu Bot" }),
  project("second-bakery", { status: "blocked", priority: "p1", area: "kitchen/suppliers", risk: "The oven has no permit", owner: "oven-bot", assignee: "stock-bot" }),
  project("fridge-alarms", { status: "to do", priority: "p2", area: "areas/kitchen/rooms/cold-store", owner: "oven-bot", assignee: "stock-bot" }),
  project("tasting-evening", { status: "to do", priority: "p2", area: "kitchen", owner: "oven-bot", assignee: "@lin" }),
  project("new-till", { status: "in progress", priority: "p1", area: "money", owner: "till-bot", assignee: "till-bot" }),
  project("tip-sharing", { status: "to do", priority: "p3", owner: "till-bot" }),
  project("terrace-permit", { status: "to do", owner: "@grace" }),
  project("delivery-vans", { status: "parked", priority: "p2", area: "kitchen", owner: "oven-bot", assignee: "stock-bot" }),
  project("spring-rota", { status: "finished", priority: "p1", area: "money", owner: "till-bot", assignee: "till-bot" }),
];

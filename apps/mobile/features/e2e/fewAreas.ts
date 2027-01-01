import type { ListNote } from "../console/files/listBlock/model";

/**
 * `areas=few`: a workspace with a handful of areas, for a picture a person can read at a glance. One area in each way a
 * number can stand, several with more than one metric, three inside another and one of those two deep. Fake names only.
 */
const about = (folder: string, lede: string, properties: Record<string, unknown>) => ({ path: `areas${folder}/about.md`, lede, properties }) as ListNote;

export const FEW_NOTES: ListNote[] = [
  about("", "", { metric: "Regulars", target: "at least 100" }),
  about("/kitchen", "Every plate goes out hot and on time.", { owner: "@ada", metrics: ["Plates sent back, target at most 4", "Ticket time, target under 12 min", "Food cost, target under 30%"] }),
  about("/kitchen/suppliers", "Fresh stock, from people we trust.", { metrics: ["Late deliveries, target at most 2"] }),
  about("/kitchen/suppliers/waste", "Less of what we buy is thrown away.", { metrics: ["Waste, target under 5%", "Compost, target at least 20 kg"] }),
  about("/front-of-house", "Guests feel looked after.", { owner: "@lin", metrics: ["Returning guests, target at least 60%"] }),
  about("/finance", "Spending stays inside what we agreed.", { owner: "@ada", metrics: ["Weekly costs, target under $6000", "Invoices late, target at most 1"] }),
  about("/bookings", "A table is easy to get.", { owner: "@lin", metrics: ["Seats filled, target at least 80%"] }),
  about("/hiring", "The right people, soon enough.", { owner: "@lin", metrics: ["Open roles \u00b7 proposed target at most 2"] }),
  about("/garden", "Herbs for the kitchen, all year.", { area: "true" }),
  about("/events", "", { owner: "@ada" }),
  { path: "projects/shorter-menu/about.md", properties: { status: "In progress", owner: "@ada", area: "areas/kitchen" } } as ListNote,
  { path: "projects/second-oven/about.md", properties: { status: "Not started", area: "areas/kitchen" } } as ListNote,
  { path: "areas/kitchen/opening-checklist.md", properties: {} } as ListNote,
  { path: "areas/kitchen/recipes/soup.md", properties: {} } as ListNote,
];

/** Folder, metric, value, date: a row of that area's metrics.csv. */
export const FEW_READINGS: [string, string, string, string][] = [
  ["areas", "Regulars", "72", "2026-12-08"],
  ["areas/kitchen", "Plates sent back", "3", "2026-11-24"],
  ["areas/kitchen", "Plates sent back", "5", "2026-12-01"],
  ["areas/kitchen", "Plates sent back", "7", "2026-12-08"],
  ["areas/kitchen", "Ticket time", "9 min", "2026-12-08"],
  ["areas/kitchen", "Food cost", "33%", "2026-12-08"],
  ["areas/kitchen/suppliers", "Late deliveries", "1", "2026-12-08"],
  ["areas/kitchen/suppliers/waste", "Waste", "4%", "2026-12-08"],
  ["areas/front-of-house", "Returning guests", "52%", "2026-12-08"],
  ["areas/finance", "Weekly costs", "$5140", "2026-12-08"],
  ["areas/finance", "Invoices late", "0", "2026-12-08"],
  ["areas/bookings", "Seats filled", "86%", "2026-12-08"],
  ["areas/hiring", "Open roles", "3", "2026-12-08"],
];

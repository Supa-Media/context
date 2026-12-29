/** Owners-only app sheets on the hourly usage sync. Performance is opt-in by file presence. */
export const usageAppSheets = {
  performance: {
    file: "performance.csv",
    optional: true,
    key: "id",
    date: "hour",
    keepDays: 30,
    columns: [
      { name: "id", type: "text" },
      { name: "hour", type: "date" },
      { name: "action", type: "text" },
      { name: "platform", type: "text" },
      ...["samples", "n", "hits", "failed", "frozen", "p50", "p95"].map((name) => ({ name, type: "number" })),
    ],
  },
  // The app's own vitals (Start time, Load time, Clean sessions): one row per app session per kind, by a random
  // session id the app made at launch (`apps/convex/functions/appVitals.ts`).
  app: {
    file: "app.csv",
    key: "id",
    date: "at",
    keepDays: 30,
    columns: [
      { name: "id", type: "text" },
      { name: "at", type: "date" },
      { name: "platform", type: "text" },
      { name: "kind", type: "text" },
      { name: "ms", type: "number" },
      { name: "session", type: "text" },
    ],
  },
};

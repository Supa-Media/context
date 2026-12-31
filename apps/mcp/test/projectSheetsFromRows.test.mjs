// Every promise of `projectSheets.test.mjs`, with each sheet's steps read from the row index (`CONTEXT_LIFECYCLE_ROWS`).
process.env.LIFECYCLE_ROWS = "on";
await import("./projectSheets.test.mjs");

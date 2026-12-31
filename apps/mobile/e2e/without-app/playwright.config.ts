import { defineConfig } from "@playwright/test";
import { join } from "node:path";
import base from "../webkit/playwright.config";

/** The web export of a checkout an app was taken out of (`scripts/without-app.mjs`), opened in Chromium. */
export default defineConfig({ ...base, testDir: __dirname, outputDir: join(__dirname, "test-results"), projects: [{ name: "chromium", use: { browserName: "chromium" } }] });

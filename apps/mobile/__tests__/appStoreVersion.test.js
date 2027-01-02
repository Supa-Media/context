const fs = require("fs");
const path = require("path");
const { compareVersions, liveVersion, versionProblem } = require("../../../scripts/app-store-version.cjs");

describe("the iPhone version", () => {
  test("the committed one can be released", () => {
    expect(versionProblem(require("../package.json").version, null)).toBeNull();
  });

  test("compares parts as numbers, so 1.0.18 is above 1.0.2", () => {
    expect(compareVersions("1.0.18", "1.0.2")).toBeGreaterThan(0);
    expect(compareVersions("1.1.0", "1.0.18")).toBeGreaterThan(0);
    expect(compareVersions("1.0", "1.0.0")).toBe(0);
  });

  test("refuses one that goes backwards, is already in the App Store, or isn't x.y.z", () => {
    expect(versionProblem("1.0.2", null)).toMatch("1.0.18");
    expect(versionProblem("1.1.0", "1.1.0")).toMatch("App Store");
    expect(versionProblem("1.1.0", "1.2")).toMatch("App Store");
    expect(versionProblem("1.1", null)).toMatch("three numbers");
    expect(versionProblem("1.1.0", "1.0")).toBeNull();
  });

  test("reads the App Store's version, and an app that isn't there yet has none", async () => {
    const answer = (body, ok = true) => async () => ({ ok, status: ok ? 200 : 503, json: async () => body });
    expect(await liveVersion("1", answer({ results: [{ version: "1.0" }] }))).toBe("1.0");
    expect(await liveVersion("1", answer({ results: [] }))).toBeNull();
    await expect(liveVersion("1", answer({}, false))).rejects.toThrow("503");
  });

  test("the release workflow takes the version from here, never from its run number", () => {
    const workflow = fs.readFileSync(path.join(__dirname, "../../../.github/workflows/deploy-mobile-native.yml"), "utf8");
    expect(workflow).toContain("app-store-version.cjs --unreleased");
    expect(workflow).not.toContain("github.run_number");
  });
});

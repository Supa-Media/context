/** Where a visit came from is one word from a fixed list, whatever the referrer or the link holds. */
import { describe, expect, test } from "@jest/globals";
import { isVisitSource, VISIT_SOURCES, visitSourceOf } from "@context/shared";

const HOME = "https://tex.lc/";

describe("visitSourceOf", () => {
  test.each([
    ["", "direct"],
    ["not a url", "direct"],
    ["https://www.google.com/", "google"],
    ["https://www.google.co.uk/search?q=x", "google"],
    ["https://gemini.google.com/app", "gemini"],
    ["https://mail.google.com/", "other"],
    ["https://google.evil.example/", "other"],
    ["https://notx.com/", "other"],
    ["https://t.co/abc", "x"],
    ["https://l.instagram.com/?u=1", "instagram"],
    ["https://lm.facebook.com/", "facebook"],
    ["https://chatgpt.com/", "chatgpt"],
    ["android-app://com.linkedin.android/", "linkedin"],
    ["android-app://com.example.app/", "other"],
    ["https://tex.lc/text", "direct"],
    ["https://www.tex.lc/", "direct"],
    ["https://context.lc/", "own_site"],
    ["https://intranet.example/payroll", "other"],
  ])("%s is %s", (referrer, source) => {
    expect(visitSourceOf(HOME, referrer)).toBe(source);
  });

  test("a link's label wins, because in-app browsers send no referrer", () => {
    expect(visitSourceOf(`${HOME}?utm_source=ig_bio`, "")).toBe("instagram");
    expect(visitSourceOf(`${HOME}?utm_source=chatgpt.com`, "https://www.google.com/")).toBe("chatgpt");
    expect(visitSourceOf(`${HOME}?ref=X-launch`, "")).toBe("x");
  });

  test("an unknown label is never repeated, and does not hide a known referrer", () => {
    expect(visitSourceOf(`${HOME}?utm_source=nora%40example.com`, "")).toBe("other");
    expect(visitSourceOf(`${HOME}?utm_source=constructor`, "")).toBe("other");
    expect(visitSourceOf(`${HOME}?utm_source=newsletter`, "https://www.reddit.com/")).toBe("reddit");
  });

  test("only the list's own words pass the server's check", () => {
    for (const id of Object.keys(VISIT_SOURCES)) expect(isVisitSource(id)).toBe(true);
    for (const bad of ["toString", "__proto__", "https://evil.example", "", null, 3]) expect(isVisitSource(bad)).toBe(false);
  });
});

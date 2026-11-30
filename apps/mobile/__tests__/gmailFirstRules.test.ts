import { describe, expect, test } from "@jest/globals";
import { googleTip, newGmail } from "../features/auth/gmailFirst/gmailFirst";

/** Gmail first (Dev2, 2026-10-20): the small rules the pages rest on. */
describe("the page Google returns to", () => {
  test("names the Gmail that was not there before, and waits while the binding lands", () => {
    expect(newGmail(["fixture-user-1@gmail.com"], ["fixture-user-1@gmail.com"])).toBeNull();
    expect(newGmail(["fixture-user-1@gmail.com"], ["fixture-user-1@gmail.com", "b@work.example"])).toBe("b@work.example");
    expect(newGmail([], ["fixture-user-1@gmail.com"])).toBe("fixture-user-1@gmail.com");
  });

  test("Google's tip says tap on a phone and click on a computer, and no longer warns", () => {
    expect(googleTip(true)).toContain("tap Select all");
    expect(googleTip(false)).toContain("click Select all");
    expect(googleTip(true)).not.toContain("Advanced");
  });
});

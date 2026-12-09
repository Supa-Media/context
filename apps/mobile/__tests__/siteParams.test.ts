/** @jest-environment jsdom */

/**
 * A site page reads its address's query with no script of its own
 * (`siteParams.ts`): `data-context-if` picks what shows, `data-context-param`
 * fills a form field, and nothing from the address is ever drawn as page text.
 */

import { describe, expect, test } from "@jest/globals";
import { sanitizeSiteHtml } from "@context/shared";
import { applySiteParams, siteConditionHolds, siteParams } from "../features/site/website/siteParams";
import { siteFormValues } from "../features/site/website/siteForms";

function page(html: string): HTMLElement {
  const root = document.createElement("div");
  // As the page draws it: sanitized first, the way `composeSitePage` hands it over.
  root.innerHTML = sanitizeSiteHtml(html).html;
  document.body.appendChild(root);
  return root;
}

const visible = (element: Element | null) => element !== null && !(element as HTMLElement).hidden;

describe("a site's query", () => {
  test("names are lower-cased, odd names dropped, the first of a repeat kept, values capped", () => {
    const params = siteParams(`?Months=2027-01&months=x&bad%20name=1&__proto__=1&note=${"a".repeat(900)}`);
    expect(params.get("months")).toBe("2027-01");
    expect(params.has("bad name")).toBe(false);
    expect(params.has("__proto__")).toBe(false);
    expect(params.get("note")).toHaveLength(500);
  });

  test("a condition holds when any one of its tests does", () => {
    const params = siteParams("?months=2027-01,%202027-02&team=media");
    expect(siteConditionHolds("months=2027-02", params)).toBe(true);
    expect(siteConditionHolds("months=2027-03", params)).toBe(false);
    expect(siteConditionHolds("months=2027-03 team", params)).toBe(true);
    expect(siteConditionHolds("!months", params)).toBe(false);
    expect(siteConditionHolds("!campus", params)).toBe(true);
    expect(siteConditionHolds("TEAM=Media", params)).toBe(true);
    expect(siteConditionHolds("", params)).toBe(false);
    expect(siteConditionHolds("!months=2027-01", params)).toBe(false);
    expect(siteConditionHolds("months=", params)).toBe(false);
  });
});

const SERVING =
  '<form data-context-form="@supa/serving"><input type="text" name="name" data-context-param="name">' +
  '<fieldset data-context-if="months=2027-01 !months"><legend>January</legend>' +
  '<label><input type="checkbox" name="sundays" value="Jan 3" required>Jan 3</label></fieldset>' +
  '<fieldset data-context-if="months=2027-02"><legend>February</legend>' +
  '<label><input type="checkbox" name="sundays" value="Feb 7">Feb 7</label></fieldset>' +
  '<label><input type="checkbox" name="campus" value="brooklyn" data-context-param="campus">Brooklyn</label>' +
  '<label><input type="checkbox" name="campus" value="manhattan" data-context-param="campus">Manhattan</label>' +
  '<select name="team" data-context-param="team"><option value="camera">Camera</option><option value="media">Media</option></select>' +
  '<button type="submit">Send</button></form>';

describe("data-context-if", () => {
  test("shows only the months the link names, and a hidden month's fields are not sent", () => {
    const root = page(SERVING);
    applySiteParams(root, "?months=2027-02");
    const [january, february] = [...root.querySelectorAll("fieldset")];
    expect(visible(january!)).toBe(false);
    expect((january as HTMLElement).style.getPropertyValue("display")).toBe("none");
    expect(visible(february!)).toBe(true);
    root.querySelectorAll<HTMLInputElement>("input[name=sundays]").forEach((box) => (box.checked = true));
    expect(siteFormValues(root.querySelector("form")!)).toContainEqual({ field: "sundays", value: "Feb 7" });
  });

  test("with no query the owner's fallback shows", () => {
    const root = page(SERVING);
    applySiteParams(root, "");
    const [january, february] = [...root.querySelectorAll("fieldset")];
    expect(visible(january!)).toBe(true);
    expect(visible(february!)).toBe(false);
  });

  test("undo puts every element and field back as it was", () => {
    const root = page(SERVING);
    const undo = applySiteParams(root, "?months=2027-02&name=Ada");
    undo();
    const january = root.querySelector("fieldset")!;
    expect(visible(january)).toBe(true);
    expect(january.style.getPropertyValue("display")).toBe("");
    expect(root.querySelector<HTMLInputElement>("input[value='Jan 3']")!.disabled).toBe(false);
    expect(root.querySelector<HTMLInputElement>("input[name=name]")!.value).toBe("");
  });
});

describe("data-context-param", () => {
  test("fills a text field, ticks the boxes the list names and picks the option", () => {
    const root = page(SERVING);
    applySiteParams(root, "?name=Ada%20Lovelace&campus=Manhattan&team=media");
    expect(root.querySelector<HTMLInputElement>("input[name=name]")!.value).toBe("Ada Lovelace");
    expect(root.querySelector<HTMLInputElement>("input[value=manhattan]")!.checked).toBe(true);
    expect(root.querySelector<HTMLInputElement>("input[value=brooklyn]")!.checked).toBe(false);
    expect(root.querySelector<HTMLSelectElement>("select")!.value).toBe("media");
  });

  test("never draws the address's text outside a field", () => {
    const root = page('<p data-context-param="msg">Welcome</p><h1 data-context-if="msg">Hi</h1>');
    applySiteParams(root, "?msg=%3Cimg%20src%3Dx%3ECall%20555");
    expect(root.querySelector("p")!.textContent).toBe("Welcome");
    expect(root.querySelector("img")).toBeNull();
    expect(root.textContent).not.toContain("555");
  });

  test("the sanitizer keeps both attributes", () => {
    const root = page(SERVING);
    expect(root.querySelectorAll("[data-context-if]")).toHaveLength(2);
    expect(root.querySelectorAll("[data-context-param]")).toHaveLength(4);
  });
});

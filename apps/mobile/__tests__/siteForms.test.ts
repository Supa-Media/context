/** @jest-environment jsdom */

/**
 * A form a site drew itself (forms cut C): read by field name, sent only
 * through its collect link with a human check, and never by the browser.
 */

import { describe, expect, jest, test } from "@jest/globals";
import { sanitizeSiteHtml } from "@context/shared";
import { siteFormAddress, siteFormValues, wireSiteForms, type SiteFormCheck } from "../features/site/website/siteForms";

const TOKEN = "a".repeat(64);

function page(html: string): HTMLElement {
  const root = document.createElement("div");
  // As the page draws it: sanitized first, the way `composeSitePage` hands it over.
  root.innerHTML = sanitizeSiteHtml(html).html;
  document.body.appendChild(root);
  return root;
}

const passing: SiteFormCheck = (_slot, onToken) => {
  onToken("token-1");
  return () => {};
};

const FORM =
  '<form data-context-form="@supa/availability"><input type="text" name="name" value="Ada">' +
  '<label><input type="checkbox" name="monday" checked>Mon</label><label><input type="checkbox" name="tuesday">Tue</label>' +
  '<input type="checkbox" name="days" value="Sat" checked><input type="checkbox" name="days" value="Sun" checked>' +
  '<textarea name="anything_else">Hi</textarea><select name="role"><option value="usher" selected>Usher</option></select>' +
  '<input type="radio" name="size" value="s"><input type="radio" name="size" value="m" checked>' +
  '<div data-context-done><p>Thanks!</p></div><button type="submit">Send</button></form>';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a site form's collect link", () => {
  test("short links, long links and context.lc addresses of either", () => {
    expect(siteFormAddress("@supa/availability")).toEqual({ handle: "supa", slug: "availability" });
    expect(siteFormAddress("https://context.lc/@Supa/availability?x=1")).toEqual({ handle: "supa", slug: "availability" });
    expect(siteFormAddress(`/s/${TOKEN}`)).toEqual({ token: TOKEN });
    expect(siteFormAddress(`https://context.lc/s/sign-up-${TOKEN}`)).toEqual({ token: TOKEN });
  });

  test("anything else is no link, and never a request", () => {
    for (const bad of [null, "", "availability", "@supa", "https://evil.test/@supa/x", "/s/nothex", "@supa/x/y", "javascript:alert(1)", "@-bad/x"]) {
      expect(siteFormAddress(bad)).toBeNull();
    }
  });
});

describe("a site form's answers", () => {
  test("read by field name: boxes are yes and no, shared names are joined, radios give the one chosen", () => {
    const form = page(FORM).querySelector("form")!;
    expect(siteFormValues(form)).toEqual([
      { field: "name", value: "Ada" },
      { field: "monday", value: "yes" },
      { field: "tuesday", value: "no" },
      { field: "days", value: "Sat, Sun" },
      { field: "anything_else", value: "Hi" },
      { field: "role", value: "usher" },
      { field: "size", value: "m" },
    ]);
  });

  test("a field named like a form's own method cannot stand in for it", async () => {
    const root = page('<form data-context-form="@supa/x"><input name="children" value="1"><input name="submit" value="2"><input name="remove" value="3"><button>Send</button></form>');
    const submit = jest.fn(async () => ({ ok: true }));
    wireSiteForms(root, { submit, check: passing });
    const form = root.querySelector("form")!;
    expect(siteFormValues(form)).toEqual([
      { field: "children", value: "1" },
      { field: "submit", value: "2" },
      { field: "remove", value: "3" },
    ]);
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(root.querySelector("[role=status]")!.textContent).toBe("Thanks, your answers were sent.");
    expect(form.classList.contains("ctx-form-sent")).toBe(true);
  });
});

describe("sending a site form", () => {
  test("goes through the collect link with the check's token, then shows the site's thank-you", async () => {
    const root = page(FORM);
    const submit = jest.fn(async (_args: unknown) => ({ ok: true }));
    wireSiteForms(root, { submit, check: passing });
    const form = root.querySelector("form")!;
    expect((root.querySelector("[data-context-done]") as HTMLElement).hidden).toBe(true);
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(submit).toHaveBeenCalledTimes(1);
    const args = submit.mock.calls[0]![0] as { handle: string; slug: string; challenge: string; values: unknown[] };
    expect(args.handle).toBe("supa");
    expect(args.slug).toBe("availability");
    expect(args.challenge).toBe("token-1");
    expect(args.values).toContainEqual({ field: "monday", value: "yes" });
    const thanks = root.querySelector("[data-context-done]") as HTMLElement;
    expect(thanks.hidden).toBe(false);
    expect(thanks.getAttribute("role")).toBe("status");
    expect((root.querySelector("button") as HTMLButtonElement).hidden).toBe(true);
  });

  test("with Turnstile's hidden input in the form, only the site's fields are sent and the token goes as the challenge", async () => {
    const root = page(FORM);
    const submit = jest.fn(async (_args: unknown) => ({ ok: true }));
    // As Turnstile does: a hidden cf-turnstile-response input inside the widget's slot.
    const turnstile: SiteFormCheck = (slot, onToken) => {
      const hidden = document.createElement("input");
      hidden.type = "hidden";
      hidden.name = "cf-turnstile-response";
      hidden.value = "token-1";
      slot.appendChild(hidden);
      onToken("token-1");
      return () => hidden.remove();
    };
    wireSiteForms(root, { submit, check: turnstile });
    const form = root.querySelector("form")!;
    expect(form.querySelector('input[name="cf-turnstile-response"]')).not.toBeNull();
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(submit).toHaveBeenCalledTimes(1);
    const args = submit.mock.calls[0]![0] as { challenge: string; values: { field: string }[] };
    expect(args.challenge).toBe("token-1");
    expect(args.values.map((value) => value.field)).not.toContain("cf-turnstile-response");
    expect(args.values).toContainEqual({ field: "name", value: "Ada" });
    expect((root.querySelector("[data-context-done]") as HTMLElement).hidden).toBe(false);
  });

  test("the browser never posts it: the submit is always taken over", () => {
    const root = page(FORM);
    wireSiteForms(root, { submit: jest.fn(async () => ({})), check: passing });
    const event = new Event("submit", { cancelable: true });
    root.querySelector("form")!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  test("a refusal is said above the button, and the check is drawn again for the next try", async () => {
    const root = page('<form data-context-form="@supa/x"><input name="name"><button>Send</button></form>');
    const mounts = jest.fn(passing);
    const submit = jest.fn(async () => {
      throw Object.assign(new Error("no"), { data: { code: "COLLECT_CAP_REACHED", message: "" } });
    });
    wireSiteForms(root, { submit, check: mounts });
    root.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(root.querySelector("[role=alert]")!.textContent).toBe("This form has taken all the answers it was set up for.");
    expect((root.querySelector("button") as HTMLButtonElement).disabled).toBe(false);
    expect(mounts).toHaveBeenCalledTimes(2);
  });

  test("with no check token yet, nothing is sent", async () => {
    const root = page('<form data-context-form="@supa/x"><input name="name"><button>Send</button></form>');
    const submit = jest.fn(async () => ({}));
    wireSiteForms(root, { submit, check: () => () => {} });
    root.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(submit).not.toHaveBeenCalled();
    expect(root.querySelector("[role=alert]")!.textContent).toMatch(/Complete the check/);
  });

  test("a form with an unreadable link, or no check to run, says so before anybody types", () => {
    const root = page('<form data-context-form="nope"><input name="name"><button>Send</button></form><form data-context-form="@supa/x"><button>Send</button></form>');
    wireSiteForms(root, { submit: jest.fn(async () => ({})), check: () => null });
    const alerts = [...root.querySelectorAll("[role=alert]")].map((line) => line.textContent);
    expect(alerts).toEqual(["This form isn't taking answers right now.", "This form isn't taking answers right now."]);
    expect([...root.querySelectorAll("button")].every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
  });
});

describe("on the origin people sign in on", () => {
  test("Context says under every site form whose it is, and that it never asks for a password there", () => {
    // jsdom's page is http://localhost, counted as the app's own origin.
    const root = page('<form data-context-form="@supa/x"><input name="name"><button>Send</button></form>');
    const undo = wireSiteForms(root, { submit: jest.fn(async () => ({})), check: passing });
    expect(root.querySelector("[data-ctx-form-notice]")!.textContent).toMatch(/never asks for your password/);
    undo();
    expect(root.querySelector("[data-ctx-form-notice]")).toBeNull();
  });
});

test("a site's own sheet cannot hide Context's notice", () => {
  const style = document.createElement("style");
  style.textContent = "small[data-ctx-form-notice] { display: none !important; visibility: hidden !important; opacity: 0 !important; }";
  document.head.appendChild(style);
  const root = page('<form data-context-form="@supa/x"><input name="name"><button>Send</button></form>');
  wireSiteForms(root, { submit: jest.fn(async () => ({})), check: passing });
  const notice = root.querySelector("[data-ctx-form-notice]") as HTMLElement;
  const shown = getComputedStyle(notice);
  expect([shown.display, shown.visibility, shown.opacity]).toEqual(["block", "visible", "0.7"]);
  style.remove();
});

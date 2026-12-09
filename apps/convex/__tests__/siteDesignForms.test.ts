/**
 * Site forms (forms cut C): a site may draw a form in any HTML and CSS, but only
 * as a Context form, `<form method="dialog" data-context-form="…">` naming a collect link. The
 * browser never posts it anywhere (`docs/decisions/websites/site-forms.md`).
 */
import { describe, expect, test } from "vitest";
import { sanitizeSiteHtml } from "@context/shared";

const clean = (html: string) => sanitizeSiteHtml(html).html;

describe("site forms: what survives", () => {
  test("a Context form keeps its fields, labels and layout", () => {
    const html = clean(
      '<form method="dialog" data-context-form="@supa/availability" class="card"><fieldset><legend>Days</legend>' +
        '<label for="mon" class="day"><input id="mon" type="checkbox" name="monday" checked><span>Mon</span></label></fieldset>' +
        '<label>Name <input type="text" name="name" required maxlength="120" placeholder="Your name" autocomplete="name"></label>' +
        '<select name="role"><option value="usher" selected>Usher</option><option>Greeter</option></select>' +
        '<textarea name="anything_else" rows="3">Hi &amp; bye</textarea>' +
        '<button type="submit">Send</button><div data-context-done hidden><p>Thanks</p></div></form>',
    );
    expect(html).toBe(
      '<form method="dialog" data-context-form="@supa/availability" class="card"><fieldset><legend>Days</legend>' +
        '<label for="site-mon" class="day"><input id="site-mon" type="checkbox" name="monday" checked><span>Mon</span></label></fieldset>' +
        '<label>Name <input type="text" name="name" required maxlength="120" placeholder="Your name" autocomplete="name"></label>' +
        '<select name="role"><option value="usher" selected>Usher</option><option>Greeter</option></select>' +
        '<textarea name="anything_else" rows="3">Hi &amp; bye</textarea>' +
        '<button type="submit">Send</button><div data-context-done="" hidden><p>Thanks</p></div></form>',
    );
  });

  test("sanitizing a form twice changes nothing", () => {
    const once = clean('<form method="dialog" data-context-form="/s/abc"><textarea name="notes">&lt;b&gt; &amp;amp; "q"</textarea><input name="name" value="a&quot;b"></form>');
    expect(clean(once)).toBe(once);
    expect(once).toContain("<textarea name=\"notes\">&lt;b&gt; &amp;amp; &quot;q&quot;</textarea>");
  });
});

describe("site forms: what never survives", () => {
  test("a form with no collect link is no form, and its fields go", () => {
    const html = clean('<form action="https://evil.test" method="post"><p>Hi</p><input name="password"><textarea name="x">t</textarea><select name="y"><option>z</option></select><button>Go</button></form>');
    expect(html).toBe("<p>Hi</p>Go");
  });

  test("a Context form cannot post anywhere: action, method, target, formaction and the form attribute are dropped", () => {
    const html = clean(
      '<form method="dialog" data-context-form="@supa/x" action="https://evil.test" method="post" target="_blank" name="submit">' +
        '<input name="name" formaction="https://evil.test" form="other" onfocus="alert(1)" type="text">' +
        '<button type="submit" formaction="javascript:alert(1)" formmethod="get" name="go">Go</button></form>',
    );
    expect(html).toBe('<form method="dialog" data-context-form="@supa/x"><input name="name" type="text"><button type="submit">Go</button></form>');
    expect(html).not.toMatch(/action|method="post"|target|onfocus|\sform=|javascript/i);
  });

  test("a field outside a Context form is dropped", () => {
    expect(clean('<p><input name="name"></p><textarea name="n"><img src=x onerror=alert(1)></textarea><select name="s"><option>a</option></select><button>b</button>')).toBe("<p></p>b");
  });

  test("forms do not nest, and the second form's fields belong to the first", () => {
    const html = clean('<form method="dialog" data-context-form="@a/b"><form method="dialog" data-context-form="@c/d"><input name="name"></form></form><input name="after">');
    expect(html).toBe('<form method="dialog" data-context-form="@a/b"><input name="name"></form>');
  });

  test("names are field names only, and types and links come from closed lists", () => {
    const html = clean(
      '<form method="dialog" data-context-form="javascript:alert(1)"></form>' +
        '<form method="dialog" data-context-form="@a/b"><input name="__proto__" type="password"><input name="Name"><input type="file" name="f"><input type="hidden" name="h" value="x"><button type="image">x</button></form>',
    );
    expect(html).toBe('<form method="dialog" data-context-form="@a/b"><input><input><input name="f"><input name="h" value="x"><button>x</button></form>');
  });

  test("a form with no script to take it over posts nowhere: every Context form is method=dialog", () => {
    expect(clean('<form data-context-form="@a/b" method="get"><input name="name"></form>')).toBe('<form method="dialog" data-context-form="@a/b"><input name="name"></form>');
  });

  test("autofill offers only what a sign-up asks for, never a card, password or code", () => {
    const html = clean(
      '<form data-context-form="@a/b"><input name="a" autocomplete="email"><input name="b" autocomplete="cc-number"><input name="c" autocomplete="current-password"><input name="d" autocomplete="one-time-code"></form>',
    );
    expect(html).toBe('<form method="dialog" data-context-form="@a/b"><input name="a" autocomplete="email"><input name="b"><input name="c"><input name="d"></form>');
  });

  test("data-context-form means nothing on any other element", () => {
    expect(clean('<div data-context-form="@a/b"><input name="name"></div>')).toBe("<div></div>");
  });
});

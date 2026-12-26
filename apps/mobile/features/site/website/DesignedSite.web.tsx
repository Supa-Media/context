/**
 * A site's own design, drawn on the web.
 *
 * The page's HTML is composed from the sanitized frame and layout and the
 * page's own words, and sanitized again as a whole (`designHtml.ts`,
 * `composeSitePage`), then set as the inner HTML of one container. Its
 * stylesheet, after the base sheet, is a constructed sheet the document
 * adopts (`siteSheet.ts`), never parsed as markup, and every rule in it is
 * scoped to the container (`.ctx-site`).
 *
 * A link to a page on this site is followed in place, as the default look's
 * menu is, and carries the real address so a new tab opens the right page.
 * Every other link is left to the browser.
 *
 * The page scrolls in a box of its own: the app turns the document's
 * scrolling off (`public/index.html`), so without one a long site could never
 * be read past its first screen, and a site should not have to know that.
 */

import { createElement, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SITE_BASE_CSS, SITE_SCOPE_CLASS, googleFontsUrl, type ResolvedWebsitePage, type WebsiteDesign } from "@context/shared";
import { emojiPictures } from "../../share/emojiPictures";
import { publishedImages } from "../../share/publishedImages";
import { PREFETCH_LIMIT } from "../siteAnswers";
import { stopRecordingForVisit } from "../../observability/client";
import { designedPageHtml, sitePathOf } from "./designHtml";
import { loadTurnstile, SITE_KEY } from "../../share/HumanCheck.web";
import { wireSiteForms, type SiteFormCheck, type SiteFormSubmit } from "./siteForms";
import { applySiteParams } from "./siteParams";
import { adoptSiteSheet, canAdoptSheets } from "./siteSheet";

export const designedSiteAvailable = true;

const FONT_LINK = "data-context-site-font";

/** Cloudflare Turnstile in a site form's slot, with the action the server accepts (`HumanCheck.web.tsx`). */
const turnstileCheck: SiteFormCheck = (slot, onToken) => {
  if (SITE_KEY === "") return null;
  let widgetId: string | null = null;
  let cancelled = false;
  void loadTurnstile().then((turnstile) => {
    if (cancelled) return;
    if (turnstile === null) {
      slot.textContent = "The check in front of this form could not run. Reload the page and try again.";
      return;
    }
    widgetId = turnstile.render(slot, {
      sitekey: SITE_KEY,
      action: "collect",
      callback: (token) => onToken(token),
      "expired-callback": () => onToken(null),
      // Cloudflare refuses a host the widget does not list (a custom domain, say): said in the slot, never a silent dead button.
      "error-callback": () => {
        onToken(null);
        slot.textContent = "The check in front of this form could not run here. Reload the page, or open the form's link instead.";
      },
      theme: "auto",
    });
  });
  return () => {
    cancelled = true;
    const turnstile = (window as unknown as { turnstile?: { remove: (id: string) => void } }).turnstile;
    if (widgetId !== null && turnstile !== undefined) turnstile.remove(widgetId);
  };
};

export function DesignedSite({
  view,
  design,
  navigate,
  hrefFor,
  prefetch,
  submitForm,
  checkForm = turnstileCheck,
}: {
  view: Extract<ResolvedWebsitePage, { kind: "page" }>;
  design: WebsiteDesign;
  navigate: (routePath: string) => void;
  hrefFor: (routePath: string) => string;
  prefetch?: (routePath: string) => void;
  /** `submitThroughLink`, for a page with a Context form on it (`siteForms.ts`). */
  submitForm?: SiteFormSubmit;
  /** The human check in front of a site form; Turnstile unless a test hands one in. */
  checkForm?: SiteFormCheck;
}) {
  const container = useRef<HTMLDivElement | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const html = useMemo(
    () => designedPageHtml(view, design, { emoji: emojiPictures(view.emoji), images: publishedImages(view.images) }),
    [view, design],
  );
  // One object per distinct page. React 19 rewrites the inner HTML whenever this
  // prop is a new object, even with the same text, and a kept page asked for
  // again (the tab shown again, or gone stale) re-renders with an equal one:
  // a fresh object each render wiped every answer typed and every field and
  // section the address chose, while the effects keyed on `html` never ran
  // again to put them back.
  const inner = useMemo(() => ({ __html: html }), [html]);
  // `base: off` on a code note: the site starts from nothing but its own CSS.
  const css = design.base === false ? design.css : `${SITE_BASE_CSS}\n${design.css}`;
  // The sheet is adopted, not written into a <style>, so a style policy cannot
  // refuse it (`siteSheet.ts`); a browser that cannot adopt keeps the element.
  const [inlineStyle, setInlineStyle] = useState(() => !canAdoptSheets());
  // Before the sheet below: a session recording keeps stylesheets as written, and this one is the site's own.
  useLayoutEffect(stopRecordingForVisit, []);
  useLayoutEffect(() => {
    if (inlineStyle) return;
    const release = adoptSiteSheet(css);
    if (release === null) {
      setInlineStyle(true);
      return;
    }
    return release;
  }, [css, inlineStyle]);

  // The site's fonts, from Google Fonts only, the way the default look loads its serif.
  useEffect(() => {
    const links: HTMLLinkElement[] = [];
    for (const raw of design.fonts) {
      const href = googleFontsUrl(raw);
      if (href === null) continue;
      const loaded = [...document.querySelectorAll<HTMLLinkElement>(`link[${FONT_LINK}]`)].some(
        (link) => link.getAttribute("href") === href,
      );
      if (loaded) continue;
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.setAttribute(FONT_LINK, "");
      document.head.appendChild(link);
      links.push(link);
    }
    return () => links.forEach((link) => link.remove());
  }, [design.fonts]);

  // Real addresses on this site's links, so hovering and new tabs are right;
  // the site path is kept beside it for following the link in place. Only
  // `data-ctx-*` is ours: the sanitizer strips it from anything a site writes.
  useEffect(() => {
    const root = container.current;
    if (root === null) return;
    let ahead = 0;
    for (const anchor of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
      // A link this effect already rewrote keeps the site path it was given.
      // Reading its rewritten href again took `/seyi/search` for a page named
      // `seyi/search` and wrote `/seyi/seyi/search`, so whenever the effect ran
      // twice on the same page (a later render with a new `hrefFor`) every
      // link doubled the workspace name (prod, 2026-12-19, Clean URLs on).
      // Only `data-ctx-path` is ours: the sanitizer strips it from a site's own markup.
      const path =
        anchor.getAttribute("data-ctx-path") ?? sitePathOf(anchor.getAttribute("href") ?? "", view.routePath);
      if (path === null) continue;
      anchor.setAttribute("data-ctx-path", path);
      anchor.setAttribute("href", hrefFor(path));
      // Every page this one links to is fetched now, so even a first click
      // draws at once (`siteAnswers.ts`); each is fetched once per tab.
      const [route] = path.split("#");
      if (route !== view.routePath && ahead < PREFETCH_LIMIT) {
        ahead += 1;
        prefetch?.(route!);
      }
    }
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.("a[data-ctx-path]");
      if (anchor === null || anchor === undefined || anchor.getAttribute("target") === "_blank") return;
      const path = anchor.getAttribute("data-ctx-path")!;
      const [route, hash] = path.split("#");
      if (route === view.routePath && hash !== undefined) return;
      event.preventDefault();
      navigate(route!);
    };
    // A link the pointer or focus reaches is fetched ahead too, in case its
    // first fetch failed or it was past the limit.
    const onIntent = (event: Event) => {
      const anchor = (event.target as Element | null)?.closest?.("a[data-ctx-path]");
      if (anchor === null || anchor === undefined) return;
      const [route] = anchor.getAttribute("data-ctx-path")!.split("#");
      if (route !== view.routePath) prefetch?.(route!);
    };
    root.addEventListener("click", onClick);
    root.addEventListener("pointerover", onIntent);
    root.addEventListener("focusin", onIntent);
    return () => {
      root.removeEventListener("click", onClick);
      root.removeEventListener("pointerover", onIntent);
      root.removeEventListener("focusin", onIntent);
    };
  }, [html, hrefFor, navigate, prefetch, view.routePath]);

  // The address's query picks what shows and fills fields, before forms are wired (`siteParams.ts`).
  useEffect(() => {
    const root = container.current;
    if (root === null) return;
    return applySiteParams(root, window.location.search);
  }, [html]);

  // A form the site drew is sent through its collect link, never by the browser (`siteForms.ts`).
  useEffect(() => {
    const root = container.current;
    if (root === null) return;
    return wireSiteForms(root, { submit: submitForm, check: checkForm });
  }, [html, submitForm, checkForm]);

  // A new page opens at its top, as a page load would.
  useEffect(() => {
    if (scroller.current !== null) scroller.current.scrollTop = 0;
  }, [view.routePath]);

  return createElement(
    "div",
    {
      ref: scroller,
      "data-testid": "site-scroll",
      style: { height: "100%", flex: "1 1 0%", minHeight: 0, overflowY: "auto", WebkitOverflowScrolling: "touch" },
    },
    // Set as text, so it is never read as markup; every rule is scoped below.
    inlineStyle ? createElement("style", null, css) : null,
    createElement("div", {
      className: SITE_SCOPE_CLASS,
      "data-testid": "site-designed",
      ref: container,
      dangerouslySetInnerHTML: inner,
    }),
  );
}

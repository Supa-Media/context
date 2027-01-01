/**
 * `write_note` `site` — a website's status, a check, Publish, screenshots and
 * the kept versions to roll back to, from an agent.
 *
 * On `write_note` rather than a tool of its own because clients cache the
 * tool list: an argument reaches every connected client the day it ships, a
 * new tool only those that re-fetch (docs/decisions/gateway-protocol.md, "A
 * new argument reaches a client that a new tool cannot").
 *
 * The owner decided (2026-10-03) that owners and editors may publish through
 * MCP, as they may press Publish in the app. Everything is decided by the
 * control plane (`apps/convex/functions/lib/websites/agentSite.ts`); this
 * file only words its answer. Publish is one call (Dev, 2026-12-11): with no
 * `draft` it reads the status, refuses only on what stops Publish, and
 * releases that draft, saying what went live. A `draft` (the fingerprint a
 * status or check gave) still publishes exactly what was checked, or says
 * the folder changed since.
 */

import { ControlPlaneError } from "../../controlPlane.js";
import { toolError, toolText } from "../results.js";
import { SWITCH_OFF, describeOn, formPageFor } from "./siteOn.js";
import { describeSiteMap } from "./siteMap.js";
import { publishNow, shownAsTextLines } from "./sitePublish.js";

const ACTIONS = new Set(["status", "check", "publish", "screenshot", "history", "domain", "on"]);
const SIZES = ["phone", "tablet", "desktop"];
/** How many pictures of a saved page one call takes. */
const MOST_PICTURES = 3;

/** How to publish, in every answer that can lead to it: one call, no draft to copy. */
const PUBLISH_HINT = 'to publish: manage { action: "website", args: { action: "publish" } }';

/** One sentence for every refusal, so it says nothing about why. */
const REFUSED =
  "only this workspace's owners and editors can see a website's status or publish it, from a connection that can write. Ask an owner or editor to do it.";

/** One width's measurements, as lines an agent can act on. */
function describeShot(shot, section) {
  const m = shot.measurements;
  const lines = [`${shot.size} (${shot.width}px wide, ${shot.height}px shown${section === undefined ? "" : `, from "${section}" down`}${shot.truncated ? ", cut short" : ""}):`];
  // A picture that stops above what was changed was read as the change being there (2026-12-31).
  if (shot.truncated) {
    lines.push(
      `- this picture stops before the end of the page${shot.below > 0 ? ` (${shot.below}px are below it)` : ""}. If what you changed is not in it, you have not seen it: ` +
        "take another screenshot with section set to that part's heading before you say how it looks",
    );
  }
  lines.push(
    m.overflowX > 0
      ? `- sideways scroll: content is ${m.overflowX}px wider than the screen${m.wide.length ? ` (widest: ${m.wide.map((w) => `${w.element} +${w.by}px`).join(", ")})` : ""}`
      : "- no sideways scroll",
  );
  lines.push(
    m.bottomReachable
      ? `- the bottom of the page can be scrolled to (${m.scrollHeight}px of content in a ${m.viewportHeight}px screen)`
      : `- the bottom of the page cannot be scrolled to: ${m.scrollHeight}px of content, scrolling stops short`,
  );
  if (m.clipped.length > 0) lines.push(`- boxes hiding content: ${m.clipped.map((c) => `${c.element} hides ${c.hidden}px`).join(", ")}`);
  if (m.brokenImages.length > 0) lines.push(`- pictures that did not load: ${m.brokenImages.join(", ")}`);
  if (m.textLength === 0) lines.push("- the page shows no text at all");
  if (m.headings.length > 0) lines.push(`- outline: ${m.headings.join(" · ")}`);
  if (shot.errors.length > 0) lines.push(`- errors in the page: ${shot.errors.join(" | ")}`);
  return lines.join("\n");
}

/**
 * The saved page, before it is published: the page is drawn by the control plane and handed to the browser, so it never
 * has an address. With no section it shows the parts that differ from the published page, at phone width.
 */
async function photographDraft(store, target, sizes, section) {
  if (target.url === null) return toolError(target.message ?? REFUSED);
  // An older control plane does not know the word, and answers with the live page.
  if (typeof target.html !== "string") return toolError("a picture of the saved page is not available yet; run a site check, which reads the saved pages");
  const changed = Array.isArray(target.changed) ? target.changed : [];
  const parts = (changed.length > 0 ? changed : [""]).slice(0, Math.max(1, Math.floor(MOST_PICTURES / sizes.length)));
  const result = await store.shootSite({ url: target.url, html: target.html, sizes, ...(section === undefined ? { sections: parts } : { section }) });
  if (result.error) return toolError(`no picture of the saved page: ${result.error}. Nothing was published. Try again, or run a site check, which needs no browser`);
  // An older browser Worker does not know `html`, and photographs what the address serves: the live page.
  if (result.drawn !== true) return toolError("a picture of the saved page is not available yet; run a site check, which reads the saved pages");
  const where = (part) => (part === "" ? "the top of the page" : `"${part}"`);
  const text = [
    `${target.address} as it is saved now, before it is published (draft ${target.draft ?? "?"}). Visitors still see ${target.revision === null || target.revision === undefined ? "nothing here" : `revision ${target.revision}`}.`,
    changed.length > 0 ? `different from the published page: ${changed.map(where).join(", ")}.` : "this page's own words and design are the same as the published ones. A menu, or a list of other notes, can still differ.",
  ];
  const left = section === undefined ? changed.slice(parts.length) : [];
  if (left.length > 0) text.push(`not in these pictures: ${left.map(where).join(", ")}. Ask for each with section.`);
  const shown = Array.isArray(target.shownAsText) ? target.shownAsText : [];
  if (shown.length > 0) text.push(`visitors would read this code as words on the page: ${shown.join(" · ")}. Fix it before publishing.`);
  for (const shot of result.shots) {
    if (shot.missed === true) text.push(`the page does not show the heading "${shot.section}", so that picture is the top of the page instead.`);
  }
  const partOf = (shot) => section ?? (shot.missed === true ? undefined : shot.section || undefined);
  text.push(...result.shots.map((shot) => describeShot(shot, partOf(shot))));
  text.push(...result.failures.map((f) => `${f.size}${f.section ? `, "${f.section}"` : ""}: failed: ${f.reason}`));
  return pictures(text, result.shots, (shot) => `${shot.size}, ${shot.width}px${partOf(shot) === undefined ? "" : `, from "${partOf(shot)}" down`}:`);
}

function pictures(text, shots, label) {
  return {
    content: [
      { type: "text", text: text.join("\n\n") },
      ...shots.flatMap((shot) => [
        { type: "text", text: label(shot) },
        { type: "image", data: shot.jpeg, mimeType: "image/jpeg" },
      ]),
    ],
    ...(shots.length === 0 ? { isError: true } : {}),
  };
}

async function photograph(store, target, sizes, section) {
  if (target.url === null) return toolError(target.message ?? REFUSED);
  const result = await store.shootSite({ url: target.url, sizes, ...(section === undefined ? {} : { section }) });
  if (result.error) return toolError(`no screenshot: ${result.error}. Try again, or run a site check, which needs no browser`);
  const header = `${target.url} (published revision ${target.revision ?? "?"}), as a signed-out visitor sees it:`;
  const text = [header, ...result.shots.map((shot) => describeShot(shot, section)), ...result.failures.map((f) => `${f.size}: failed: ${f.reason}`)];
  return pictures(text, result.shots, (shot) => `${shot.size}, ${shot.width}px:`);
}

/** `access` is the caller's `{ scope, rules, overrides }`, read only by `on` to open the form's page. */
export async function toolSiteAction(store, args, access = null) {
  const request = args.site;
  if (!request || typeof request !== "object" || !ACTIONS.has(request.action)) {
    return toolError(
      'site must be { action: "status" }, { action: "check", inspect? }, { action: "publish", draft? }, { action: "screenshot", page?, sizes?, section?, unpublished? }, { action: "history", revision?, inspect? } or { action: "domain", hostname? }',
    );
  }
  if (args.content !== undefined || args.comment !== undefined || args.images !== undefined) {
    return toolError("pass site on its own: it reads or publishes the website and writes no note");
  }
  if (request.draft !== undefined && (typeof request.draft !== "string" || !/^[0-9a-f]{16}$/.test(request.draft))) {
    return toolError('draft must be the 16-character draft a site status returned, e.g. "3fa9c2e01b7d4a65"; call status first');
  }
  if (
    request.inspect !== undefined &&
    (!["check", "history"].includes(request.action) ||
      typeof request.inspect !== "string" ||
      !(request.action === "check" ? /^website\/[^\0]{1,300}\.md$/ : /^[^\0]{1,300}\.md$/).test(request.inspect) ||
      (request.action === "history" && request.revision === undefined))
  ) {
    return toolError(
      'inspect goes with action "check" and names a note under website/, e.g. "website/layout.html.md", or with "history" and a revision, naming one page of that version; drop inspect otherwise',
    );
  }
  if (
    request.revision !== undefined &&
    (request.action !== "history" || !Number.isSafeInteger(request.revision) || request.revision < 0)
  ) {
    return toolError('revision goes with action "history" and is a revision number a history listed, e.g. 12; call history first to list them');
  }
  if (
    request.page !== undefined &&
    (request.action !== "screenshot" || typeof request.page !== "string" || !/^\/[^\0]{0,300}$/.test(request.page))
  ) {
    return toolError('page goes with action "screenshot" and is an address on the site, e.g. "/" or "/about"; pass one like those, or leave page out');
  }
  if (
    request.sizes !== undefined &&
    (request.action !== "screenshot" ||
      !Array.isArray(request.sizes) ||
      request.sizes.length === 0 ||
      !request.sizes.every((size) => SIZES.includes(size)))
  ) {
    return toolError('sizes goes with action "screenshot" and lists phone, tablet and/or desktop; pass those names, or leave sizes out');
  }
  if (
    request.section !== undefined &&
    (request.action !== "screenshot" || typeof request.section !== "string" || request.section.trim() === "" || request.section.length > 200)
  ) {
    return toolError('section goes with action "screenshot" and is a heading on the page, e.g. "Photos", to start the picture there; pass one, or leave section out');
  }
  if (request.unpublished !== undefined && (request.action !== "screenshot" || typeof request.unpublished !== "boolean")) {
    return toolError('unpublished goes with action "screenshot": pass true to see the saved page before it is published, or leave unpublished out');
  }
  if (
    request.hostname !== undefined &&
    (request.action !== "domain" || typeof request.hostname !== "string" || !/^[^\s\0]{1,253}$/.test(request.hostname.trim()))
  ) {
    return toolError('hostname goes with action "domain" and is the domain to connect, e.g. "example.com" or "blog.example.com"');
  }
  if (request.form !== undefined && request.action !== "on") {
    return toolError('form goes with action "on" and names the form\'s page under website/; drop form otherwise');
  }
  if (typeof store.site !== "function") {
    return toolError("websites are not available on this deployment; tell the person, and don't try again");
  }
  if (request.action === "screenshot" && typeof store.shootSite !== "function") {
    return toolError("screenshots are not available on this deployment; run a site check instead, which needs no browser.");
  }
  let form = null;
  if (request.action === "on") {
    if (store.siteSwitch !== true || access === null) return toolError(SWITCH_OFF);
    const page = await formPageFor(store, request.form, access);
    if (page.refusal) return page.refusal;
    form = page.path;
  }
  if (request.action === "publish" && request.draft === undefined) return await publishNow(store, { refused: REFUSED, off: OFF });
  let answer;
  try {
    answer = await store.site({
      action: request.action,
      ...(request.draft ? { draft: request.draft } : {}),
      ...(request.inspect ? { inspect: request.inspect } : {}),
      ...(request.revision !== undefined ? { revision: request.revision } : {}),
      ...(request.action === "screenshot" ? { page: request.page ?? "/" } : {}),
      ...(request.unpublished === true ? { unpublished: true } : {}),
      ...(request.hostname !== undefined ? { hostname: request.hostname.trim() } : {}),
      ...(form !== null ? { form } : {}),
    });
  } catch (error) {
    // A slow answer is not an outage, and a publish we stopped waiting for
    // may still have landed: say which, so an agent checks rather than
    // publishing again blind or reporting the service down.
    if (error instanceof ControlPlaneError && error.reason === "timed out") {
      return toolError(
        request.action === "publish"
          ? 'the website took too long to answer, so this publish may or may not have landed. Check with site: { action: "history" } before publishing again.'
          : request.action === "on"
            ? 'the website took too long to answer, so it may or may not be on now. Check with site: { action: "status" } before asking again.'
            : `the website took too long to answer this ${request.action}. Try again in a minute.`,
      );
    }
    throw error;
  }
  if (answer === null) return toolError(REFUSED);
  if (request.unpublished === true) return await photographDraft(store, answer, request.sizes ?? ["phone"], request.section?.trim());
  if (request.action === "screenshot") return await photograph(store, answer, request.sizes ?? SIZES, request.section?.trim());
  if (request.action === "check") return describeCheck(answer);
  if (request.action === "history") return describeHistory(answer);
  if (request.action === "domain") return describeDomain(answer);
  if (request.action === "on") return describeOn(answer);
  return request.action === "status" ? describeStatus(answer) : describePublish(answer);
}

function when(ms) {
  return typeof ms === "number" ? ` (${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC)` : "";
}

function describeStatus(site) {
  if (!site.enabled) {
    return toolText(site.settingsUrl ? `${OFF} Send them this to turn it on: ${site.settingsUrl}` : OFF);
  }
  const lines = [
    `website: on · draft ${site.draft} · published revision ${site.publishedRevision ?? "none yet"}${when(site.publishedAt)}`,
  ];
  if (site.addresses.length > 0) lines.push(`addresses: ${site.addresses.join(", ")}`);
  const page = (entry) => `${entry.path}${entry.address ? ` → ${entry.address}` : ""}`;
  const changed = site.pages.filter((entry) => entry.changed);
  const problems = site.pages.filter((entry) => entry.problems.length > 0);
  const live = site.pages.filter((entry) => entry.status === "live");
  const drafts = site.pages.filter((entry) => entry.status === "draft");
  lines.push(
    changed.length === 0 && site.removed.length === 0
      ? "nothing changed since the last publish."
      : `changed since the last publish (${changed.length}): ${changed.map(page).join("; ") || "none"}`,
  );
  if (site.removed.length > 0) {
    lines.push(`publishing takes down (${site.removed.length}): ${site.removed.map(page).join("; ")}`);
  }
  if (problems.length > 0) {
    lines.push(`problems that stop Publish (${problems.length}):`);
    for (const entry of problems) lines.push(`- ${entry.path}: ${entry.problems.join(" ")}`);
  }
  lines.push(...shownAsTextLines(site.pages));
  if (site.visits) {
    const { week, month, pages } = site.visits;
    const top = pages.slice(0, 5).map((entry) => `${entry.address} ${entry.month}`).join(", ");
    lines.push(`visits (page openings, some bots included, counted since Dec 31, 2026): ${week} in the last 7 days, ${month} in the last 30${top ? `; most opened in 30 days: ${top}` : ""}.`);
  }
  lines.push(`pages: ${live.length} published when you publish, ${drafts.length} drafts.`);
  lines.push(...describeSiteMap(site.pages));
  const editable = site.pages.filter((entry) => typeof entry.editUrl === "string" && entry.role === null);
  if (editable.length > 0) {
    lines.push(`to write a page themselves, a person opens it in the app: ${editable.map((entry) => `${entry.path} ${entry.editUrl}`).join("; ")}`);
  }
  if (site.settingsUrl) lines.push(`website settings (domain, turning it off): ${site.settingsUrl}`);
  lines.push(
    problems.length > 0
      ? "fix the problems, then check again."
      : PUBLISH_HINT,
  );
  return toolText(lines.join("\n"));
}

function size(bytes) {
  if (typeof bytes !== "number") return "";
  if (bytes < 1024) return ` (${bytes} B)`;
  if (bytes < 1024 * 1024) return ` (${Math.round(bytes / 1024)} KB)`;
  return ` (${(bytes / 1024 / 1024).toFixed(1)} MB)`;
}

const OFF = "the website is off. Only the workspace's owner can turn it on, in the app; until then nothing under website/ is published.";

function describeCheck(check) {
  if (!check.enabled) return toolText(OFF);
  const lines = [`website check · draft ${check.draft}`];
  const routes = check.routes.map((route) => `${route.address} ← ${route.path}${route.status === "live" ? "" : ` (${route.status})`}`);
  lines.push(`addresses (${routes.length}): ${routes.join("; ") || "none"}`);
  let blocking = 0;
  if (check.pageProblems.length > 0) {
    blocking += check.pageProblems.length;
    lines.push(`problems that stop Publish (${check.pageProblems.length}):`);
    for (const page of check.pageProblems) lines.push(`- ${page.path}: ${page.problems.join(" ")}`);
  }
  if (check.links.length > 0) {
    lines.push(`links that go nowhere (${check.links.length + check.more.links}):`);
    for (const link of check.links) lines.push(`- ${link.path}:${link.line} → ${link.target}: ${link.problem}`);
    if (check.more.links > 0) lines.push(`- …and ${check.more.links} more; fix these and check again.`);
  }
  if (check.pictures.length > 0) {
    lines.push(`pictures (${check.pictures.length}):`);
    for (const picture of check.pictures) {
      const labels = (picture.labels ?? []).map((label) => `, "${label}"`).join("");
      lines.push(`- ${picture.name}${size(picture.bytes)}${labels}, used by ${picture.usedBy.join(", ")}${picture.problem ? `: ${picture.problem}` : ""}`);
    }
  }
  const removed = check.code.flatMap((note) =>
    note.removed.map((removal) => `- ${note.path}${removal.line === null ? "" : `:${removal.line}`} ${removal.what}: ${removal.why}`),
  );
  if (removed.length > 0) {
    lines.push(`removed by the cleaner (${removed.length + check.more.removed}):`, ...removed);
    if (check.more.removed > 0) lines.push(`- …and ${check.more.removed} more.`);
  }
  if (check.warnings.length > 0) {
    lines.push(`draws nothing, or less than it says (${check.warnings.length}):`);
    for (const warning of check.warnings) lines.push(`- ${warning.path}: ${warning.why}`);
  }
  const found = check.links.length + removed.length + check.warnings.length + check.pictures.filter((p) => p.problem).length;
  if (found === 0 && blocking === 0) lines.push("nothing to fix.");
  lines.push(
    blocking > 0
      ? "fix the problems that stop Publish, then check again."
      : PUBLISH_HINT,
  );
  if (check.inspected) {
    const fence = check.inspected.path.endsWith(".css.md") ? "css" : "html";
    lines.push(
      "",
      `${check.inspected.path} as the site draws it${check.inspected.truncated ? " (cut short)" : ""}:`,
      `\`\`\`${fence}`,
      check.inspected.output,
      "\`\`\`",
    );
  }
  return toolText(lines.join("\n"));
}

function describePublish(result) {
  if (result.message) return toolError(result.message);
  if (result.conflict) {
    return toolError(
      `not published: the website folder changed after you checked it; it is now draft ${result.draft}. ` +
        "Check it again with site status before publishing, so you release what you looked at.",
    );
  }
  if (!result.published) {
    if (result.problems.length === 0) return toolError("not published: saves kept landing while publishing; try again.");
    return toolError(
      [`not published. Fix these pages, then publish again:`, ...result.problems.map((p) => `- ${p.path}: ${p.message}`)].join("\n"),
    );
  }
  const lines = [`published draft ${result.draft} as revision ${result.revision ?? "?"}.`];
  if (result.addresses.length > 0) lines.push(`live at: ${result.addresses.join(", ")}`);
  return toolText(lines.join("\n"));
}

/**
 * The kept versions, or one version's files to write back. Rolling back is
 * writing them: they become the draft, and the same Publish releases them.
 */
function describeHistory(history) {
  if (history.message) return toolError(history.message);
  if (history.version === null) {
    if (history.versions.length === 0) return toolText("no published versions are kept yet; each Publish keeps one, the last 5.");
    const lines = ["published versions kept (newest first; each Publish keeps one, the last 5):"];
    for (const version of history.versions) {
      lines.push(`- revision ${version.revision}${when(version.publishedAt)}: ${version.pages} pages${version.live ? " (live now)" : ""}`);
    }
    lines.push('to see one version\'s files: manage { action: "website", args: { action: "history", revision: N } }');
    return toolText(lines.join("\n"));
  }
  const version = history.version;
  const lines = [
    `revision ${version.revision}${when(version.publishedAt)}, as it was published. To roll back, write each file below with write ` +
      "(read the note first and pass its etag where it still exists). That makes it the draft; check it, then publish it. Nothing goes live before.",
  ];
  if (version.addedSince.length > 0) {
    lines.push(`added since this version (draft or delete them to match it): ${version.addedSince.join(", ")}`);
  }
  if (version.withheld > 0) {
    lines.push(`${version.withheld} page${version.withheld === 1 ? " is" : "s are"} not shown: privacy.md holds them back now, or they are encrypted.`);
  }
  if (version.more.length > 0) {
    lines.push(`too long for one answer; ask for each with inspect: ${version.more.join(", ")}`);
  }
  for (const file of version.files) {
    const fence = "`".repeat(Math.max(4, ...[...file.text.matchAll(/`{3,}/g)].map((run) => run[0].length + 1)));
    lines.push("", `${file.path}:`, `${fence}markdown`, file.text.replace(/\n$/, ""), fence);
  }
  return toolText(lines.join("\n"));
}

const STAGES = {
  ownership: "waiting for the records to show up in DNS",
  routing: "ownership proved; waiting for the domain to point at Context",
  https: "pointed at Context; its secure certificate is being issued",
  live: "live",
};

const PROBLEMS = {
  ROUTING_BLOCKED: (domain) => `${domain.hostname} isn't reaching Context: the ${domain.apex ? "ALIAS" : "CNAME"} record must match exactly.`,
  CERTIFICATE_FAILED: () =>
    "a CAA record on the domain may not allow our certificate providers: remove it, or add letsencrypt.org and pki.goog.",
  TIMED_OUT: () => "checks stopped after three days without both records; fix them, then ask for the domain again to restart the checks.",
  PROVIDER_REFUSED: () => "the certificate provider turned it down: check the name, or remove it in the app and connect it again.",
  NOT_CONFIGURED: () => "Context is finishing its side of the setup; checks keep running.",
  PROVIDER_UNAVAILABLE: () => "a check couldn't finish just now; checks keep running.",
};

/**
 * The workspace's domain and what is left to do, in an order a person can be
 * walked through: the records at their DNS provider, one at a time.
 */
function describeDomain(answer) {
  const lines = [];
  if (answer.message) lines.push(`not done: ${answer.message}`);
  if (!answer.available) {
    lines.push("custom domains aren't available on this deployment.");
    return lines.length > 1 ? toolError(lines.join("\n")) : toolText(lines.join("\n"));
  }
  const domain = answer.domain;
  if (domain === null) {
    lines.push("no domain is connected. The owner connects one they already own with site: { action: \"domain\", hostname }.");
  } else {
    lines.push(`domain: ${domain.hostname} · ${domain.status === "active" ? "live" : STAGES[domain.stage] ?? domain.stage}`);
    if (domain.problem && PROBLEMS[domain.problem]) lines.push(`problem: ${PROBLEMS[domain.problem](domain)}`);
    if (domain.records.length > 0) {
      const missing = domain.records.filter((record) => !record.done);
      lines.push(
        missing.length === 0
          ? "every DNS record is in place."
          : `DNS records to add at their DNS provider (where the domain's DNS is managed, usually where they bought it), ${missing.length} still missing:`,
      );
      for (const record of domain.records) {
        lines.push(`- ${record.done ? "found" : "missing"}: type ${record.type}, host ${record.host}, value ${record.value}`);
      }
      if (missing.some((record) => record.type === "ALIAS")) {
        lines.push(
          "ALIAS goes on the root (@). Providers call it ALIAS, ANAME or CNAME flattening; where the provider has none, use a subdomain such as www or blog instead.",
        );
      }
      lines.push("DNS changes can take a few minutes to an hour to show; ask for the domain again to check now.");
    } else if (!answer.owner && domain.status !== "active") {
      lines.push("only the workspace's owner is shown the records to add.");
    }
    if (domain.oneClick) lines.push(`one-click setup at ${domain.oneClick.provider}: ${domain.oneClick.url}`);
    if (domain.www) {
      lines.push(`www: ${domain.www.hostname} · ${domain.www.live ? "live, sends visitors to the root" : STAGES[domain.www.stage] ?? domain.www.stage}`);
    }
    if (domain.status === "active") lines.push(`the site is served at https://${domain.hostname}`);
  }
  if (answer.settingsUrl) lines.push(`website settings in the app: ${answer.settingsUrl}`);
  const text = lines.join("\n");
  return answer.message && domain === null ? toolError(text) : toolText(text);
}

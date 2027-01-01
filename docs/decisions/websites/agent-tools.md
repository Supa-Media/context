# Websites: an agent can publish, the draft it checked and nothing newer

_Decided by the owner, 2026-10-03, after an agent built a site through MCP and
had to sign in to a browser to press Publish: "owners and editors" may publish
through MCP._ This widens the section above only in where Publish is pressed;
who may press it, and what it releases, are unchanged.

`write_note` `site: { action: "status" }` reads the folder at the publication
clearance, as Publish does, and answers with a **draft**: a fingerprint of
every file that scan read, by path and etag. `site: { action: "publish", draft
}` runs the same `publishWebsiteAs` the button runs and releases only if the
folder is still that draft; a save that landed in between is a conflict that
names the new draft, never a release of words nobody checked. A conflict still
applies the scan's restrictions, as every scan does. The answer names the new
`siteRevision` and the site's addresses, so "published" means published.

The clearance is the button's: an owner or editor membership, plus the grant's
own `context:write`. `context:private` is not required, because the site is
read at the publication clearance whatever the caller can see. Every refusal
is one `null` (`/gateway/site`), and the audit records the person and the
connection. It is an argument on `write_note`, not a tool, because clients
cache the tool list (`gateway-protocol.md`).

The simplification to resist is publishing "whatever is there now" without
the draft: an agent that checked a page, then lost a race with a person still
typing, would publish half a sentence under its own verification.
`apps/convex/__tests__/controlPlane/siteGateway.test.ts` fails if a member,
a stranger or a stale draft can publish; `apps/mcp/test/siteActions.test.mjs`
fails if the gateway sends a draft the agent did not pass.

## Publish is one call, and needs no judged words (Dev, 2026-12-11)

_Decided by Dev, 2026-12-11: "publishing should be as easy as editing, just a
tool call"._ This changes the two sections above in what an agent has to
pass, not in who may publish or what Publish releases. In a group chat with Tex
it is the asker's own call, at their role in the workspace (Seyi, 2026-12-22;
[tex-service](../texting-assistant/tex-service.md)).

- **No draft to copy.** `site: { action: "publish" }` with no `draft` reads
  the status itself, refuses on any page that stops Publish, and publishes the
  draft it read (`apps/mcp/src/tools/notes/sitePublish.js`), so a save landing
  between that read and the release is still a conflict, never released
  unseen; a conflict reads the status once more. The answer names every page
  that went live and every one taken down, so the agent and the person see
  exactly what was released. Passing `draft` from a check still publishes only
  what was checked, for an agent that wants the stricter form. The race the
  section above resists, a person mid-sentence, is now answered by that list
  and by `history`, which rolls a publish back, rather than by a fingerprint
  every agent had to copy.
- **No judge.** Publishing a site that is already on, as an owner or editor,
  is what the app's Publish button does: the sharing judge no longer asks for
  `person_said` on it (`privacy/widening.js` `sitePublishOnly`,
  `tools/session.js`). Turning a site on (`on`) and share links stay judged,
  and publish stays a widening, so Tex's housekeeping, which refuses every
  widening, still cannot publish.
- **A map of the site.** `status` answers how the site is built: the frame,
  the stylesheets, each layout and the pages that use it, and each address
  with its note, title, menu place and layout (`siteMap.js`), so an agent
  knows which note to change.
- **`op` reads as `action`.** The Lab and Tex's own actions name their verb
  `op`, and Tex sent `site: { op: "publish" }` in a replay. Any object
  argument whose schema has `action` and no `op` reads `op` as `action`
  before it is checked (`texShared/argumentCoercion.cjs` `opMeantAction`).

`apps/mcp/test/siteActions.test.mjs` fails if the one call publishes a draft
other than the one it read, or publishes past a page with a problem;
`agentEgressJudge.test.mjs` fails if a publish is judged or turning a site on
is not.

## A check says what Publish would release, and what the cleaner takes out

_Asked for by the owner, 2026-10-03._ `site: { action: "check" }` answers
before a Publish what an agent could otherwise learn only in a browser: every
address and its file, links in pages and site code that go nowhere (note and
line, with the nearest real address), every picture the site draws with its
size and the files that use it, what the HTML and CSS cleaners remove and why,
and pages or layouts that would draw nothing — the `{ content }` an agent
wrapped in a `<template>` is the classic one. `inspect` returns one code note
as the site draws it, after Context's base sheet.

The cleaners report through an optional `removed` callback
(`packages/shared/src/siteDesign`). It is a side channel that never changes
their output, which `siteDesignReport.test.ts` asserts for every case, so a
check can never describe a site differently from how it is drawn. Links are
judged by the same `websiteLinkDestination` the rewrite uses, against the
routes Publish would release. A check reads at the publication clearance
through the one barrier, writes nothing and publishes nothing
(`controlPlane/siteCheck.test.ts`).

## A screenshot is of a published public page, taken as a stranger

_Asked for by the owner, 2026-10-03, who chose Cloudflare's Browser Rendering
over another vendor._ `site: { action: "screenshot", page }` photographs one
page at phone, tablet and desktop widths and measures what a picture cannot
say: sideways overflow, whether the bottom can be scrolled to, boxes that hide
content, pictures that did not load, errors the page threw.

The browser is its own Worker (`infra/site-shots`), because the gateway stays
free of dependencies other than the collaboration engine and puppeteer is one.
The gateway reaches it through a service binding, so it has no address and no
secret. The control plane decides everything first (`lib/websites/siteShots.ts`):
an owner's or editor's connection, a **live, public** page from the route index
Publish wrote, the deployment's own https address for it, and a budget of
`SITE_SHOTS_PER_HOUR` per workspace that a refusal does not spend. The browser
carries no session, so it sees what any visitor sees: a members-only page or a
draft is refused rather than photographed as a sign-in screen. The Worker
re-checks the address is public https as a second lock, and keeps nothing.

The simplification to resist is letting the agent pass a URL: the browser runs
inside our account, and an arbitrary address is a request forgery against
whatever it can reach. `siteShots.test.ts` and `infra/site-shots/src/shoot.test.ts`
fail if anything but the site's own published public page reaches it.

The widths load together in one browser and are photographed one at a time, each
with its own tab in front, and a page still loading after 10 seconds is
photographed as it stands and says so (2026-12-31). Loaded one after another,
three widths took 19 to 39 seconds; Tex gives a call 20, so most of its
screenshots failed and it asked again, minutes at a time.

A picture stops at 5,000 pixels, and the one cut short says how much is below it
and to look again with `section`, a heading (or a picture's words) the next
picture starts at, 2,000 pixels tall so it is still readable (2026-12-31). On a
page 9,000 pixels tall the photos were below the cut, so Tex told a chat they
swiped, from a picture that stopped above them. A section nobody finds names the
page's headings rather than photographing the top.

### The saved page can be looked at before it is published

_Asked for by the owner, 2026-12-31: "can it render before publishing?"_ With
`unpublished: true` the picture is of the page as it is saved now. It was needed
because a screenshot of the live page shows a mistake only once visitors have it.

The saved page never gets an address. The control plane draws it with the code
that draws a published page, from one scan at the publication clearance
(`lib/websites/siteDraftPicture.ts`), and answers the gateway with one document.
The gateway hands that to the browser, which draws it in place of whatever the
page's address serves. The simplification to resist is a preview link: anyone it
reached could open the page. The same people who may check a site may ask, and a
note that clearance holds back is missing from the picture too.

It answers with the parts that differ from the published page, by heading, and
photographs up to three of them at phone width, so the look is at what changed
and not at the top of a long page. The document runs no script, so a Context form
or a part chosen by the address shows as it stands before the app works it.
`siteDraftPicture.test.ts` and `shoot.test.ts` fail if a member gets one, if
looking publishes, or if the live page is passed off as the saved one.

## Rolling back is writing an old version back as the draft

_Decided by the owner, 2026-10-03: "Keep last 5"._ Every Publish already copied
each page it released into `.context/website/releases/`. The last five
publishes' copies are now kept rather than one, and `websiteReleaseHistory`
records which pages each holds, by path and copy id, never their words
(`lib/websites/history.ts`). `site: { action: "history" }` lists them;
with `revision` it returns that version's files as they were published, and
the agent writes them back with `write_note`. They become the draft, so
`privacy.md` still decides what is published and nothing goes live before the
same Publish. There is no "restore" that publishes, because that would be a
second way past the check an agent is meant to run.

What a kept version may hold is the point of the decision:

- A **deleted or moved** page keeps its copies until its version ages out. It
  was public when published, and bringing it back is what rolling back is for.
- A **drafted or members-only** page is still in the folder, so its copies stay.
- A page **held back by `privacy.md` or encrypted** loses its copies from every
  kept version at once. Both are absent from the publication snapshot while
  still in the bucket; the wipe reads the path at private scope to tell them
  from a deleted page, and wipes anything present or unreadable. Every scan
  re-checks every kept page its snapshot lacks, so a delete the bucket refused
  is retried by the next scan rather than left until it ages out. A note
  outside `website/` that a page stopped naming with `folder:` reads the same
  as a held-back one and is wiped too; it is still a note, and naming the
  folder again publishes it from the bucket.

Handing a version back re-checks each page as it is now, as a second lock: only
a page published to the workspace now, or gone from the bucket altogether, is
returned. A held-back one is counted and never named.

The simplification to resist is keeping copies of every narrowed page "for
rollback": a copy of a page someone just made private or encrypted is the
plaintext they asked to withdraw. `websiteHistory.test.ts`,
`websiteNarrowing.test.ts` and `controlPlane/siteHistory.test.ts` fail if a
held-back or encrypted page survives in any kept version or is handed back.

## An owner's agent connects the domain; buying one stays in the person's own account

_Asked for by the owner, 2026-10-13_: people should be able to text Tex for a
website, down to "purchasing domains if they don't have one, and setting up
dns if they already have one". Tex sets the site up and hands the person a
link to write it (`status` now names each page's link in the app and the
Website settings link, built by the control plane from `APP_ORIGIN`, as the
console builds them), rather than writing the words for them.

`site: { action: "domain", hostname? }` is the settings screen's custom
domain, for an agent (`lib/websites/agentDomain.ts`). It answers with the view
the screen draws (`domainViewFor`): the stage, the problem, the records to add
(owner only), a one-click setup link when the provider offers one, and the
`www.` companion. With a `hostname`, an owner connects it through the same
`connectDomainAs` the Connect button runs, so the owner-only, Premium-only and
one-domain rules and the `domain.connected` audit line cannot drift; asking
again for the connected domain is "Check again". An editor's agent sees the
domain without its records and cannot connect one. A domain is a second
address for what the site already publishes, so this widens nothing and the
egress gate does not hold it.

**Buying a domain is not a gateway action.** It spends the person's money and
cannot be undone, so it is bought in the person's own registrar
account, only after they say yes to the exact domain and price. The domain is
registered to them, which is non-negotiable #1's exit for the address as well
as the notes. A registrar API that buys on Context's account (Cloudflare's
Registrar API) would need our billing profile, our registrant contact and a
way to charge the person: that is a billing decision for the owner, not a
default.

The simplification to resist is letting an editor's agent connect a domain
because it may publish: choosing an address is the owner's call, as minting a
link is. `controlPlane/siteDomain.test.ts` fails if a member, a stranger or an
editor connects one, or if the agent's records differ from the screen's.

## An owner's or editor's agent turns a site on for one form (Sayo, 2026-12-04)

Until forms cut B2, only the owner could turn a website on, in the app's
Website settings. Sayo said yes to B2 with Steve's conditions on 2026-12-04
("Yes to both B1 and B2 with Steve's conditions"): when a workspace has no
site, an owner's or editor's agent may turn it on so the form it just built is
live at `<handle>.ctxlc.site`.

`site: { action: "on", form: "website/<page>.md" }` does that, and nothing
wider (`apps/mcp/src/tools/notes/siteOn.js`,
`apps/convex/functions/lib/websites/agentSiteOn.ts`):

- **Off unless the deployment sets `CONTEXT_FORMS_SITE_SWITCH = "on"`.**
  On in staging and previews since 2026-12-06 and in production since
  2026-12-07, once its last cut B condition (no field named for a password,
  card, PIN or SSN, #454) landed.
- **Owner or editor, checked in code.** The grant is cleared as an editor's,
  the file access is asked again at `editor`, and the lifecycle row is written
  at `editor` only when a form is named. The Settings switch stays owner-only.
- **A form-only start.** The page must be under `website/`, readable by the
  caller and carry a form block (the gateway reads it). The website folder
  must hold nothing else: turning a site on publishes what its folder holds,
  so anything beside the form goes back to the owner's call in the app. No
  starter homepage is written. The audit line names the form.
- **Judged like every widening.** It publishes to anyone, so the sharing judge
  reads the person's own words for "turn on the website and publish it with
  the page …" (`privacy/widening.js`); a form-woken turn has no words and is
  refused.

Taking a site down stays the owner's own action. The simplification to resist
is letting this switch turn a site on over a folder that already holds pages:
that publishes notes nobody asked about. `controlPlane/siteOn.test.ts` fails
if a member's agent turns a site on, if an editor's cannot, if a folder
holding anything beside the form is turned on, or if a starter page is
written; `apps/mcp/test/siteOn.test.mjs` fails if the switch works with the
flag off, for a page with no form, or unjudged.

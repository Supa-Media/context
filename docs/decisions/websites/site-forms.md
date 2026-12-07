# A site draws its own forms, and answers go through the form's collect link

_Decided by Dev, 2026-12-07 ("I want our custom sites to have the full ability
to create forms using any UI they want, and form submissions going to the
underlying csv that has the row playbooks"; design approved "YES BUILD").
Forms cut C, stage 1. Part of [Bucket-backed websites](../websites.md)._

**A site may draw a form in any HTML and CSS.** An HTML page or layout writes
`<form data-context-form="@handle/link">` and its own fields inside it:
`input` (text, email, tel, number, date, checkbox, radio, url, search),
`select`/`option`, `textarea`, `button`, `label`, `fieldset` and `legend`.
Each field's `name` is a field of the form's block. An element marked
`data-context-done` is shown in the form's place once an answer is sent.

**The site never decides where answers go.** The sanitizer
(`packages/shared/src/siteDesign/html.ts`) keeps a `<form>` only with
`data-context-form`, and keeps no `action`, `method`, `target`, `formaction`,
`form` or `name` on it, so the browser has nowhere to post it. A field outside
such a form is dropped. The page's own script (`apps/mobile/features/site/website/siteForms.ts`)
reads the named fields, runs the same Turnstile check a collect page runs, and
sends them through `submitThroughLink`, the collect link's one write.

**So nothing new is public.** The attribute names a collect link the owner
minted (`manage share_link`, mode `collect`, judged on the person's words).
The link names the form note; the note's block names the fields and the
answers sheet; the server checks every value against the block
(`validateSubmission`) and refuses a field it does not declare. A revoked,
read-only, folder or unknown link gets the one `LINK_NOT_COLLECTING` sentence,
and the link's cap, its 80% alert and Turnstile failing closed all hold. The
answer lands in `forms/<name>/<name>.csv` through the control plane's file
operation, which hands the save to the form wake
([form-wakes](../forms/form-wakes.md)), so the playbook's handler, Tex or any
bot, gets ids only.

**Read through `Element.prototype`.** A field's name is a block field name
(`^[a-z][a-z0-9_]{0,31}$`), and a field named `children` or `submit` would
stand in for the form's property of that name, so the page script never reads
a site's form through the element's own properties.
A real browser check holds this (jsdom has no named properties on forms).

**Stage 2 is site JavaScript**, on an origin with no login
([code-notes](./code-notes.md)); a scripted form will post the same
`submitThroughLink` arguments. Not built.

Tests: `apps/convex/__tests__/siteDesignForms.test.ts` (what the sanitizer
keeps and drops), `apps/mobile/__tests__/siteForms.test.ts` (reading,
sending, refusals, no browser post).

**The human check needs the host.** Turnstile answers only on hosts its widget
lists: `context.lc` works today, `<handle>.ctxlc.site` needs `ctxlc.site` added
to the widget once, and a custom domain needs its own entry. A host it refuses
says so in the form's check slot rather than leaving a dead button.

**Context's notice cannot be styled away.** On context.lc the line under a
site form is drawn with inline `!important` display, visibility and opacity,
which no rule in a site's sheet outranks (checked in Chromium). It is not drawn
on `ctxlc.site` or a custom domain: no one signs in to Context there.

**Not bound to the site's own workspace.** A collect link is public by its
owner's choice: anyone holding it can already answer through it, from its page
or with a direct call, so refusing a site that names another workspace's link
would be a check a direct call skips. The cap, Turnstile and the link's
revocation are what bound it.

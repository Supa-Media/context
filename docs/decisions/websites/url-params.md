# A site page reads its address's query, but never draws it as text

_Asked by Dev2, 2026-12-09 ("give context sites a way to read its url
params"), for one serving form that covers whichever months its link names.
Part of [Bucket-backed websites](../websites.md)._

**Two attributes, no site script.** Site JavaScript is not built
([code-notes](./code-notes.md)), so the page's own script
(`apps/mobile/features/site/website/siteParams.ts`) reads
`window.location.search` once per drawn page and applies what the owner wrote:

- `data-context-if="months=2027-01 !months"` shows the element only when one
  of its space-separated tests holds: `name` (the parameter is there), `!name`
  (it is not) or `name=value` (its comma-separated list holds the value, case
  ignored). A hidden element is hidden with an inline `display: none
  !important`, since a site's own `display` rule outranks `hidden`, and every
  field inside it is disabled, so its answers are not sent and a `required`
  field there never blocks Send.
- `data-context-param="name"` on a form field fills it: a text field or
  textarea takes the value, a box or radio is ticked when the list holds its
  own value, and a menu picks the matching option.

**Query text is never page text.** A parameter only chooses among what the
owner wrote, or fills a field a visitor can see and change. Drawing it into a
heading or paragraph was left out on purpose: anyone can craft a link, and a
site that printed `?msg=` would say whatever the link's author wanted, in the
owner's name (a phone number to call, say). Names are `^[a-z][a-z0-9_-]{0,31}$`,
the first of a repeated name wins, and values are cut at 500 characters.

Nothing reaches the server that a visitor could not already type: the form's
block still checks every value (`validateSubmission`).

Tests: `apps/mobile/__tests__/siteParams.test.ts` (conditions, hiding and
disabling, filling, the undo, and that query text is never drawn).

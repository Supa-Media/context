# Organization in a shared workspace

Open the ordinary `organization` folder. Chart shows the visible reporting lines. Files shows its contents with normal note history, sharing and editing. If the folder is absent, an authorized editor can create the first position through Settings → Organization or write the note directly. No deployment creates a position or changes an assignment.

## A position note

For example, `organization/positions/service-lead.md` can contain the following.

```markdown
---
id: service-lead
title: Service lead
kind: bot
reports_to: director
---

Responsible for service quality.
```

Use a stable lowercase identifier with digits and hyphens. If omitted, the filename stem is the identifier. Use `human` or `bot` for kind. Omit `actor` for a vacancy. For an occupied position use the workspace user ID or bound bot name. Omit `reports_to` at the root. Duplicate identifiers and reporting cycles are excluded from the chart. A parent outside the reader's access is omitted.

For an area, add `position: service-lead` to the existing area’s `about.md` alongside its existing metrics. Retain the established area path, history and operational ownership during migration. Policies stay at `policies/<area>/<decision>.md` with the existing workspace fallback. The chart does not copy their contents.

## Edits and approvals

The chart editor and a connected assistant use normal note writes. Fetch the latest note, preserve unrelated fields and body, and provide the current etag for updates. Both the workspace role and the connection's access must permit the write. Read the chart through MCP with `manage`, action `project_authority`, args `{"action":"chart"}`.

Editing role text never records a vote. A signed-in workspace owner separately reviews and saves decision grants in Settings. The grant ledger stores a fingerprint of the positions entrusted with decisions, their reporting chain and their area assignments. It stores no editable roster. Changing a bound occupant or relationship invalidates the grant until an owner reviews the current files and republishes. Display-only changes such as retitling a position do not require republication. An ordinary assistant connection cannot sign as a person.

## Rehearsal and rollback

Use a disposable workspace first. Copy a sanitized area note, create a vacant position and compare Chart and Files as an owner and a reader. Exercise an etag conflict and revoke access. Verify an unrelated hold still prevents a wake. Review conflicts and member visibility before assigning actual actors. Use file history to restore note contents. Republishing authority is a separate authenticated operation. Clear `CONTEXT_AUTHORITY_PREVIEW_WORKSPACE` in the gateway deployment to stop the authority endpoint without deleting notes or the audit trail.

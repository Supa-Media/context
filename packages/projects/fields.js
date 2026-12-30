export const select = Object.freeze([
  "id", "title", "status", "owner", "assignee", "builder", "area", "priority", "percent",
]);

// The list draws these fields before any detail is opened. Lifecycle
// evidence arrives separately from the workspace-wide project index.
export const listFields = Object.freeze([...select, "name", "size", "estimate", "risk", "threads", "prs", "repo",
  "due", "tags", "loop", "parent", "created", "modified", "lead", "blocked", "type", "icon", "color"]);

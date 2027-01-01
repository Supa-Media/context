# Local command contract v1

The definitive types are Command, Node, Role and Error in [src/lib.rs](src/lib.rs). This local API is independent of Cloudflare's internal protocol. CLI exec reads a JSON argument or stdin. HTTP accepts POST /v1/execute with Bearer authentication. Request limit is 4 MiB. The CLI uses owner privileges. Role is assigned by the transport. Unknown fields are rejected.

Success returns `{"ok":true,"result":...}`. Failures return `{"ok":false,"error":"conflict","message":"..."}`. HTTP uses 400 for invalid input, 401 for missing or invalid authentication, 403 for forbidden operations, 404 for missing or hidden nodes, 409 for conflicts, 413 for oversized commands and 500 for internal failures.

| op | Input fields | result |
|---|---|---|
| create | name, kind (note or folder), optional parent, private (default false), markdown (notes only) | Node at version 1 |
| list | optional parent | immediate child Nodes |
| read | id | node and markdown (null for folders) |
| move | id, expected, name, optional parent | updated Node |
| save | id, expected, markdown | updated Node |
| patch | id, expected, properties | updated Node |
| history | id | descending content revision numbers |
| restore | id, expected, revision | Node with old content saved at a new version |
| delete | id, expected | deleted ID under deleted |
| query | optional text, properties, folder | matching note Nodes ordered by path |
| reindex | none | count under indexed |
| arrange | optional parent, ids | count under arranged |
| sort | optional id, sort (or null), inside | sets how a folder, or the workspace, is sorted |
| icon | id, icon (or null) | the icon |
| looks | none | the workspace sort and every icon by path |

Node fields are id (UUID), parent (UUID or null), name, kind, private (explicit flag), version (integer), path (derived relative path). A missing or null parent means root, including on move. To rename in place send the current parent. Names are case sensitive and unique among siblings. Only empty folders can be deleted. A move cannot introduce a cycle.

Guests may list, read and query visible nodes. A private node hides its subtree. Only owners can access history or mutate. Each write checks expected against the current node version when updating an existing node. A move increments its version without adding a content revision.

Query combines a literal FTS5 body phrase with exact typed top-level YAML properties and an optional recursive folder scope. Patch sets top-level properties and removes keys with null values. Patch preserves the body. An opening YAML delimiter requires a closing delimiter.

Example commands

```json
{"op":"create","kind":"folder","name":"Meetings","private":true}
{"op":"create","kind":"note","parent":"<folder-id>","name":"Review.md","markdown":"# Review"}
{"op":"patch","id":"<note-id>","expected":1,"properties":{"status":"ready"}}
{"op":"query","folder":"<folder-id>","properties":{"status":"ready"}}
{"op":"move","id":"<folder-id>","expected":1,"name":"Reviews","parent":null}
{"op":"read","id":"<note-id>"}
```

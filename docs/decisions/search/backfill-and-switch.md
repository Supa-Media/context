# Search progress and workspace isolation

<a id="progress-is-reported-to-the-control-plane-which-owns-the-row"></a>
<a id="the-backfill-percentage-is-derived-and-inherits-the-censuss-owner-only-gate"></a>
<a id="the-switch-lives-in-a-contexts-settings-and-the-server-owns-who-may-throw-it"></a>

## What older apps see (2027-01-01)

A signed-in workspace member asking `fastSearch.status` gets `{ state: "on", canChange: false }`.
Older apps use that answer to hide the progress bar. It says nothing about how recently
the [workspace word index](./object-word-index.md) caught up. A search reports incomplete
results when the object is behind.

The only remaining search switch is the owner's [search by meaning](./meaning-search.md) preference.

<a id="corpus-statistics-are-per-tenant-which-is-why-it-is-a-database-each"></a>

## Why each workspace keeps separate word statistics (2027-01-01)

FTS5 ranks matches using the average document length and the number of documents that contain
each term. A shared table would let one workspace's vocabulary change the order of another's
results, even with a workspace filter on every query.

Within a workspace, the team and private full-text tables keep private terms out of the team's
ranking statistics. The gateway also checks `canSee` on every hit because a note's access can
change after indexing.

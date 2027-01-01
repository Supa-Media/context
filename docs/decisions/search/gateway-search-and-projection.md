# Gateway search

<a id="the-console-searches-through-the-gateways-search-not-a-copy-of-it"></a>
<a id="a-database-we-own-holds-a-copy-of-somebodys-notes-only-where-they-asked"></a>
<a id="a-name-already-taken-in-our-own-account-is-this-contexts-database"></a>
<a id="the-gateway-writes-the-projection-so-the-credential-rides-on-the-binding"></a>

## How the console searches (2027-01-01)

The console, `search_notes` and ChatGPT's `search` use the gateway's search and access checks.
A filename filter only knows about folders the person already opened. It cannot tell them
whether a note exists elsewhere in the workspace.

<a id="fast-search-is-on-for-every-workspace-free-and-premium-and-an-owner-can-turn-it-off"></a>

<a id="a-context-with-a-search-database-is-answered-by-it-alone-never-by-the-bucket"></a>

## Word search and meaning search (2027-01-01)

Word search is available on every plan. It finds exact names, numbers and phrases.
[Search by meaning](./meaning-search.md) can add related notes to the same list when
the workspace owner enables it. Turning it off leaves word search available.

The [workspace object](./object-word-index.md#no-second-search-index-2027-01-01) answers
word searches. If its index is behind or unavailable, the gateway reports the search as
incomplete. Falling back to a bucket scan would make a single query read the whole workspace
and could return names that have since moved.

## Snippets (2027-01-01)

The gateway checks current access before requesting snippets for meaning-only hits.
The [meaning index](./object-meaning-index.md) supplies the snippets in one request,
so a search can show them without opening each matching note in the bucket.

## An assistant's turn holds its index passes until it ends

Found on production, 2026-10-16, when Dev2 saw Tex's searches take over ten
seconds. Every call of an assistant's turn (its model rounds, its searches,
its reads) runs in one Worker invocation, which has six connections, and each
search started an index pass behind it of up to `SEARCH_SUBREQUEST_BUDGET`
calls in every workspace it reached. One turn issued about 2,000 subrequests
whose median wait was a second, while D1, Vectorize and the embedding each
answered in well under one.

So `/agent` (and Try it, and the dream) runs its turn inside
`withSearchPassesHeld` (`search/heldPasses.js`): a pass a search starts is
kept, one per workspace, and started behind the response once the turn has
answered. A search across workspaces holds its own the same way until every
workspace has answered, and asks them all at once rather than its own
workspace first. Nothing is skipped; the passes run later in the same
invocation. A host that cannot defer still runs them inline and capped.

**What fails if reversed:** `test/searchHeldPasses.test.mjs` ("a Tex turn's
searches start no index pass until the model has answered", "a held pass
starts on release, once per workspace").

## The index records the version its listing reports

A pass that reads a note records the version the *listing* gave it, never the
read's own etag. The listing is the tree's rows, and a row's etag need not be the stored
object's. Recording the read's etag made every such note look stale to the
next listing, so every pass read it again, three calls a note in a by-id
workspace, and the search database re-copied it: on production, 2026-10-16, a
search's pass spent its whole budget on the same notes, all day. The cost of
the rule is one extra read of a note that changed between a listing and its
read, after which the two agree. `test/searchKeyed/census.test.mjs` ("settles")
fails if it is reversed.

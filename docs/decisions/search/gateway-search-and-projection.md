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

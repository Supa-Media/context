# What the gateway learns about search

<a id="the-gateway-copies-the-notes-and-a-search-is-what-starts-it"></a>
<a id="and-the-control-plane-runs-the-same-pass-for-a-person-who-is-not-there"></a>
<a id="and-a-search-reads-it-which-for-a-year-it-did-not"></a>
<a id="the-descriptor-is-a-sibling-of-the-binding-and-the-gateway-reads-it-there"></a>
<a id="and-the-console-asks-the-same-projection-through-the-same-answer"></a>
<a id="one-round-trip-and-why-it-cannot-be-zero"></a>

## Opening a storage binding (2027-01-01)

The control plane includes `meaningOn: true` alongside the binding only when the switch is on.
The reply contains no search database ID, index name or search credential, even when
a legacy row still exists. The gateway gets word and meaning matches from
the workspace's [word](./object-word-index.md) and [meaning](./object-meaning-index.md) indexes.

`bindingSiblingsFor` reads the switch, key rotation, note cap and encryption mode in one
query. Each read reports its own failure. A failed note-cap lookup therefore leaves the
binding available, while a failed encryption-mode lookup prevents it from opening.

`apps/convex/__tests__/controlPlane/bindingSiblings.test.ts` compares the combined values
with individual queries and checks the actual gateway response for leaked search details.

# Shopify: one-click approval, or the store's own app

Part of [data and metrics](../data-and-metrics.md), beside "Apps connect with
read-only keys".

*Built 2026-11-29, for MARI LOLA's areas (sales, customers, website traffic).*

- **Connected with an app the store owner makes in the store's own Dev
  Dashboard**, not a Context app in the Shopify App Store: no listing, no
  review, nothing Context publishes. Since 2026-01-01 Shopify no longer lets a
  store admin make a token directly, so the owner pastes three things: the
  store's `<store>.myshopify.com` address, the app's client ID and its client
  secret. Each run trades the two for a 24-hour Admin API token (Shopify's
  client credentials grant, which only works for an app and a store in the
  same Shopify organization) and keeps nothing but the sealed secret. A
  `shpat_` token made in the admin before 2026 is taken in place of the ID and
  secret. The connect body carries the ID as `client`, beside `account`.
- **Read-only, checked twice.** A token whose scopes include any `write_` is
  refused at connect and stops the source on a run; `read_orders` is
  required. The store's address is bound at connect and must be a
  `*.myshopify.com` host, so no edit of `about.md` and no pasted address
  sends a call anywhere else.
- **Two sheets.** `orders.csv`, one row per order by its numeric id: money
  in the store's currency (`total`, `discounts`, `refunded`, `net`, and `usd`
  repeating `net` for US dollars), `paid` (not a test, not cancelled, paid or
  partly refunded; a fully refunded order is not), `order_index` and
  `returning` from Shopify's `customerOrderIndex`, `first_source` (where the
  customer first came from), and `customer`, the first 16 hex of SHA-256 over
  the store and the customer's id. That hash lets `count(distinct
  shopify/orders.customer where paid = yes)` count paying people without a
  name, email or id in a sheet everyone in the folder reads; it is a
  pseudonym, not a secret, since the store's own staff can map ids already.
  `traffic.csv`, one row per day of ShopifyQL's `sessions` schema: sessions,
  visitors, added to cart, reached checkout, completed. Counts only, so a
  conversion rate is `sum(completed) / sum(sessions)` over any period rather
  than an average of daily rates.
- **Incremental by change, not by date.** A run reads orders updated since
  the newest `updated` it keeps, less an hour, oldest change first, 40 pages
  of 50 a run, so a refund on an old order updates its row in place and a
  long history carries on next hour. A new sheet reads the 400 kept days
  (orders older than 60 days need `read_all_orders`). Traffic reads the last
  week, or the last year for a new sheet.
- **Traffic is best-effort.** ShopifyQL needs `read_reports` (and Shopify's
  level 2 customer data access); a store without it gets its orders and an
  empty traffic sheet, and the run's line says why.
- **First run behind Connect** like GitHub's (`firstRunBehind`), since a
  year of orders can take longer than the app waits.

## One-click: Context's own Shopify app (2026-11-29)

Dev2 asked for a way that works for every store with no client ID or secret
to copy. That is a public Shopify app of Context's, approved by the owner on
Shopify's own page. The paste way above stays, as the link under the button
and as the form a deployment without its own app shows by itself.

- **The deployment's app, not the code's.** `SHOPIFY_DATA_CLIENT_ID` and
  `SHOPIFY_DATA_CLIENT_SECRET` are worker secrets set in GitHub; a
  deployment without them answers 501 to `shopify_start`, and the app then
  asks for the store's own app. A self-hoster makes their own Shopify app.
- **The approval.** `shopify_start {about, store}` (owner only, source must
  say `shopify`) returns `https://<store>/admin/oauth/authorize` with the
  read scopes of the app's own `shopify.app.toml` (a test holds
  them equal: Shopify refuses an approval asking for a scope the app was not
  granted, so `read_all_orders` joins both only once Shopify grants it) and a state signed for the workspace, the owner, the
  source note and the store, good for 30 minutes. The console tab goes to that
  page itself, a full-page redirect (Shopify forbids a popup for the OAuth an
  app needs; the popup and its `BroadcastChannel` were removed on
  2026-11-29), remembering in session storage only which workspace and source
  it was for. Shopify sends it back to `https://<app>/data/shopify/callback`,
  a page outside the app's gate, which finishes it as the signed-in owner and
  opens the new source. `shopify_finish {query}` checks Shopify's HMAC over
  the query, the timestamp, the state, that the owner and workspace are the
  state's own, and that Shopify answered for the store the state names; only
  then is the one-time code traded. The first sync still runs behind the
  connect.
- **Tokens that expire.** Shopify requires expiring offline tokens for new
  public apps: a one-hour access token and a refresh token that rotates on
  every use. A run refreshes when under five minutes remain and reseals the
  new pair into the connection (`rekey`) before it reads anything, so a
  rotated refresh token is never lost to a failed read. Write scopes are still
  refused, checked from `currentAppInstallation`.
- **Privacy webhooks.** Shopify requires `customers/data_request`,
  `customers/redact` and `shop/redact` for a public app. They arrive at
  `https://<gateway>/shopify/webhooks`, are checked against the app secret's
  HMAC (401 otherwise), acted on, and only then answered 200; work that could
  not finish answers 500 so Shopify sends it again (2026-11-29).
  - Shopify names a store, never a workspace, so each store has an **index**:
    a data sync object of its own, `shopify-shop:<store>.myshopify.com`,
    keeping only the ids of the workspaces that approved the app on that
    store. It is written when the approval comes back, before the connection
    is kept, and a workspace's object and an index refuse each other's calls.
    A connection made through the app before the index existed is found only
    after it is connected again.
  - `customers/data_request`: Context keeps no customer's name, email or id,
    only the one-way code in the owner's own sheet, so it is acknowledged.
  - `customers/redact`: the rows of that customer (by the code made from the
    store and their id, or by an order id Shopify lists) lose `customer`,
    `order_index`, `returning` and `first_source` in every Shopify source of
    that store. The sale's own figures stay: they are the store owner's.
  - `app/uninstalled`: the sealed token for that store, if it was made through
    the app (a store's own pasted app is left alone), is forgotten and its
    sources stop. The sheets stay.
  - `shop/redact` (48 hours after uninstall): the same, every row of that
    store's sheets stripped as above, then the store's index is dropped.
  - Never a note deleted: the sheets are the workspace's own content
    (non-negotiable 1), so only what ties a row to a person is blanked.
    Nothing from a payload is logged, only the topic and counts.
- **Installed from Shopify (2026-11-29).** The App Store's Install, or a
  store admin's, has no Context state, so the app's URL (`application_url`
  in `shopify.app.toml`) is `https://context.lc/data/shopify/install`, a
  page outside the app's gate (`shopifyInstall.js`):
  - Shopify opens it with `shop`, `timestamp`, `host` and `hmac`. The page
    keeps a random nonce in its tab and sends both to the gateway's public
    `POST /shopify/install`, which checks the HMAC, the timestamp window and
    the shop exactly as for a return, and answers the store's approve page
    with an **install state** under a label of its own: the store and the
    nonce's hash, for ten minutes. The page goes there full page.
  - Shopify returns to the same callback. The page sends the query (and its
    nonce) to the public `POST /shopify/return`. An install state must be
    fresh, for the store Shopify answered for and for this tab's nonce, or it
    is refused; then the store's index object trades the code at once (read
    scopes only, a write scope refused) and keeps the token sealed for twenty
    minutes. The page is handed a signed **pending install** naming only the
    store: no code and no token stay in the browser or the address. Any other
    state answers `{context: true}` and trades nothing: it is a Connect begun
    in Context, checked by `shopify_finish` as before, so a missing, stale,
    someone else's or wrong-store Context state is still refused and never
    becomes an install.
  - Signed out, the callback offers sign-in or sign-up and comes back to
    itself. Signed in, it lists the shared workspaces the person owns; the
    one picked opens on its Data page (made the first time, as **Data
    source…** makes it), whose Shopify form arrives filled in. Connecting
    makes the source's folder and sheets as Connect a source does, then
    `shopify_claim {about, pending}` (owners only) takes the sealed token from
    the store's index, once, records the workspace in the index and keeps the
    connection. A reserved reviewer reaches only their own workspace, so
    connects only there.
- **Review is Dev2's.** Until Shopify reviews the app, it installs only on
  development stores. Submitting it for review, and the protected customer
  data request, are Dev2's to press, never an agent's.

Tests: `apps/mcp/test/dataSyncShopify.test.mjs` and
`apps/mcp/test/dataSyncShopifyApproval.test.mjs` (the gateway), and
`apps/mobile/__tests__/dataSyncShopifyOneClick.test.ts` (the form, the
full-page redirect, the install page and the callback), each with its sabotage
record.


/**
 * One hourly read of a Meta connection (`meta.js`): the Facebook Pages the sign-in reaches, the Instagram
 * professional account linked to each, and the ad accounts it can read, into three sheets
 * (`docs/decisions/data-and-metrics/meta.md`):
 *
 * - `accounts.csv`: one row per day per Page or Instagram account. Facebook: views (`page_media_view`), viewers as
 *   reach (`page_total_media_view_unique`), engagements, followers and new follows. Instagram: reach, views,
 *   accounts engaged, interactions, new followers by day, and the follower total on today's row.
 * - `posts.csv`: each account's latest posts, their counts read again every run, since a post's numbers keep moving.
 *   Its public link, never its caption.
 * - `ads.csv`: one row per day per campaign: spend in the account's currency (`usd` repeating it for US dollars),
 *   impressions, reach and clicks. Read again for the last 28 days each run, since Meta attributes late.
 *
 * Best-effort by part: a metric Meta retired is left empty (each is asked again alone when a batch is refused), an
 * account Context can't read is skipped and counted in the run's line, and a sign-in without ads_read gets pages
 * and an empty ads sheet. Only a sign-in Meta no longer takes, or one that gained a write permission, stops it.
 */

import { appSecretProof, EXPIRY_WARN_MS, grantedOf, graph, metaAppOf, permissionProblem } from "./meta.js";

const DAY_MS = 86_400_000;
/** At most this many Pages, Instagram accounts and ad accounts a run reads, so a run stays inside its call budget. */
export const META_MAX_ACCOUNTS = 5;
/** Posts per account read each run. */
export const META_POSTS = 12;
/** A new sheet reads this far back; later runs re-read the last few days. */
const FIRST_DAYS = 90;
const AGAIN_DAYS = 3;
const ADS_AGAIN_DAYS = 28;
/** Instagram's daily totals are asked one day at a time; a new sheet asks this many days. */
const IG_FIRST_DAYS = 28;

const text = (name) => ({ name, type: "text" });
const number = (name) => ({ name, type: "number" });
const date = (name) => ({ name, type: "date" });

export const META_SETS = Object.freeze([
  Object.freeze({
    dataset: "accounts",
    key: "id",
    date: "date",
    columns: Object.freeze([text("id"), date("date"), text("platform"), text("account_id"), text("account"), number("reach"), number("views"), number("engaged"), number("interactions"), number("followers"), number("new_followers")]),
  }),
  Object.freeze({
    dataset: "posts",
    key: "id",
    date: "date",
    columns: Object.freeze([text("id"), date("date"), text("platform"), text("account"), text("type"), text("link"), number("reach"), number("views"), number("likes"), number("comments"), number("shares"), number("saves"), number("interactions")]),
  }),
  Object.freeze({
    dataset: "ads",
    key: "id",
    date: "date",
    columns: Object.freeze([text("id"), date("date"), text("account_id"), text("account"), text("campaign_id"), text("campaign"), text("currency"), number("spend"), number("usd"), number("impressions"), number("reach"), number("clicks")]),
  }),
]);

export const META_SOURCE = Object.freeze({ app: "meta", name: "Meta", dataset: "accounts", key: "id", date: "date", columns: META_SETS[0].columns, sets: META_SETS });

const ID = /^[0-9]{1,25}$/;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const nameOf = (value) => String(value ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 80);
const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : "";
};
const linkOf = (value) => {
  const link = String(value ?? "");
  return /^https:\/\/(www\.)?(facebook|instagram)\.com\/[^\s"]{1,300}$/.test(link) ? link : "";
};
/** Meta's day stamp (`2026-11-24T08:00:00+0000`, the end of the Page's day, midnight Pacific) as the day it counts. */
const endDay = (stamp) => {
  const at = Date.parse(String(stamp ?? "").replace(/\+0000$/, "Z"));
  return Number.isFinite(at) ? dayOf(at - DAY_MS) : null;
};

/** The newest date a sheet keeps for one platform, in ms; NaN for none. */
function newestOf(rows, keep = () => true) {
  let newest = Number.NaN;
  for (const row of rows ?? []) {
    if (!keep(row)) continue;
    const at = Date.parse(String(row?.date ?? ""));
    if (Number.isFinite(at) && !(at <= newest)) newest = at;
  }
  return newest;
}

/** A Graph reader for one run: the token, its proof when Context's own app made it, and a call count. */
async function readerOf(token, secret, fetcher) {
  const proof = secret === null ? null : await appSecretProof(token, secret);
  return (path, params) => graph({ token, path, params, fetcher, proof });
}

/**
 * Insights for some metrics, asked together and then one by one when Meta refuses the batch (a retired metric
 * fails the whole call): `{ok: true, data}` with every series Meta gave, or the refusal that stops the run.
 */
async function insights(read, path, metrics, params) {
  const together = await read(path, { ...params, metric: metrics.join(",") });
  if (together.ok) return { ok: true, data: Array.isArray(together.body?.data) ? together.body.data : [] };
  if (together.refused) return together;
  const data = [];
  for (const metric of metrics) {
    const alone = await read(path, { ...params, metric });
    if (alone.refused) return alone;
    if (alone.ok && Array.isArray(alone.body?.data)) data.push(...alone.body.data);
  }
  return { ok: true, data };
}

/** Each day's values of each metric, `{day: {metric: value}}`, from a day-period series. */
function byDay(data) {
  const days = {};
  for (const series of data) {
    const name = String(series?.name ?? "");
    for (const point of Array.isArray(series?.values) ? series.values : []) {
      const day = endDay(point?.end_time);
      if (day === null || typeof point?.value === "object") continue;
      (days[day] ??= {})[name] = point.value;
    }
  }
  return days;
}

const PAGE_METRICS = ["page_media_view", "page_total_media_view_unique", "page_post_engagements", "page_follows", "page_daily_follows_unique"];

/** A Page's daily rows from `sinceMs` to now (Meta's window is 93 days at most). */
export async function pageDays({ read, page, sinceMs, now }) {
  const got = await insights(read, `${page.id}/insights`, PAGE_METRICS, { period: "day", since: String(Math.floor(sinceMs / 1000)), until: String(Math.floor(now / 1000)) });
  if (!got.ok) return got;
  const rows = Object.entries(byDay(got.data)).map(([day, m]) => ({
    id: `facebook:${page.id}:${day}`,
    date: day,
    platform: "facebook",
    account_id: page.id,
    account: page.name,
    reach: num(m.page_total_media_view_unique),
    views: num(m.page_media_view),
    engaged: "",
    interactions: num(m.page_post_engagements),
    followers: num(m.page_follows),
    new_followers: num(m.page_daily_follows_unique),
  }));
  return { ok: true, rows };
}

const IG_TOTALS = ["views", "accounts_engaged", "total_interactions"];

/** An Instagram account's daily rows: reach and new followers as series, the rest one day at a time. */
export async function instagramDays({ read, ig, days, now, followers }) {
  const sinceMs = now - days * DAY_MS;
  const params = { period: "day", since: String(Math.floor(sinceMs / 1000)), until: String(Math.floor(now / 1000)) };
  const series = await insights(read, `${ig.id}/insights`, ["reach", "follower_count"], params);
  if (!series.ok) return series;
  const rows = {};
  const row = (day) =>
    (rows[day] ??= { id: `instagram:${ig.id}:${day}`, date: day, platform: "instagram", account_id: ig.id, account: ig.name, reach: "", views: "", engaged: "", interactions: "", followers: "", new_followers: "" });
  for (const [day, m] of Object.entries(byDay(series.data))) {
    row(day).reach = num(m.reach);
    row(day).new_followers = num(m.follower_count);
  }
  for (let back = days; back >= 1; back -= 1) {
    const start = Date.parse(`${dayOf(now - back * DAY_MS)}T00:00:00Z`);
    const got = await insights(read, `${ig.id}/insights`, IG_TOTALS, { period: "day", metric_type: "total_value", since: String(start / 1000), until: String(start / 1000 + 86_400) });
    if (!got.ok) return got;
    const day = dayOf(start);
    for (const one of got.data) {
      const value = one?.total_value?.value;
      if (one?.name === "views") row(day).views = num(value);
      if (one?.name === "accounts_engaged") row(day).engaged = num(value);
      if (one?.name === "total_interactions") row(day).interactions = num(value);
    }
  }
  // The follower total is only ever "now": it lands on today's row.
  if (followers !== "") row(dayOf(now)).followers = followers;
  return { ok: true, rows: Object.values(rows) };
}

/** An Instagram account's latest posts with their counts. */
export async function instagramPosts({ read, ig }) {
  const listed = await read(`${ig.id}/media`, { fields: "id,timestamp,media_type,media_product_type,permalink,like_count,comments_count", limit: String(META_POSTS) });
  if (!listed.ok) return listed;
  const rows = [];
  for (const media of (Array.isArray(listed.body?.data) ? listed.body.data : []).slice(0, META_POSTS)) {
    if (!ID.test(String(media?.id ?? ""))) continue;
    const at = Date.parse(String(media.timestamp ?? "").replace(/\+0000$/, "Z"));
    if (!Number.isFinite(at)) continue;
    const got = await insights(read, `${media.id}/insights`, ["reach", "views", "shares", "saved", "total_interactions"], {});
    if (!got.ok) return got;
    const m = Object.fromEntries(got.data.map((one) => [one?.name, Array.isArray(one?.values) ? one.values[0]?.value : one?.total_value?.value]));
    rows.push({
      id: `instagram:${media.id}`,
      date: new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z"),
      platform: "instagram",
      account: ig.name,
      type: nameOf(String(media.media_product_type ?? media.media_type ?? "").toLowerCase()),
      link: linkOf(media.permalink),
      reach: num(m.reach),
      views: num(m.views),
      likes: num(media.like_count),
      comments: num(media.comments_count),
      shares: num(m.shares),
      saves: num(m.saved),
      interactions: num(m.total_interactions),
    });
  }
  return { ok: true, rows };
}

/** A Page's latest posts with their reactions, comments and shares. */
export async function pagePosts({ read, page }) {
  const listed = await read(`${page.id}/posts`, { fields: "id,created_time,permalink_url,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)", limit: String(META_POSTS) });
  if (!listed.ok) return listed;
  const rows = [];
  for (const post of (Array.isArray(listed.body?.data) ? listed.body.data : []).slice(0, META_POSTS)) {
    if (!/^[0-9]{1,25}_[0-9]{1,25}$/.test(String(post?.id ?? ""))) continue;
    const at = Date.parse(String(post.created_time ?? "").replace(/\+0000$/, "Z"));
    if (!Number.isFinite(at)) continue;
    const likes = post.reactions?.summary?.total_count;
    const comments = post.comments?.summary?.total_count;
    const shares = post.shares?.count;
    const sum = [likes, comments, shares].map(Number).filter(Number.isFinite);
    rows.push({
      id: `facebook:${post.id}`,
      date: new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z"),
      platform: "facebook",
      account: page.name,
      type: "post",
      link: linkOf(post.permalink_url),
      reach: "",
      views: "",
      likes: num(likes),
      comments: num(comments),
      shares: num(shares ?? 0),
      saves: "",
      interactions: sum.length > 0 ? String(sum.reduce((a, b) => a + b, 0)) : "",
    });
  }
  return { ok: true, rows };
}

/** An ad account's campaigns by day from `sinceMs`, every page Meta gives up to a bound. */
export async function adDays({ read, account, sinceMs, now }) {
  const rows = [];
  let after = null;
  for (let page = 0; page < 10; page += 1) {
    const params = {
      level: "campaign",
      time_increment: "1",
      fields: "campaign_id,campaign_name,spend,impressions,reach,clicks",
      time_range: JSON.stringify({ since: dayOf(sinceMs), until: dayOf(now) }),
      limit: "500",
      ...(after === null ? {} : { after }),
    };
    const got = await read(`act_${account.id}/insights`, params);
    if (!got.ok) return got;
    for (const one of Array.isArray(got.body?.data) ? got.body.data : []) {
      const day = String(one?.date_start ?? "");
      const campaign = String(one?.campaign_id ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !ID.test(campaign)) continue;
      const spend = num(one.spend);
      rows.push({
        id: `${account.id}:${campaign}:${day}`,
        date: day,
        account_id: account.id,
        account: account.name,
        campaign_id: campaign,
        campaign: nameOf(one.campaign_name),
        currency: account.currency,
        spend,
        usd: account.currency === "usd" ? spend : "",
        impressions: num(one.impressions),
        reach: num(one.reach),
        clicks: num(one.clicks),
      });
    }
    const next = got.body?.paging?.cursors?.after;
    if (typeof got.body?.paging?.next !== "string" || typeof next !== "string" || next.length > 400) break;
    after = next;
  }
  return { ok: true, rows };
}

/** The Pages (each with its own token and linked Instagram account) and ad accounts a sign-in reaches. */
async function reachOf(read) {
  const pages = await read("me/accounts", { fields: "id,name,access_token,instagram_business_account{id,username,followers_count}", limit: "100" });
  if (!pages.ok) return pages;
  const found = [];
  for (const page of Array.isArray(pages.body?.data) ? pages.body.data : []) {
    if (!ID.test(String(page?.id ?? ""))) continue;
    const ig = page.instagram_business_account;
    found.push({
      id: page.id,
      name: nameOf(page.name),
      token: typeof page.access_token === "string" && page.access_token.length <= 500 ? page.access_token : null,
      ig: ID.test(String(ig?.id ?? "")) ? { id: ig.id, name: nameOf(ig.username ? `@${ig.username}` : ig.id), followers: num(ig.followers_count) } : null,
    });
  }
  return { ok: true, pages: found.slice(0, META_MAX_ACCOUNTS), skipped: Math.max(0, found.length - META_MAX_ACCOUNTS) };
}

async function adAccountsOf(read) {
  const got = await read("me/adaccounts", { fields: "account_id,name,currency", limit: "50" });
  if (!got.ok) return got;
  const accounts = [];
  for (const one of Array.isArray(got.body?.data) ? got.body.data : []) {
    if (!ID.test(String(one?.account_id ?? ""))) continue;
    accounts.push({ id: one.account_id, name: nameOf(one.name), currency: String(one.currency ?? "").toLowerCase().slice(0, 3) });
  }
  return { ok: true, accounts: accounts.slice(0, META_MAX_ACCOUNTS), skipped: Math.max(0, accounts.length - META_MAX_ACCOUNTS) };
}

/**
 * One run: `{ok: true, sets: {accounts, posts, ads}, said?}` or `{ok: false, said, refused}`. `kept` is the sealed
 * connection opened: `{token, via, expires}`.
 */
export async function readMeta({ kept, sheets = {}, now, keepDays, fetcher, env }) {
  if (typeof kept?.token !== "string") return { ok: false, refused: true, said: "Meta's sign-in can't be read any more" };
  if (Number.isFinite(kept.expires) && kept.expires <= now) return { ok: false, refused: true, said: "Meta's sign-in ran out (Meta keeps one for 60 days)" };
  const app = kept.via === "meta" ? metaAppOf(env) : null;
  if (kept.via === "meta" && app === null) return { ok: false, refused: false, said: "This deployment's Meta app isn't set up" };
  const secret = app?.secret ?? null;
  const read = await readerOf(kept.token, secret, fetcher);
  const granted = await grantedOf({ token: kept.token, fetcher, proof: secret === null ? null : await appSecretProof(kept.token, secret) });
  if (!granted.ok) return granted.refused ? { ok: false, refused: true, said: "Meta no longer takes this sign-in" } : granted;
  const problem = permissionProblem(granted.granted);
  if (problem !== null) return { ok: false, refused: true, said: problem };

  const notes = [];
  const floor = now - Math.min(keepDays, FIRST_DAYS) * DAY_MS;
  const accounts = [];
  const posts = [];
  const reach = await reachOf(read);
  if (!reach.ok) return reach;
  if (reach.skipped > 0) notes.push(`${reach.skipped} more Pages not read (at most ${META_MAX_ACCOUNTS})`);
  let unread = 0;
  // A Page or account Meta won't answer for (its own token cut, insights withheld) is skipped and counted; only the
  // sign-in itself being refused, above, stops the source.
  for (const page of reach.pages) {
    const pageRead = page.token === null ? read : await readerOf(page.token, secret, fetcher);
    const fbNewest = newestOf(sheets.accounts, (row) => row?.platform === "facebook" && row?.account_id === page.id);
    const fbSince = Number.isFinite(fbNewest) ? Math.max(fbNewest - AGAIN_DAYS * DAY_MS, floor) : floor;
    const days = await pageDays({ read: pageRead, page, sinceMs: fbSince, now });
    if (days.ok) accounts.push(...days.rows);
    else unread += 1;
    const fbPosts = await pagePosts({ read: pageRead, page });
    if (fbPosts.ok) posts.push(...fbPosts.rows);
    if (page.ig === null) continue;
    const igNewest = newestOf(sheets.accounts, (row) => row?.platform === "instagram" && row?.account_id === page.ig.id);
    const igDays = Number.isFinite(igNewest) ? AGAIN_DAYS : IG_FIRST_DAYS;
    const ig = await instagramDays({ read: pageRead, ig: page.ig, days: igDays, now, followers: page.ig.followers });
    if (ig.ok) accounts.push(...ig.rows);
    else unread += 1;
    const igPosts = await instagramPosts({ read: pageRead, ig: page.ig });
    if (igPosts.ok) posts.push(...igPosts.rows);
  }
  if (unread > 0) notes.push(`${unread} account${unread === 1 ? "" : "s"} Meta didn't let Context read`);

  const ads = [];
  if (!granted.granted.includes("ads_read")) notes.push("ads need the ads_read permission");
  else {
    const listed = await adAccountsOf(read);
    if (listed.refused) return listed;
    if (listed.ok) {
      if (listed.skipped > 0) notes.push(`${listed.skipped} more ad accounts not read`);
      const adsNewest = newestOf(sheets.ads);
      const adsSince = Number.isFinite(adsNewest) ? Math.max(now - ADS_AGAIN_DAYS * DAY_MS, floor) : floor;
      for (const account of listed.accounts) {
        const got = await adDays({ read, account, sinceMs: adsSince, now });
        if (got.ok) ads.push(...got.rows);
        else notes.push(`ad account ${account.name || account.id} didn't answer`);
      }
    } else notes.push("Meta didn't list the ad accounts");
  }
  if (Number.isFinite(kept.expires) && kept.expires - now < EXPIRY_WARN_MS) {
    notes.push(`Meta's sign-in runs out in ${Math.max(1, Math.ceil((kept.expires - now) / DAY_MS))} days; an owner can connect again to keep it going`);
  }
  if (reach.pages.length === 0) notes.push("this sign-in reaches no Facebook Page; pick the Pages when connecting");
  const sets = { accounts: { rows: accounts, more: false }, posts: { rows: posts, more: false }, ads: { rows: ads, more: false } };
  return notes.length > 0 ? { ok: true, sets, said: `Synced; ${notes.join("; ")}` } : { ok: true, sets };
}

/**
 * A page drawn with the app's own components (Dev2, 2026-12-06: "why are there
 * ai generated components when we have context components", then, on a
 * re-tint of the old blocks, "these mocks quite literally look the same").
 *
 * The page runtime's default renderer (`packages/shared/src/texShared/pages/`)
 * writes its own HTML blocks. This one draws the same parsed page with the
 * components every Context screen is built from: `Card`, `Row`, `Grow`,
 * `Text`, `Button`, `Pill`, `Dot`, `Icon`, through React Native for Web,
 * inside the same sealed frame. Behind `pages.context-style`.
 *
 * Words are still the note's: every run goes through the shared `runsHtml`,
 * which escapes it and marks its range (`data-f`/`data-t`), so typing over it,
 * comments and the source map work as before. The frame's own listeners
 * (`entry.js`) still read `data-vote`, `data-choose`, `data-block`,
 * `data-task` and `data-href`, which these components carry as `dataSet`.
 *
 * A node kind with no app component yet is drawn by the shared HTML renderer
 * in place (`renderNodeHtml`); each one is a component still to build, listed
 * in `MISSING`.
 */
import { Fragment, type ComponentType, type ReactNode } from "react";
import { StyleSheet, View, type ViewProps, type ViewStyle } from "react-native";
import { Card, Grow, Row } from "../../features/design/components/Card";
import { Text } from "../../features/design/components/Text";
import { Button } from "../../features/design/components/Button";
import { Pill } from "../../features/design/components/Pill";
import { Dot } from "../../features/design/components/Dot";
import { Icon } from "../../features/design/components/Icon";
import { ThemeProvider, useColors, type Colors } from "../../features/design/theme";
import { radii, space, typeFor } from "../../features/design/tokens";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const shared = require("@context/shared/src/texShared/pages/html.cjs");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const blocks = require("@context/shared/src/texShared/pages/blocks.cjs");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const rich = require("@context/shared/src/texShared/pages/drawRich.cjs");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const render = require("@context/shared/src/texShared/pages/render.cjs");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const cover = require("@context/shared/src/texShared/pages/cover.cjs");

/** A View carrying `data-*` hooks for the frame's listeners (React Native for Web draws `dataSet` as attributes). */
const Hook = View as unknown as ComponentType<ViewProps & { dataSet: Record<string, string>; "aria-checked"?: boolean }>;

type Run = { text: string; from: number; to: number };
type Part = { text: string; runs: Run[] };
type Field = { key: string; value: Part };
type Item = { label: Part | null; parts: Part[]; fields: Field[]; task?: { checked: boolean; at: number }; runs?: Run[] };
type Node = { type: string; kind?: string; level?: number; title?: string; runs?: Run[]; items?: Item[]; from: number; settings?: Record<string, unknown>; words?: Run[]; problems?: unknown[]; ordered?: boolean };
type Page = { title: string; fields: Record<string, string>; nodes: Node[] };

/** Block kinds no shared component draws yet: drawn by the HTML renderer, and each a component to build. */
export const MISSING = ["compare", "chart", "progress", "steps", "choose", "board", "people", "places", "itinerary", "tiers", "versus", "drawing", "table", "quote", "code", "box"];

type Ctx = { open: Set<string>; me: string | null; colors: Colors; wide: boolean };

/** The note's own words, escaped and source-mapped by the shared renderer. */
function Words({ runs, ctx, edit = true }: { runs: Run[]; ctx: Ctx; edit?: boolean }) {
  // `runsHtml` escapes every word and adds only its own markup; nothing from the note reaches the DOM unescaped.
  return <span {...(edit ? { "data-edit": "" } : {})} dangerouslySetInnerHTML={{ __html: shared.runsHtml(runs, ctx.open) }} />;
}

/** The item's name, and its first and second parts after the name. */
function itemParts(item: Item): { name: Part | null; first: Part | null; second: Part | null } {
  if (item.label) return { name: item.label, first: item.parts[0] ?? null, second: item.parts[1] ?? null };
  return { name: item.parts[0] ?? null, first: item.parts[1] ?? null, second: item.parts[2] ?? null };
}

function field(item: Item, key: string): Field | null {
  return item.fields.find((f) => f.key === key) ?? null;
}

function hrefOf(item: Item): string | null {
  const f = item.fields.find((x) => ["source", "sources", "link", "url", "site"].includes(x.key));
  const raw = f ? f.value.text.split(/[\s,]+/).find((w) => w !== "") ?? "" : "";
  const href = /^https?:\/\//i.test(raw) ? raw : /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(raw) ? `https://${raw}` : "";
  return href && shared.SAFE_HREF.test(href) ? href : null;
}

function hostOf(href: string): string {
  return (/^https?:\/\/(?:www\.)?([^/?#:]+)/i.exec(href) ?? ["", "source"])[1].toLowerCase();
}

/** A link out, as the app draws one: the ghost Button with its ↗. It carries `data-href`, which the frame asks the app to open. */
function SourceLink({ href }: { href: string }) {
  return (
    <Hook dataSet={{ href }} style={{ alignSelf: "flex-start" }}>
      <a href={href} data-href={href} style={{ textDecoration: "none" }}>
        <Text variant="meta" style={{ color: "inherit" }}>{`${hostOf(href)} ↗`}</Text>
      </a>
    </Hook>
  );
}

function Section({ title, dek, ctx, children }: { title: Node; dek: Node | null; ctx: Ctx; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text variant="paneTitle" style={{ fontSize: ctx.wide ? 23 : 22 }}>
          <Words runs={title.runs ?? []} ctx={ctx} />
        </Text>
        {dek ? (
          <Text variant="paneSub">
            <Words runs={dek.runs ?? []} ctx={ctx} />
          </Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}

function Caption({ text }: { text: string }) {
  return text ? <Text variant="eyebrow" style={{ textTransform: "uppercase", marginBottom: space.x2 }}>{text}</Text> : null;
}

function Vote({ node, ctx }: { node: Node; ctx: Ctx }) {
  const pick = rich.pickOf(node);
  const items = node.items ?? [];
  const mine = (item: Item) => Boolean(ctx.me) && shared.voters(field(item, "votes")).some((n: string) => n.toLowerCase() === String(ctx.me).toLowerCase());
  const anyMine = items.some(mine);
  const counted = new Set(items.flatMap((item) => shared.voters(field(item, "votes"))));
  const action = String(shared.setting(node, "action") || "Go with {pick}").replace(/\{pick\}/gi, pick.name);
  return (
    <Card>
      <Text variant="eyebrow" style={{ textTransform: "uppercase" }}>{pick.decided ? "Decided" : "The pick"}</Text>
      <Text variant="paneTitle" style={{ marginTop: space.x1, marginBottom: space.x3 }}>{node.title}</Text>
      <Hook dataSet={{ block: String(node.from) }} style={{ gap: space.x2 }}>
        {items.map((item) => {
          const { name, first } = itemParts(item);
          const label = shared.itemName(item);
          const on = anyMine ? mine(item) : label === pick.name;
          const votes = shared.voters(field(item, "votes")).length;
          return (
            <Hook key={item.parts[0]?.text ?? label} dataSet={{ vote: label }} accessibilityRole="radio" aria-checked={on}
              style={[styles.option, { borderColor: on ? ctx.colors.hintBorder : ctx.colors.line, backgroundColor: on ? ctx.colors.hintWash : ctx.colors.surface }]}>
              <Grow>
                <Text variant="rowTitle">{name ? <Words runs={name.runs} ctx={ctx} edit={false} /> : null}</Text>
                {first ? <Text variant="rowSub"><Words runs={first.runs} ctx={ctx} edit={false} /></Text> : null}
              </Grow>
              {votes > 0 ? <Pill tone={on ? "ok" : "neutral"}>{`${votes} ${votes === 1 ? "vote" : "votes"}`}</Pill> : null}
            </Hook>
          );
        })}
        <Row style={{ marginTop: space.x2, justifyContent: "space-between" }}>
          <Hook dataSet={{ choose: pick.name }}>
            <Button label={pick.decided ? `✓ ${action}` : action} kind="primary" size="lg" />
          </Hook>
          {counted.size > 0 ? <Text variant="meta">{`${counted.size} voted`}</Text> : null}
        </Row>
      </Hook>
    </Card>
  );
}

function Stats({ node, ctx }: { node: Node; ctx: Ctx }) {
  return (
    <Card style={{ paddingVertical: space.x3 }}>
      <View style={[styles.stats, { flexDirection: ctx.wide ? "row" : "column" }]}>
        {(node.items ?? []).map((item, i) => {
          const { name, first, second } = itemParts(item);
          return (
            <View key={i} style={[styles.stat, ctx.wide ? { flex: 1 } : { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" }, i > 0 && (ctx.wide ? { borderLeftWidth: 1, borderLeftColor: ctx.colors.line, paddingLeft: space.x4 } : { borderTopWidth: 1, borderTopColor: ctx.colors.line, paddingTop: space.x3 })]}>
              <View>
                <Text variant="statLabel">{name ? <Words runs={name.runs} ctx={ctx} /> : null}</Text>
                {second ? <Text variant="meta"><Words runs={second.runs} ctx={ctx} /></Text> : null}
              </View>
              <Text variant="statValue">{first ? <Words runs={first.runs} ctx={ctx} /> : null}</Text>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

function money(sign: string, value: number) {
  return `${sign}${Number.isInteger(value) ? value.toLocaleString("en-US") : value.toFixed(2)}`;
}

function Prices({ node, ctx }: { node: Node; ctx: Ctx }) {
  const group = blocks.numberIn(shared.setting(node, "for"));
  const per = shared.setting(node, "per");
  const pick = String(shared.setting(node, "pick") ?? "").toLowerCase();
  const items = node.items ?? [];
  return (
    <View>
      <Caption text={node.title ?? ""} />
      <Card style={{ paddingVertical: space.x1 }}>
        {items.map((item, i) => {
          const { name, first, second } = itemParts(item);
          const value = first && !blocks.UNKNOWN.test(first.text) ? blocks.numberIn(first.text) : null;
          const sign = (first?.text.match(/^[^\d\s]+/) ?? ["$"])[0];
          const href = hrefOf(item);
          const isPick = pick !== "" && shared.itemName(item).toLowerCase() === pick;
          return (
            <Row key={i} divided={i > 0} style={{ paddingVertical: space.x3, alignItems: "flex-start" }}>
              <Grow>
                <Row style={{ gap: space.x2 }}>
                  <Text variant="rowTitle">{name ? <Words runs={name.runs} ctx={ctx} /> : null}</Text>
                  {isPick ? <Pill tone="ok">Pick</Pill> : null}
                </Row>
                {second ? <Text variant="rowSub"><Words runs={second.runs} ctx={ctx} /></Text> : null}
                {href ? <SourceLink href={href} /> : null}
              </Grow>
              <View style={{ alignItems: "flex-end" }}>
                <Text variant="statValue">{value === null ? "Ask" : group !== null ? money(sign, value * group) : first ? first.text : ""}</Text>
                {value !== null ? <Text variant="meta">{`${first?.text}${per ? ` a ${per}` : ""}${group !== null ? ` × ${group}` : ""}`}</Text> : null}
              </View>
            </Row>
          );
        })}
      </Card>
    </View>
  );
}

function Timeline({ node, ctx }: { node: Node; ctx: Ctx }) {
  return (
    <Card style={{ paddingVertical: space.x1 }}>
      {(node.items ?? []).map((item, i) => {
        const { name, first, second } = itemParts(item);
        const state = field(item, "state")?.value.text.toLowerCase() ?? "";
        return (
          <Row key={i} divided={i > 0} style={{ paddingVertical: space.x3, alignItems: "flex-start" }}>
            <View style={{ paddingTop: 6 }}>
              <Dot tone={state === "done" ? "ok" : state === "now" ? "warn" : "neutral"} />
            </View>
            <Grow>
              <Text variant="rowTitle">{first ? <Words runs={first.runs} ctx={ctx} /> : null}</Text>
              {second ? <Text variant="rowSub"><Words runs={second.runs} ctx={ctx} /></Text> : null}
            </Grow>
            <View style={{ alignItems: "flex-end", gap: space.x1 }}>
              <Text variant="meta">{name ? <Words runs={name.runs} ctx={ctx} /> : null}</Text>
              {state === "done" ? <Pill tone="ok">Done</Pill> : state === "now" ? <Pill tone="warn">Now</Pill> : null}
            </View>
          </Row>
        );
      })}
    </Card>
  );
}

function Tasks({ node, ctx }: { node: Node; ctx: Ctx }) {
  return (
    <Card style={{ paddingVertical: space.x1 }}>
      {(node.items ?? []).map((item, i) => (
        <Row key={i} divided={i > 0} style={{ paddingVertical: space.x3 }}>
          {/* A note's own task box, as the note editor draws it: a native checkbox in the accent. No shared Checkbox yet (step 4). */}
          <input type="checkbox" data-task={item.task?.at} defaultChecked={item.task?.checked} style={{ width: 16, height: 16, margin: 0, accentColor: ctx.colors.accent }} />
          <Grow>
            <Text variant="body" style={item.task?.checked ? { color: ctx.colors.muted, textDecorationLine: "line-through" } : undefined}>
              <Words runs={item.runs ?? []} ctx={ctx} />
            </Text>
          </Grow>
        </Row>
      ))}
    </Card>
  );
}

function Contacts({ node, ctx }: { node: Node; ctx: Ctx }) {
  return (
    <View>
      <Caption text={node.title ?? ""} />
      <Card style={{ paddingVertical: space.x1 }}>
        {(node.items ?? []).map((item, i) => {
          const { name, first, second } = itemParts(item);
          const phone = field(item, "phone")?.value.text.replace(/[^\d+]/g, "");
          const site = field(item, "site")?.value.text;
          const email = field(item, "email")?.value.text;
          const links: { icon: "phone" | "globe" | "mail"; href: string; label: string }[] = [];
          if (phone) links.push({ icon: "phone", href: `tel:${phone}`, label: "Call" });
          if (email && /^[^\s@]+@[^\s@]+$/.test(email)) links.push({ icon: "mail", href: `mailto:${email}`, label: "Email" });
          if (site && shared.SAFE_HREF.test(site)) links.push({ icon: "globe", href: site, label: "Website" });
          return (
            <Row key={i} divided={i > 0} style={{ paddingVertical: space.x3 }}>
              <Grow>
                <Text variant="rowTitle">{name ? <Words runs={name.runs} ctx={ctx} /> : null}</Text>
                {first ? <Text variant="rowSub"><Words runs={first.runs} ctx={ctx} /></Text> : null}
                {second ? <Text variant="rowSub"><Words runs={second.runs} ctx={ctx} /></Text> : null}
              </Grow>
              <Row style={{ gap: space.x1 }}>
                {links.map((link) => (
                  <Hook key={link.href} dataSet={{ href: link.href }}>
                    <a href={link.href} data-href={link.href}>
                      <Button kind="icon" size="md" label={link.label} icon={({ size, color }) => <Icon name={link.icon} size={size} color={color} />} />
                    </a>
                  </Hook>
                ))}
              </Row>
            </Row>
          );
        })}
      </Card>
    </View>
  );
}

/** A node no app component draws yet: the shared HTML renderer's markup, in its place. */
function Fallback({ node, ctx }: { node: Node; ctx: Ctx }) {
  const { html } = render.renderNodeHtml(node, { open: ctx.open, me: ctx.me });
  return <div className="pg-fallback" dangerouslySetInnerHTML={{ __html: html }} />;
}

function NodeView({ node, ctx }: { node: Node; ctx: Ctx }) {
  if (node.type === "paragraph") return <Text variant="body"><Words runs={node.runs ?? []} ctx={ctx} /></Text>;
  if (node.type === "list" && (node.items ?? []).every((item) => item.task)) return <Tasks node={node} ctx={ctx} />;
  if (node.type === "block" && (node.problems ?? []).length === 0) {
    if (node.kind === "vote") return <Vote node={node} ctx={ctx} />;
    if (node.kind === "stats") return <Stats node={node} ctx={ctx} />;
    if (node.kind === "prices") return <Prices node={node} ctx={ctx} />;
    if (node.kind === "timeline") return <Timeline node={node} ctx={ctx} />;
    if (node.kind === "contacts") return <Contacts node={node} ctx={ctx} />;
  }
  return <Fallback node={node} ctx={ctx} />;
}

function PageBody({ page, ctx }: { page: Page; ctx: Ctx }) {
  const nodes = page.nodes.filter((node) => node.type !== "css" && node.type !== "layout");
  const firstSection = nodes.findIndex((node) => node.type === "heading" && node.level === 2);
  const head = firstSection === -1 ? nodes : nodes.slice(0, firstSection);
  const body = firstSection === -1 ? [] : nodes.slice(firstSection);
  const h1 = head.find((node) => node.type === "heading" && node.level === 1);
  const dek = head.find((node) => node.type === "paragraph") ?? null;
  const lead = head.filter((node) => node !== h1 && node !== dek);
  const kicker = cover.kickerOf(page.fields, cover.pageKind(page.fields));
  const status = page.fields.status;
  const fine = /\b(on track|done|booked|decided|sorted|ready|confirmed|paid)\b/i.test(status ?? "");

  const sections: { heading: Node; nodes: Node[] }[] = [];
  for (const node of body) {
    if (node.type === "heading" && node.level === 2) sections.push({ heading: node, nodes: [] });
    else sections[sections.length - 1]?.nodes.push(node);
  }
  const t = typeFor(ctx.wide ? "wide" : "compact");
  return (
    <View style={[styles.page, { paddingHorizontal: ctx.wide ? space.x8 : space.x5 }]}>
      <View style={styles.cover}>
        {kicker ? <Text variant="eyebrow" style={{ textTransform: "uppercase" }}>{kicker}</Text> : null}
        <Text variant="paneTitle" style={{ fontSize: t.page, lineHeight: Math.round(t.page * 1.15) }}>
          {h1 ? <Words runs={h1.runs ?? []} ctx={ctx} /> : page.title}
        </Text>
        {dek ? <Text variant="body" style={{ color: ctx.colors.text2 }}><Words runs={dek.runs ?? []} ctx={ctx} /></Text> : null}
        {status ? <View style={{ alignSelf: "flex-start" }}><Pill tone={fine ? "ok" : "warn"}>{status}</Pill></View> : null}
      </View>
      <View style={styles.stack}>{lead.map((node) => <NodeView key={node.from} node={node} ctx={ctx} />)}</View>
      {sections.map((section) => {
        const [first, ...after] = section.nodes;
        const dekNode = first && first.type === "paragraph" ? first : null;
        const rest = dekNode ? after : section.nodes;
        return (
          <Section key={section.heading.from} title={section.heading} dek={dekNode} ctx={ctx}>
            {rest.map((node) => <Fragment key={node.from}><NodeView node={node} ctx={ctx} /></Fragment>)}
          </Section>
        );
      })}
    </View>
  );
}

function Themed({ page, open, me, width }: { page: Page; open: Set<string>; me: string | null; width: number }) {
  const colors = useColors();
  const ctx: Ctx = { open, me, colors, wide: width >= 760 };
  return (
    <View style={{ backgroundColor: colors.surface, minHeight: "100%" as unknown as number }}>
      <PageBody page={page} ctx={ctx} />
    </View>
  );
}

export function PageApp({ page, dark, open, me, width }: { page: Page; dark: boolean; open: Set<string>; me: string | null; width: number }) {
  return (
    <ThemeProvider scheme={dark ? "dark" : "light"}>
      <Themed page={page} open={open} me={me} width={width} />
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  page: { maxWidth: 880, width: "100%", marginHorizontal: "auto" as unknown as number, paddingTop: space.x8, paddingBottom: 64, gap: space.x8 } as ViewStyle,
  cover: { gap: space.x2 },
  stack: { gap: space.x4 },
  section: { gap: space.x3 },
  sectionHead: { gap: space.x1 },
  option: { flexDirection: "row", alignItems: "center", gap: space.x3, borderWidth: 1, borderRadius: radii.sm, paddingVertical: space.x2, paddingHorizontal: space.x3, minHeight: 52, cursor: "pointer" } as ViewStyle,
  stats: { gap: space.x3 },
  stat: { gap: 2 },
});

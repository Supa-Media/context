/**
 * Pages in Context's own look: the app's tokens and components, not a page
 * look of their own (Dev2, 2026-12-06: the pages group chats get "looks
 * extremely AI generated. why are there ai generated components when we have
 * context components").
 *
 * Behind the `pages.context-style` flag while the look is reviewed. With it
 * on, the frame puts `pg-ctx` on the page and draws it in this sheet after
 * `BASE_CSS`, and leaves out what a writer can add to restyle a page (its
 * ```` ```css ```` fences, a layout's `<style>`, `accent:` and `theme:`), so
 * every page reads as one product whoever wrote it.
 *
 * Every value is the app's, named where it comes from:
 *  - colours: `apps/mobile/features/design/tokens/colors.ts` (Paper and
 *    Graphite), one hue spent on "here, yours" (`accent`, `hint*`), sage,
 *    amber and rust only for state;
 *  - type: `tokens/typography.ts` (`touchType` on a phone column,
 *    `pointerType` when the page is wide), the `eyebrow` label in
 *    `components/Text.tsx`;
 *  - radius: `tokens/radii.ts` (6 for rows and small controls, 10 for cards,
 *    controls and pictures, 999 only for a pill);
 *  - spacing: `tokens/spacing.ts`, the 4-point steps;
 *  - components: `Card` (surface-2, hairline, radius 10, 17/18 padding),
 *    `Button` (44 tall at lg, ink-filled primary, `quiet` on surface-3),
 *    `Pill` (wash, its own border, 3/10 padding).
 *
 * Kept in step with the app by `apps/mobile/__tests__/pageContextStyle.test.ts`.
 */

/** The app's palettes, the part a page uses. Light is Paper, dark is Graphite. */
const CONTEXT_LIGHT = {
  ground: "#FFFDF9", surface2: "#F7F4ED", surface3: "#F0ECE3", text: "#1A1714", text2: "#4A443C", muted: "#635C52",
  chromeMuted: "#7A7264", line: "rgba(26,23,20,0.09)", lineStrong: "rgba(26,23,20,0.18)", well: "#EDE9E1",
  accent: "#2A45CF", accentText: "#2A45CF", hintWash: "rgba(42,69,207,0.06)", hintBorder: "rgba(42,69,207,0.22)",
  ok: "#3E7A4E", okText: "#2C5C39", okWash: "rgba(62,122,78,0.10)", okBorder: "rgba(62,122,78,0.28)",
  warn: "#96600A", warnText: "#7A4E08", warnWash: "rgba(150,96,10,0.12)", warnBorder: "rgba(150,96,10,0.30)",
  crit: "#B23A2B", markWash: "rgba(255,229,0,0.42)", inverse: "#1A1714", inverseInk: "#FFFDF9",
};
const CONTEXT_DARK = {
  ground: "#191715", surface2: "#201E1B", surface3: "#2B2825", text: "#EDE8E0", text2: "#C3BCB2", muted: "#A79F95",
  chromeMuted: "#8D857B", line: "rgba(237,232,224,0.07)", lineStrong: "rgba(237,232,224,0.14)", well: "#0A0908",
  accent: "#8A9BF2", accentText: "#8A9BF2", hintWash: "rgba(138,155,242,0.06)", hintBorder: "rgba(138,155,242,0.16)",
  ok: "#82C98E", okText: "#A6DBAE", okWash: "rgba(130,201,142,0.10)", okBorder: "rgba(130,201,142,0.22)",
  warn: "#DFAC52", warnText: "#E9C47E", warnWash: "rgba(223,172,82,0.10)", warnBorder: "rgba(223,172,82,0.22)",
  crit: "#F08C7C", markWash: "rgba(255,226,64,0.26)", inverse: "#EDE8E0", inverseInk: "#100F0E",
};

/**
 * The page's tokens in Context's look: the reader's own scheme, whatever the
 * page's front matter asks (`theme:` and `accent:` are a writer restyling
 * the page, which this look leaves out). The `--pg-*` names are the ones
 * `BASE_CSS` already reads, so every block takes the app's colours.
 */
function contextTokens(viewerDark) {
  const dark = viewerDark === true;
  const c = dark ? CONTEXT_DARK : CONTEXT_LIGHT;
  return {
    dark,
    vars:
      `--pg-bg:${c.ground};--pg-surface:${c.surface2};--pg-ink:${c.text};--pg-body:${c.text2};--pg-muted:${c.muted};` +
      `--pg-line:${c.line};--pg-line-strong:${c.lineStrong};--pg-track:${c.surface3};--pg-raised:${c.surface2};--pg-chip:${c.surface3};` +
      `--pg-chrome-muted:${c.chromeMuted};--pg-well:${c.well};` +
      `--pg-good:${c.ok};--pg-good-soft:${c.okWash};--pg-good-text:${c.okText};--pg-good-border:${c.okBorder};` +
      `--pg-warn:${c.warn};--pg-warn-soft:${c.warnWash};--pg-warn-text:${c.warnText};--pg-warn-border:${c.warnBorder};` +
      `--pg-crit:${c.crit};--pg-hl:${c.markWash};--pg-dark:${c.inverse};--pg-dark-ink:${c.inverseInk};` +
      `--pg-accent:${c.accent};--pg-accent-text:${c.accentText};--pg-accent-soft:${c.hintWash};--pg-accent-border:${c.hintBorder};--pg-accent-ink:${c.inverseInk};` +
      `--pg-ink-light:${dark ? "none" : "block"};--pg-ink-dark:${dark ? "block" : "none"};` +
      `--pg-sans:"Instrument Sans",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;` +
      `--pg-mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;color-scheme:${dark ? "dark" : "light"};`,
  };
}

/*
  Type steps, phone column first (`touchType`), then the wide page
  (`pointerType`): label 11, meta 12, ui 16/13, body 17/16, h3 20/19,
  h2 22/23, title 28/30, page 34, display 46/40.
*/
const CONTEXT_CSS = `
.pg-ctx{--r-row:6px;--r-card:10px;--r-pill:999px}
.pg-ctx body,.pg-ctx{font-size:17px;line-height:1.55}
.pg-ctx .pg-in{padding-inline:20px;max-width:880px}
@container pg (min-width:760px){.pg-ctx .pg-in{padding-inline:32px}.pg-ctx{font-size:16px}}

.pg-ctx h1,.pg-ctx h2,.pg-ctx h3,.pg-ctx h4{font-family:var(--pg-sans);color:var(--pg-ink);letter-spacing:-.01em}
.pg-ctx h1{font-size:34px;line-height:1.12;font-weight:700;letter-spacing:-.015em}
.pg-ctx h2{font-size:22px;line-height:1.25;font-weight:650}
.pg-ctx h3{font-size:20px;line-height:1.3;font-weight:600;margin:16px 0 4px}
.pg-ctx h4{font-size:16px;font-weight:600}
@container pg (min-width:760px){.pg-ctx h1,.pg-ctx .pg-cover-split h1,.pg-ctx .pg-cover-plain h1,.pg-ctx .pg-cover-col h1{font-size:40px}.pg-ctx h2{font-size:23px}.pg-ctx h3{font-size:19px}}
.pg-ctx p{max-width:68ch}
.pg-ctx a{color:var(--pg-accent-text)}
.pg-ctx strong{font-weight:650}
.pg-ctx code{background:var(--pg-well);border-radius:4px}
.pg-ctx .pg-code{background:var(--pg-well);border:1px solid var(--pg-line);border-radius:var(--r-card)}

/* The eyebrow: Text variant "eyebrow", sans, muted, never the accent. */
.pg-ctx .pg-k{font:600 12px/1.5 var(--pg-sans);letter-spacing:0;text-transform:none;color:var(--pg-muted)}
.pg-ctx .pg-dek{font-size:17px;line-height:1.5;color:var(--pg-body);max-width:60ch}
@container pg (min-width:760px){.pg-ctx .pg-dek{font-size:15px}}

/* The cover: the title block on the page's own ground, pictures in radius 10. */
.pg-ctx .pg-cover-t{gap:8px;padding-block:24px 4px}
.pg-ctx .pg-cover-plain .pg-cover-t{padding-top:calc(var(--pg-top,0px) + 32px)}
.pg-ctx .pg-cover-split>.pg-ph{height:220px;border-radius:var(--r-card);margin:calc(var(--pg-top,0px) + 12px) 20px 0}
@container pg (min-width:760px){
.pg-ctx .pg-cover-split{grid-template-columns:minmax(0,1fr) 320px;min-height:0;max-width:880px;margin-inline:auto;padding-inline:32px;gap:24px;align-items:end}
.pg-ctx .pg-cover-split>.pg-ph{height:220px;margin:32px 0 0}
.pg-ctx .pg-cover-split .pg-cover-t{padding:32px 0 4px;align-content:end}
.pg-ctx .pg-cover-plain .pg-cover-t{padding-top:40px}
}
.pg-ctx .pg-cover-col{gap:4px;margin:calc(var(--pg-top,0px) + 12px) 20px 0;border-radius:var(--r-card);overflow:hidden;grid-template-rows:140px 140px}
@container pg (min-width:760px){.pg-ctx .pg-cover-col{max-width:816px;margin:32px auto 0;grid-template-rows:200px}}
.pg-ctx .pg-cover-num{background:var(--pg-bg);color:var(--pg-ink)}
.pg-ctx .pg-cover-num .pg-in{gap:16px;padding-block:calc(var(--pg-top,0px) + 32px) 8px}
.pg-ctx .pg-cover-num h1{font-size:34px}
.pg-ctx .pg-cover-num .pg-k,.pg-ctx .pg-cover-num .pg-dek{opacity:1}
.pg-ctx .pg-cover-num .pg-k{color:var(--pg-muted)}
.pg-ctx .pg-cover-num .pg-dek{color:var(--pg-body)}
.pg-ctx .pg-big{font-size:46px;line-height:1;letter-spacing:-.02em;font-weight:700}
.pg-ctx .pg-big small{font-size:20px;opacity:1;color:var(--pg-muted);font-weight:500}
.pg-ctx .pg-dots{max-width:360px;color:var(--pg-accent)}
@container pg (min-width:760px){.pg-ctx .pg-cover-num .pg-in{padding-block:40px 8px;column-gap:32px}.pg-ctx .pg-cover-num h1{font-size:40px}.pg-ctx .pg-big{font-size:46px}}

/* Pill: the app's Pill, a wash with its own border, no dot. */
.pg-ctx .pg-statusline{gap:8px;font-size:12px}
.pg-ctx .pg-pill{font-size:12px;font-weight:600;line-height:1.4;padding:3px 10px;border-radius:var(--r-pill);border:1px solid var(--pg-warn-border);background:var(--pg-warn-soft);color:var(--pg-warn-text);gap:6px}
.pg-ctx .pg-pill::before{content:none}
.pg-ctx .pg-pill.ok{border-color:var(--pg-good-border);background:var(--pg-good-soft);color:var(--pg-good-text)}

/* Sections: 32 between them, 8 under a heading (spacing x8, x2). */
.pg-ctx .pg-body{padding-bottom:64px}
.pg-ctx .pg-body>.pg-block:first-child,.pg-ctx .pg-body>p:first-child{margin-top:20px}
.pg-ctx .pg-section{padding-top:32px;gap:12px}
.pg-ctx .pg-sec-h{gap:4px}
.pg-ctx .pg-sec-h .pg-dek{font-size:15px;color:var(--pg-muted)}
.pg-ctx .pg-block{margin:0 0 16px}
.pg-ctx .pg-caption{margin-bottom:8px}
.pg-ctx .pg-tabs button{font:600 13px/1 var(--pg-sans)}

/* Callouts and quotes: the editor's raised card. */
.pg-ctx blockquote{border-left:2px solid var(--pg-line-strong);color:var(--pg-body);font-size:inherit;padding:2px 0 2px 14px}
.pg-ctx .pg-alert{border-radius:var(--r-card);background:var(--pg-raised);border:1px solid var(--pg-line);border-left:1px solid var(--pg-line);padding:12px 14px;font-size:15px;color:var(--pg-body)}
.pg-ctx .pg-alert-warning,.pg-ctx .pg-alert-caution,.pg-ctx .pg-alert-important{background:var(--pg-warn-soft);border-color:var(--pg-warn-border)}

/* Tables and their phone cards: hairlines, eyebrow heads, Card on a phone. */
.pg-ctx thead th{font:600 12px/1.5 var(--pg-sans);letter-spacing:0;text-transform:none}
.pg-ctx .pg-table-cards tr{border-radius:var(--r-card);background:var(--pg-raised);box-shadow:none;border:1px solid var(--pg-line)}
.pg-ctx .pg-table-cards td::before{font:600 12px/1.6 var(--pg-sans);letter-spacing:0;text-transform:none}

/* Pictures: radius 10; a missing picture is left out, never a lettered tile. */
.pg-ctx .pg-img,.pg-ctx .pg-ph{border-radius:var(--r-card)}
.pg-ctx .pg-ph{background:var(--pg-chip)}
.pg-ctx .pg-ph::before{content:none}
.pg-ctx .pg-ph.empty{display:none}
.pg-ctx .pg-ph-label{border-radius:var(--r-row)}

/* Faces: neutral chips, as the app draws a person with no picture. */
.pg-ctx .pg-faces i,.pg-ctx .pg-faces .f0,.pg-ctx .pg-faces .f1,.pg-ctx .pg-faces .f2,.pg-ctx .pg-faces .f3,.pg-ctx .pg-faces .f4,.pg-ctx .pg-faces .f5,.pg-ctx .pg-faces .more{background:var(--pg-chip);color:var(--pg-body);font:600 9px var(--pg-sans);letter-spacing:-.02em;box-shadow:0 0 0 2px var(--pg-bg)}
.pg-ctx .pg-faces{padding-left:0;gap:2px}
.pg-ctx .pg-faces i{width:28px;height:28px;margin-left:0}

/* Buttons: Button lg primary (ink-filled, radius 10, 44 tall); quiet on surface-3. */
.pg-ctx .pg-btn{font:600 15px/1 var(--pg-sans);border-radius:var(--r-card);min-height:44px;padding:0 18px;border:1px solid var(--pg-dark);background:var(--pg-dark);color:var(--pg-dark-ink)}
.pg-ctx .pg-btn.quiet{background:var(--pg-chip);border-color:var(--pg-line-strong);color:var(--pg-ink)}
.pg-ctx .pg-num,.pg-ctx .pg-no{width:24px;height:24px;font:600 12px var(--pg-sans);background:var(--pg-chip);color:var(--pg-ink);border-radius:var(--r-row)}
.pg-ctx .pg-sort{font:600 12px/1 var(--pg-sans);color:var(--pg-ink);background:var(--pg-chip);border:1px solid var(--pg-line-strong);border-radius:var(--r-row);padding:6px 10px}

/* Stats: the app's figures, title size, on hairlines. */
.pg-ctx .pg-nums>div{padding:12px 12px 12px 0;gap:2px}
.pg-ctx .pg-nums b{font-size:28px;letter-spacing:-.015em;font-weight:650}
.pg-ctx .pg-nums .long b{font-size:22px}
@container pg (min-width:760px){.pg-ctx .pg-nums b{font-size:30px}.pg-ctx .pg-nums .long b{font-size:23px}}
.pg-ctx .pg-nums>div>span{font-size:13px;color:var(--pg-body)}

/* Bars and tracks: 6 tall, radius 3, accent for "yours", amber when over. */
.pg-ctx .pg-track,.pg-ctx .pg-fit-bar,.pg-ctx .pg-hbar .pg-track{height:6px;border-radius:3px}
.pg-ctx .pg-fill,.pg-ctx .pg-fit-bar i{border-radius:3px}
.pg-ctx .pick .pg-cmp-name::after,.pg-ctx .pg-prow.pick b::after,.pg-ctx .pg-badge{font-size:11px;font-weight:600;padding:1px 8px;border-radius:var(--r-pill);background:var(--pg-accent-soft);color:var(--pg-accent-text);border:1px solid var(--pg-accent-border)}
.pg-ctx .pg-bars-plot i{border-radius:3px 3px 0 0}
.pg-ctx .pg-bars-plot>div>span,.pg-ctx .pg-ticks,.pg-ctx .pg-rail time,.pg-ctx .pg-leg>span:first-child,.pg-ctx .pg-bars-goal span{font-family:var(--pg-sans);font-variant-numeric:tabular-nums;letter-spacing:0;text-transform:none}
.pg-ctx .pg-line{stroke-width:2}

/* Timeline: the app's dots. */
.pg-ctx .pg-rail time{font-size:12px;font-weight:500}
.pg-ctx .pg-rail-mark i{width:10px;height:10px;margin-top:6px;box-shadow:inset 0 0 0 1.5px var(--pg-line-strong)}
.pg-ctx .pg-rail li.now .pg-rail-mark i{box-shadow:inset 0 0 0 3px var(--pg-accent)}
.pg-ctx .pg-rail-mark s{width:1px;background:var(--pg-line-strong)}
.pg-ctx .pg-rail-t b{font-size:inherit}
.pg-ctx .pg-rail-t .pg-ph{border-radius:var(--r-card)}

/* Choices and the vote: one Card, its options rows (radius 6) the way a menu draws a choice. */
.pg-ctx .pg-option{border-radius:var(--r-card);min-height:52px;padding:10px 14px;background:var(--pg-raised);box-shadow:none;border:1px solid var(--pg-line)}
.pg-ctx .pg-option:hover{box-shadow:none;border-color:var(--pg-line-strong)}
.pg-ctx .pg-option.on{box-shadow:none;border-color:var(--pg-accent-border);background:var(--pg-accent-soft)}
.pg-ctx .pg-option .pg-tick{color:var(--pg-accent-text)}
.pg-ctx .pg-option.pictured>.pg-ph{width:56px;height:56px;border-radius:var(--r-row)}
.pg-ctx .pg-option.pictured:has(>.pg-ph.empty){grid-template-columns:minmax(0,1fr) auto;padding:10px 14px}
@container pg (min-width:760px){.pg-ctx .pg-option.pictured{grid-template-columns:72px minmax(0,1fr) auto}.pg-ctx .pg-option.pictured>.pg-ph{width:72px;height:56px}}
.pg-ctx .pg-verdict{background:var(--pg-raised);color:var(--pg-body);border:1px solid var(--pg-line);border-radius:var(--r-card);padding:17px 18px;gap:14px;margin-top:20px}
.pg-ctx .pg-verdict .pg-k{color:var(--pg-muted);opacity:1}
.pg-ctx .pg-verdict blockquote{border:0;padding:0;color:var(--pg-ink);font-size:22px;line-height:1.25;font-weight:650;letter-spacing:-.01em;margin-top:4px}
@container pg (min-width:760px){.pg-ctx .pg-verdict{grid-template-columns:minmax(0,1fr);padding:20px 22px;gap:16px}.pg-ctx .pg-verdict blockquote{font-size:23px}}
.pg-ctx .pg-vote{gap:6px}
.pg-ctx .pg-vopt{min-height:52px;border-radius:var(--r-row);background:var(--pg-bg);box-shadow:none;border:1px solid var(--pg-line);padding:8px 12px;grid-template-columns:40px minmax(0,1fr) auto;color:var(--pg-ink)}
.pg-ctx .pg-vopt:has(>.pg-ph.empty){grid-template-columns:minmax(0,1fr) auto}
.pg-ctx .pg-vopt[aria-checked=true]{box-shadow:none;border-color:var(--pg-accent-border);background:var(--pg-accent-soft)}
.pg-ctx .pg-vopt .pg-ph{width:40px;height:40px;border-radius:var(--r-row)}
.pg-ctx .pg-vopt b{font-size:15px;color:var(--pg-ink)}
.pg-ctx .pg-vopt small{font-size:13px;opacity:1;color:var(--pg-muted)}
.pg-ctx .pg-vopt .pg-faces i{box-shadow:0 0 0 2px var(--pg-bg)}
.pg-ctx .pg-act small{font-size:12px;opacity:1;color:var(--pg-muted)}
.pg-ctx .pg-verdict .pg-btn{background:var(--pg-dark);color:var(--pg-dark-ink)}

/* Lanes, people, versus, contacts: hairline rows. */
.pg-ctx .pg-lane h4{font-size:13px;border-bottom:1px solid var(--pg-line-strong)}
.pg-ctx .pg-bx{border-radius:4px;box-shadow:inset 0 0 0 1.5px var(--pg-line-strong)}
.pg-ctx .pg-person .pg-faces i{width:36px;height:36px;font-size:12px}
.pg-ctx .pg-person .pg-face{width:40px;height:40px}
.pg-ctx .pg-out{color:var(--pg-accent-text)}
.pg-ctx .pg-ibtn{width:36px;height:36px;border-radius:var(--r-row);background:var(--pg-chip);color:var(--pg-ink);border:1px solid var(--pg-line-strong)}
.pg-ctx .pg-ibtn svg{width:16px;height:16px}

/* Places, prices, stops and tiers: Card and rows, radius 10 pictures. */
.pg-ctx .pg-map{border-radius:var(--r-card);box-shadow:none;border:1px solid var(--pg-line)}
.pg-ctx .pg-venues{gap:24px}
.pg-ctx .pg-gal-track{border-radius:var(--r-card)}
.pg-ctx .pg-gal-track>.pg-ph{height:220px}
.pg-ctx .pg-gal .pg-no{box-shadow:none}
.pg-ctx .pg-gal-dots i.on{background:var(--pg-ink);width:6px;border-radius:50%}
.pg-ctx .pg-src{color:var(--pg-muted)}
.pg-ctx .pg-venue-h .pg-src,.pg-ctx .pg-option .pg-src,.pg-ctx .pg-vopt .pg-src,.pg-ctx .pg-stop .pg-src,.pg-ctx .pg-prow .pg-src{color:var(--pg-accent-text)}
.pg-ctx .pg-venue h4{font-size:20px;line-height:1.25;letter-spacing:-.01em}
.pg-ctx .pg-maplink{border-radius:var(--r-row);background:var(--pg-chip);color:var(--pg-ink);border:1px solid var(--pg-line-strong);min-height:32px;padding:6px 10px;font-size:12px}
.pg-ctx .pg-vprice{font-size:22px;letter-spacing:-.01em}
.pg-ctx .pg-vprice.ask,.pg-ctx .pg-short-price.ask{border-radius:var(--r-pill);background:var(--pg-accent-soft);color:var(--pg-accent-text);border:1px solid var(--pg-accent-border);font-size:12px;padding:3px 10px}
.pg-ctx .pg-facts{border-radius:var(--r-card);border:1px solid var(--pg-line)}
.pg-ctx .pg-facts>div{background:var(--pg-raised)}
.pg-ctx .pg-short .pg-ph{border-radius:var(--r-row)}
.pg-ctx .pg-short li:has(.pg-ph.empty){grid-template-columns:30px minmax(0,1fr) auto}
.pg-ctx .pg-prow{grid-template-columns:44px minmax(0,1fr) 70px}
.pg-ctx .pg-prow:has(>.pg-ph.empty),.pg-ctx .pg-plot:has(.pg-ph.empty) .pg-ticks{grid-template-columns:minmax(0,1fr) 70px}
.pg-ctx .pg-plot:has(.pg-ph.empty) .pg-ticks>span:first-child{display:none}
.pg-ctx .pg-prow .pg-ph{width:44px;height:44px;border-radius:var(--r-row)}
.pg-ctx .pg-prow b{font-size:15px}
.pg-ctx .pg-scale{margin-top:20px}
.pg-ctx .pg-scale::before{height:1px;background:var(--pg-line-strong)}
.pg-ctx .pg-scale .pg-dot{width:10px;height:10px;margin-left:-5px;top:4px;box-shadow:0 0 0 2px var(--pg-bg)}
.pg-ctx .pg-scale .pg-dot em{font:600 12px var(--pg-sans);bottom:14px}
.pg-ctx .pg-tot{font-size:17px;letter-spacing:0}
.pg-ctx .pg-tm{font-size:22px;letter-spacing:-.01em}
.pg-ctx .pg-stop .pg-ph{border-radius:var(--r-card)}
.pg-ctx .pg-stop b{font-size:17px}
.pg-ctx .pg-leg{border-left:1px dashed var(--pg-line-strong)}
.pg-ctx .pg-tier{border-radius:var(--r-card);background:var(--pg-raised);box-shadow:none;border:1px solid var(--pg-line);padding:17px 18px}
.pg-ctx .pg-tier.pick{box-shadow:none;border-color:var(--pg-accent-border)}
.pg-ctx .pg-pp>span{font-size:30px;letter-spacing:-.015em}
.pg-ctx .pg-strip{border-radius:var(--r-card)}
.pg-ctx .pg-tier .pg-faces i{box-shadow:0 0 0 2px var(--pg-raised)}

/* Drawings, boxes, problems. */
.pg-ctx .pg-ink-figure svg{border-radius:var(--r-card)}
.pg-ctx .pg-box{border-radius:var(--r-card);background:var(--pg-raised);border:1px solid var(--pg-line)}
.pg-ctx .pg-broken{border-radius:var(--r-card)}
@media (prefers-reduced-motion:no-preference){.pg-ctx .pg-btn:hover{transform:none}}
`;

module.exports = { CONTEXT_CSS, contextTokens, CONTEXT_LIGHT, CONTEXT_DARK };

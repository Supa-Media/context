import { radii } from "../design/tokens/radii";
import { lightShadows, ring } from "../design/tokens/shadows";
import { storyType as t } from "../design/tokens/typography";
import { PHONE_MAX } from "./storyLayout";

/**
 * The homepage's stylesheet (`StoryPage.web`). Plain CSS for the same reasons
 * as `landingCss.ts`; classes start `sp-`. What moves is set by
 * `storyStage.ts`, so everything on the stage starts hidden here. The sign-up
 * brings its own sheet (`signUpCss.ts`), and the rules at the end fit it to
 * blue: one white box while it asks for an email, a sheet of paper after.
 */
export const STORY_CSS = `
.sp{--sans:"Instrument Sans",ui-sans-serif,-apple-system,"Segoe UI",system-ui,sans-serif;--serif:"Libron",ui-serif,Georgia,serif;position:relative;height:100vh;height:100dvh;overflow-x:hidden;overflow-y:auto;outline:0;background:var(--white);color:var(--ink);font-family:var(--sans);font-size:${t.field}px;line-height:1.5;-webkit-font-smoothing:antialiased}
.sp *,.sp *::before,.sp *::after{box-sizing:border-box}
:where(.sp) :where(h1,h2,p){margin:0}
:where(.sp) a{color:inherit;text-decoration:none}
.sp a:focus-visible{outline:2px solid currentColor;outline-offset:3px;border-radius:${radii.sm}px}
.sp-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

.sp-nav{position:fixed;z-index:9;left:0;right:0;top:0;height:72px;padding:0 32px;display:flex;align-items:center;gap:26px;font-size:${t.nav}px;color:var(--white);pointer-events:none}
.sp-nav.sp-dark{color:var(--ink)}
.sp-nav.sp-solid{background:var(--white)}
.sp-nav a{display:flex;align-items:center;min-height:44px;pointer-events:auto}
.sp-nav .sp-brand{display:block;line-height:44px;margin-right:auto;font-weight:600;font-size:${t.brand}px;letter-spacing:-.015em}
.sp-brand i{display:inline-block;width:7px;height:7px;border-radius:${radii.brandDot}px;background:currentColor;margin-left:2px}
.sp-dark .sp-brand i{background:var(--blue)}

.sp-track{position:relative;height:1100vh}
.sp-pin{position:sticky;top:0;height:100vh;height:100dvh;overflow:hidden}
.sp-pin canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.sp-pin canvas[hidden]{display:none}
.sp-blue{z-index:0}
.sp-ink{z-index:2}
.sp-stage{position:absolute;z-index:3;left:0;top:0;transform-origin:0 0}
.sp-squares{z-index:4}
.sp-card{position:absolute;overflow:hidden;opacity:0;visibility:hidden;will-change:transform,opacity;border-radius:${radii.popup}px;background:var(--white);box-shadow:${lightShadows.window}}
.sp-card[data-card=meet]{background:var(--note)}
.sp-card img{display:block;width:100%;height:100%;object-fit:cover;object-position:top;opacity:0}
.sp-cursor{position:absolute;width:2px;height:24px;opacity:0;visibility:hidden}
.sp-cursor b{position:absolute;left:0;bottom:100%;padding:0 7px;font:600 ${t.cursor}px/20px var(--sans);color:var(--white);background:inherit;border-radius:${radii.sm}px ${radii.sm}px ${radii.sm}px 0}
.sp-text{position:absolute;color:var(--white)}
.sp-text>*{opacity:0;will-change:transform,opacity}
.sp-text:first-of-type,.sp-text[data-part="6"]{visibility:hidden}
.sp-text:not([data-part="0"],[data-part="6"]){pointer-events:none}
.sp-text :is(h1,h2){font-family:var(--serif);font-weight:600;letter-spacing:-.04em;line-height:1.02;text-wrap:balance}
.sp-text>p{margin-top:22px;max-width:400px;font-size:${t.lede}px;line-height:1.45;text-wrap:pretty}
.sp-text:is([data-part="1"],[data-part="5"])>p{max-width:700px}
.sp-text>p a{font-weight:600;white-space:nowrap}
.sp-text>p a:hover{text-decoration:underline;text-underline-offset:.2em}
.sp-label{position:absolute;color:var(--white);font:600 ${t.label}px var(--serif);white-space:nowrap;transform:translate(-50%,-50%);opacity:0}
.sp-word{position:absolute;font:600 ${t.word}px/1 var(--sans);letter-spacing:-.045em;white-space:nowrap;opacity:0;visibility:hidden}
.sp-word i{display:inline-block;width:.3em;height:.3em;margin-left:.06em}
.sp-end{position:absolute;left:0;right:0;opacity:0;visibility:hidden}

.sp-faq{max-width:1180px;margin:0 auto;padding:60px 0 74px}
.sp-faq>div{display:grid;grid-template-columns:376px 1fr;padding-bottom:36px;font-family:var(--serif);font-size:${t.answer}px;line-height:1.45}
.sp-faq h2{font-size:inherit;font-weight:600;letter-spacing:-.01em}
.sp-faq p{max-width:640px;text-wrap:pretty}
.sp :is(.sp-faq,.sp-connect) a{color:var(--blue)}
.sp :is(.sp-faq,.sp-foot) a:hover{text-decoration:underline;text-underline-offset:.2em}
.sp-foot{max-width:1180px;margin:0 auto;padding:0 0 44px;display:flex;flex-wrap:wrap;gap:6px 26px;font-size:${t.small}px;color:var(--ink2)}
.sp-foot a{display:inline-flex;align-items:center;min-height:32px}
.sp-foot p{flex-basis:100%}
.sp-foot .sp-connect a{display:inline;margin-right:14px;white-space:nowrap}
.sp-foot .sp-connect a:first-child{margin-right:0}
.sp-connect{line-height:1.8}
/*
  The Mac app's download (Dev, 2026-10-20), a plain footer link like its
  neighbours. Shown only where there is a mouse, so never on a phone, which
  cannot install it. \`/download/mac\` is the router's redirect to the newest
  dmg (\`infra/router/src/download.ts\`).
*/
.sp-foot .sp-mac{display:none}
@media (hover:hover) and (pointer:fine){.sp-foot .sp-mac{display:inline-flex}}

.sp-sign{display:flex;justify-content:center;margin-top:32px;text-align:left}
.sp-end .sp-sign{margin-top:0}
.sp-sign .tp-in{width:460px;padding:20px;border-radius:${radii.popup}px;background:var(--card);color:var(--ink);box-shadow:${lightShadows.window}}
.sp-sign .tp-in[data-step=email]{display:grid;grid-template-columns:400px auto;align-items:center;gap:10px 22px;width:auto;max-width:none;padding:0;background:none;color:inherit;box-shadow:none}
.sp-sign [data-step=email] .tp-label{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.sp-sign [data-step=email] .tp-row{grid-area:1/1;height:60px;padding:6px;gap:0;border-radius:${radii.popup}px;background:var(--card)}
.sp-end [data-step=email] .tp-row{box-shadow:${ring("var(--hair)")}}
.sp-sign [data-step=email] .tp-field{height:100%;padding:0 12px;border:0;background:none}
.sp-sign [data-step=email] .tp-go{height:100%}
.sp-sign [data-step=email] .tp-row:has(input:focus){padding:5px;border:1px solid var(--ink)}
.sp-sign [data-step=email] .tp-err{grid-area:2/1/auto/-1;font-size:${t.nav}px;color:inherit}
.sp-end [data-step=email] .tp-err{color:var(--bad)}
.sp-sign [data-step=email] .tp-small{grid-area:1/2;font-size:${t.action}px;color:inherit}
.sp-sign .tp-field input{font-size:max(${t.field}px,16px / var(--sp-scale,1))}
.sp-sign .tp-ask{margin-left:-40px}
.sp-sign .tp-go{font-size:${t.action}px}

@media (max-width:1244px) and (min-width:${PHONE_MAX + 1}px){.sp-faq,.sp-foot{padding-left:32px;padding-right:32px}}
/* The wide board shrinks to fit a tablet, and the sign-up grows back, so its words and buttons stay the size a hand needs. */
@media (min-width:${PHONE_MAX + 1}px){
  .sp-sign .tp-in{transform:scale(max(1,1 / var(--sp-scale,1)));transform-origin:50% 0}
  .sp-sign .tp-in[data-step=email]{transform:scale(max(1,.85 / var(--sp-scale,1)))}
  .sp-sign [data-step=email] .tp-field input{font-size:clamp(${t.field}px,16px / var(--sp-scale,1),19px)}
  .sp-sign .tp-in:not([data-step=email]) .tp-field input{font-size:${t.field}px}
}
@media (max-width:${PHONE_MAX}px){
  .sp-nav{height:64px;padding:0 20px;gap:20px}
  .sp-track{height:1000vh}
  .sp-text>p,.sp-text:is([data-part="1"],[data-part="5"])>p{max-width:340px;margin-top:12px;font-size:${t.action}px}
  .sp-word{font-size:${t.wordPhone}px}
  .sp-label{font-size:${t.small}px}
  .sp-cursor b{padding:0 5px;font-size:${t.cursorPhone}px;line-height:17px}
  .sp-faq{padding:30px 20px 40px}
  .sp-faq>div{display:block;padding-bottom:30px;font-size:${t.answerPhone}px}
  .sp-foot{padding:0 20px 40px}
  .sp-foot a{min-height:44px}
  .sp-connect{line-height:3.2}
  .sp-foot .sp-connect a{padding:14px 0}
  .sp-sign .tp-in{width:350px}
  .sp-sign .tp-in[data-step=email]{grid-template-columns:350px}
  .sp-sign [data-step=email] .tp-row{flex-direction:row}
  .sp-sign [data-step=email] .tp-field{flex:1}
  .sp-sign [data-step=email] .tp-go{width:auto}
  .sp-sign [data-step=email] .tp-small{grid-area:auto;font-size:${t.nav}px}
  .sp-sign [data-step=email] .tp-err~.tp-small{display:none}
}
`;

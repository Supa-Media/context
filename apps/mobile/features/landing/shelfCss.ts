import { homeOpening as opening } from "../design/tokens/motion";
import { homeType as t } from "../design/tokens/typography";
import { radii } from "../design/tokens/radii";
import { PHONE_MAX, TABLET_MAX } from "./shelfScene";

/**
 * The homepage's stylesheet (`ShelfPage.web`). Plain CSS for the same reasons
 * as `landingCss.ts`; classes start `sp-`. `shelfScene.ts` measures these
 * boxes and stands the drawings about them. The sign-up brings its own sheet
 * (`signUpCss.ts`), and the rules at the end fit it to the page: one white box
 * while it asks for an email, a sheet of paper after.
 */
export const SHELF_CSS = `
.sp{--sans:"Instrument Sans",ui-sans-serif,-apple-system,"Segoe UI",system-ui,sans-serif;--serif:"Libron",ui-serif,Georgia,serif;position:relative;height:100vh;height:100dvh;overflow-x:hidden;overflow-y:auto;outline:0;background:var(--paper);color:var(--ink);font:${t.body}px/1.5 var(--sans);-webkit-font-smoothing:antialiased}
.sp *,.sp *::before,.sp *::after{box-sizing:border-box}
:where(.sp) :where(h1,h2,p){margin:0}
:where(.sp) a{color:inherit;text-decoration:none}
.sp img,.sp video{display:block;width:100%;height:auto;border-radius:${radii.card}px}
.sp :is(a,.sp-replay):focus-visible{outline:2px solid currentColor;outline-offset:3px;border-radius:${radii.sm}px}
.sp-defs{position:absolute;width:0;height:0}

.sp-nav{position:relative;z-index:8;height:76px;padding:0 40px;display:flex;align-items:center;gap:28px;font-size:${t.nav}px}
.sp-nav a{display:flex;align-items:center;min-height:44px}
.sp-nav .sp-brand{display:block;line-height:44px;margin-right:auto;font-weight:600;font-size:${t.brand}px;letter-spacing:-.015em}
.sp-brand i{display:inline-block;width:7px;height:7px;border-radius:${radii.brandDot}px;background:currentColor;margin-left:2px}
@media (hover:hover){.sp-nav a:not(.sp-mac,.sp-brand):hover,.sp-foot a:hover,.sp-go:hover,.sp-replay:hover{text-decoration:underline;text-underline-offset:.2em}}
/*
  The Mac app's download, in the bar since 2026-12-30 (Dev2). Shown only where
  there is a mouse, so never on a phone, which cannot install it.
  \`/download/mac\` is the router's redirect to the newest dmg
  (\`infra/router/src/download.ts\`).
*/
.sp-nav .sp-mac{display:none;min-height:40px;padding:0 16px;border:1px solid currentColor;border-radius:${radii.cta}px;font-weight:600;white-space:nowrap}
@media (hover:hover) and (pointer:fine){.sp-nav .sp-mac{display:flex}}

.sp :is(h1,h2){font-family:var(--serif);font-weight:400;letter-spacing:-.045em;text-wrap:balance}
.sp h1{font-size:clamp(68px,9vw,136px);line-height:.95}
.sp h2{font-size:clamp(46px,6.2vw,92px);line-height:1}
.sp-lead{font:400 ${t.lede}px/1.4 var(--serif);text-wrap:balance}
.sp-scene{position:relative;overflow:hidden}
.sp-grain::before{content:"";position:absolute;inset:0;z-index:0;pointer-events:none;background:url(/static/home/grain.webp);opacity:.42}
.sp-ink{position:absolute;overflow:visible;fill:none;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
.sp-art{position:absolute;inset:0;pointer-events:none}
.sp-tape{position:absolute;z-index:4;width:112px;height:32px;overflow:visible}
.sp-ui{position:relative;z-index:3;border-radius:${radii.card}px;background:var(--paper);box-shadow:var(--lift)}

.sp-one{height:max(100svh,840px)}
.sp-say{position:relative;z-index:6;text-align:center;padding:clamp(4px,3vh,34px) 24px 0}
.sp-say .sp-lead{margin-top:18px}
.sp-one .sp-ui{position:absolute;left:50%;bottom:var(--floor,64px);width:var(--note,min(640px,40vw));height:var(--note-high,auto);margin-left:calc(var(--note,min(640px,40vw)) / -2);overflow:hidden;border-radius:${radii.card}px ${radii.card}px 0 0}
.sp-back{z-index:2}
.sp-front{z-index:5}
.sp[data-opening=wait] :is(.sp-come,.sp-one [data-step=email] .tp-small){opacity:0}
.sp[data-opening=play] :is(.sp-come,.sp-one [data-step=email] .tp-small){animation:sp-come ${opening.wordsMs}ms ease-out ${opening.wordsWaitMs}ms both}
@keyframes sp-come{from{opacity:0}}

.sp-torn{position:relative;z-index:3;margin-top:-26px}
.sp-two,.sp-three{height:max(100svh,800px)}
.sp-two{color:var(--white);background:var(--blue)}
.sp-three{background:var(--yellow)}
.sp-in{position:relative;z-index:6;max-width:1320px;height:100%;margin:0 auto;padding:0 40px}
.sp-in .sp-lead{margin-top:20px;max-width:23em}
.sp-two .sp-txt{padding-top:15vh;max-width:680px}
.sp-two .sp-ui{position:absolute;right:9%;bottom:64px;width:min(330px,38vh);transform:rotate(1.2deg);transform-origin:50% 100%}
.sp-three .sp-txt{padding-top:12vh;max-width:760px}
.sp-three .sp-ui{position:absolute;right:40px;bottom:94px;width:min(780px,60%,88vh);transform:rotate(-1deg)}

.sp-four{padding:15vh 24px 0;text-align:center;background:var(--paper)}
.sp-four h2 span{display:block}
.sp-four .sp-lead{margin:20px auto 0;max-width:26em}
.sp-four .sp-ui{width:min(1000px,100%);margin:64px auto 0;transform:rotate(-.5deg)}
.sp-replay{appearance:none;position:relative;border:0;background:none;font:inherit;font-size:${t.small}px;color:var(--blue);min-height:44px;padding:0 14px;margin-top:2px;cursor:pointer}
.sp-four .sp-sign{margin-top:36px}
.sp-go{position:relative;display:flex;align-items:center;width:max-content;min-height:44px;margin:10px auto 0;font-weight:600;color:var(--blue)}
.sp-land{position:relative;height:clamp(240px,30vw,420px);margin:0 -24px;overflow:hidden}

.sp-foot{position:relative;z-index:5;padding:18px 40px;display:flex;flex-wrap:wrap;gap:4px 26px;font-size:${t.small}px;color:var(--white);background:var(--blue)}
.sp-foot a{display:inline-flex;align-items:center;min-height:44px;margin:0 -10px;padding:0 10px}
.sp-foot .sp-end{margin-left:auto}

.sp-sign{position:relative;z-index:6;display:flex;justify-content:center;margin-top:24px;text-align:left}
.sp-sign .tp-in{width:460px;padding:20px;border-radius:${radii.popup}px;background:var(--card);color:var(--ink);box-shadow:var(--lift)}
.sp-sign .tp-in[data-step=email]{position:relative;flex-flow:row wrap;justify-content:center;align-items:center;gap:8px 18px;width:auto;max-width:none;padding:0;background:none;box-shadow:none}
.sp-sign [data-step=email] .tp-label{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.sp-sign [data-step=email] .tp-row{width:380px;height:56px;padding:5px;gap:0;border:1px solid var(--hair);border-radius:${radii.popup}px;background:var(--card)}
.sp-sign [data-step=email] .tp-row:has(input:focus){border-color:var(--blue);outline:2px solid var(--blue);outline-offset:-2px}
.sp-sign [data-step=email] .tp-field{height:100%;padding:0 12px;border:0;background:none}
.sp-sign [data-step=email] .tp-go{height:100%}
.sp-sign [data-step=email] .tp-row:has([data-bad] input){border-color:var(--bad);outline-color:var(--bad)}
.sp-sign [data-step=email] .tp-err{flex-basis:100%;max-width:380px;padding:0 16px;font-size:${t.small}px}
.sp-four .sp-sign [data-step=email]:has(.tp-err){max-width:420px}
/* Over the drawings, not into them: the shelves are measured from the bottom of the form. */
.sp-one .sp-sign [data-step=email] .tp-err{position:absolute;z-index:1;left:0;top:64px;width:380px;padding:10px 16px;border-radius:${radii.popup}px;background:var(--card);box-shadow:var(--lift)}
.sp-sign [data-step=email] .tp-small{font-size:${t.nav}px;color:inherit}
.sp-sign .tp-field input{font-size:${t.nav}px}
.sp-sign .tp-field input::placeholder{color:var(--ink2)}
.sp-sign .tp-ask{margin-left:-40px}

@media (max-width:${TABLET_MAX}px){
  .sp-one{height:min(100svh,900px);min-height:760px}
  .sp-two{height:760px}
  .sp-two .sp-txt{max-width:52%}
  .sp-two .sp-ui{width:300px}
  .sp-three{height:860px}
  .sp-three .sp-txt{max-width:70%}
  .sp-three .sp-lead{max-width:12em}
  .sp-three .sp-ui{width:400px;bottom:58px}
  .sp-four .sp-ui{max-width:420px}
}
@media (max-width:${PHONE_MAX}px){
  .sp-nav{height:64px;padding:0 20px;gap:20px}
  .sp h1{font-size:min(17.6vw,120px)}
  .sp h2{font-size:min(13vw,72px)}
  .sp-lead{font-size:${t.ledePhone}px}
  .sp-one{height:max(100svh,700px);min-height:0}
  .sp-say{padding:4px 20px 0}
  .sp-say .sp-lead{margin-top:12px}
  .sp-sign{margin-top:18px}
  .sp-sign .tp-in,.sp-sign .tp-in[data-step=email]{width:min(420px,100%)}
  .sp-sign [data-step=email] .tp-row{flex-direction:row;width:100%}
  .sp-one .sp-sign [data-step=email] .tp-err{width:100%;max-width:none}
  .sp-sign [data-step=email] .tp-field{flex:1}
  .sp-sign [data-step=email] .tp-go{width:auto}
  .sp-sign [data-step=email] .tp-small{font-size:${t.small}px}
  .sp-in{padding:0 20px}
  .sp-two,.sp-three{height:auto}
  .sp-two .sp-txt,.sp-three .sp-txt{max-width:none}
  .sp-two .sp-txt{padding-top:12vh}
  .sp-two .sp-in{padding-bottom:46px}
  .sp-two .sp-ui{position:relative;right:auto;bottom:auto;width:min(270px,74%);margin:60px auto 0}
  .sp-three .sp-txt{padding-top:11vh}
  .sp-three .sp-lead{max-width:23em}
  .sp-three .sp-in{padding-bottom:246px}
  .sp-three .sp-ui{position:relative;right:auto;bottom:auto;width:min(440px,100%);margin:56px auto 0}
  .sp-four{padding:80px 20px 0}
  .sp-four h2 span{display:inline}
  .sp-four .sp-ui{max-width:360px;margin-top:52px}
  .sp-land{margin:0 -20px}
  .sp-foot{padding:12px 20px 20px;gap:0 24px}
  .sp-foot .sp-end{margin-left:-10px}
}
@media (max-width:420px){.sp-nav .sp-mac{display:none}}
@media (min-width:${PHONE_MAX + 1}px) and (max-height:760px){
  .sp-one{height:780px}
  .sp h1{font-size:${t.headlineShort}px}
  .sp-say .sp-lead{margin-top:12px}
  .sp-one .sp-sign{margin-top:16px}
}
@media (prefers-reduced-motion:reduce){.sp .sp-come{animation:none;opacity:1}}
`;

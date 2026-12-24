/** Render the existing policy and terms as standalone public documents for readers that do not execute the app. */
import { mkdir, writeFile } from 'node:fs/promises';
import { privacyContent, termsContent } from '../apps/mobile/features/legal/content.ts';

const escape = value => value.replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[character]);
const documents = [
  { slug: 'privacy', label: 'Privacy', content: privacyContent },
  { slug: 'terms', label: 'Terms', content: termsContent },
];
const nav = current => documents.map(({ slug, label }) => `<a href="/legal/${slug}/"${slug === current ? ' aria-current="page"' : ''}>${label}</a>`).join('');
const render = ({ slug, content: policy }) => `<!doctype html>
<!-- Generated from features/legal/content.ts with: node scripts/build-public-privacy.mjs -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(policy.title)} | Context.LC</title>
<meta name="description" content="${escape(policy.intro)}">
<link rel="canonical" href="https://context.lc/legal/${slug}/">
<link rel="stylesheet" href="/context-fonts.css">
<link rel="stylesheet" href="/libron.css">
<style>
/* The app's own page (features/legal/LegalPage.tsx): its ground, its serif title at 28, 16 to read, 13 for a fact. */
:root{color-scheme:light dark}body{margin:0;background:#FBF8F1;color:#1A1714;font:16px/1.6 "Instrument Sans",system-ui,sans-serif}main{max-width:560px;margin:0 auto;padding:20px 24px 72px}nav{display:flex;gap:20px;flex-wrap:wrap;margin-bottom:40px;font-size:15px}a{color:inherit}nav a{color:#635C52;text-decoration:none}nav a[aria-current]{color:#1A1714}nav a:first-child{margin-right:auto}h1,h2{font-family:Libron,Georgia,serif;font-weight:700;line-height:1.25;letter-spacing:-0.01em}h1{font-size:28px;margin:0 0 6px}h2{font-size:20px;margin:36px 0 10px}p{margin:0 0 14px;font-family:Libron,Georgia,serif}.updated,footer p{font-family:inherit}.updated{color:#635C52;font-size:13px}footer{color:#635C52;font-size:13px;margin-top:40px;border-top:1px solid rgba(26,23,20,.09);padding-top:16px}footer p{margin:0 0 4px}@media(prefers-color-scheme:dark){body{background:#1C1A17;color:#EDE8E0}nav a,.updated,footer{color:#A79F95}nav a[aria-current]{color:#EDE8E0}footer{border-color:rgba(237,232,224,.07)}}
</style>
</head>
<body><main>
<nav aria-label="Legal pages"><a href="/">Context</a>${nav(slug)}</nav>
<header><h1>${escape(policy.title)}</h1><p class="updated">Last updated ${escape(policy.updated)}</p><p>${escape(policy.intro)}</p></header>
${policy.sections.map(section => `<section><h2>${escape(section.title)}</h2>\n${section.body.map(paragraph => `<p>${escape(paragraph)}</p>`).join('\n')}\n</section>`).join('\n')}
<footer><p>Context.LC is operated by Supa Media.</p><p>Questions: <a href="mailto:context@supa.media">context@supa.media</a></p></footer>
</main></body>
</html>
`;
for (const document of documents) {
  const directory = new URL(`../apps/mobile/public/legal/${document.slug}/`, import.meta.url);
  await mkdir(directory, {recursive:true});
  await writeFile(new URL('index.html', directory), render(document));
  console.log(`Generated apps/mobile/public/legal/${document.slug}/index.html from the existing ${document.label.toLowerCase()} copy.`);
}

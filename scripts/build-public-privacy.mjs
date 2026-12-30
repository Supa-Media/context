/** Render the existing policy and terms as standalone public documents for readers that do not execute the app. */
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { privacyContent, termsContent } from '../apps/mobile/features/legal/content.ts';
import { contents, PAGE_FOOT, PAGE_NAV, PAGE_STYLES } from '../infra/router/src/pageShell.ts';

const escape = value => value.replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[character]);
export const documents = [
  { slug: 'privacy', label: 'Privacy', content: privacyContent },
  { slug: 'terms', label: 'Terms', content: termsContent },
];
const slug = title => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const sections = policy => policy.sections.map(section => `<h2 id="${slug(section.title)}">${escape(section.title)}</h2>\n${section.body.map(paragraph => `<p>${escape(paragraph)}</p>`).join('\n')}`).join('\n');
// The public pages' own bar, footer and look (infra/router/src/pageShell.ts), without their script: these two are read with none.
export const render = ({ slug: name, content: policy }) => `<!doctype html>
<!-- Generated from features/legal/content.ts with: node scripts/build-public-privacy.mjs -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(policy.title)} | Context.LC</title>
<meta name="description" content="${escape(policy.intro)}">
<link rel="canonical" href="https://context.lc/legal/${name}/">
${PAGE_STYLES}
</head>
<body>
${PAGE_NAV}
<main>
<header class="wrap ahead plain"><h1>${escape(policy.title)}</h1><div class="meta">Last updated ${escape(policy.updated)}</div></header>
<div class="wrap cols">${contents('On this page', sections(policy))}<article class="text">
<p>${escape(policy.intro)}</p>
${sections(policy)}
<p>Context.LC is operated by Supa Media. Questions: <a href="mailto:context@supa.media">context@supa.media</a></p>
</article></div>
</main>
${PAGE_FOOT}
</body>
</html>
`;
if (process.argv[1] === fileURLToPath(import.meta.url)) for (const document of documents) {
  const directory = new URL(`../apps/mobile/public/legal/${document.slug}/`, import.meta.url);
  await mkdir(directory, {recursive:true});
  await writeFile(new URL('index.html', directory), render(document));
  console.log(`Generated apps/mobile/public/legal/${document.slug}/index.html from the existing ${document.label.toLowerCase()} copy.`);
}

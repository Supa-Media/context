const { chromium } = require('/home/bot/work/context/node_modules/.pnpm/@playwright+test@1.56.1/node_modules/@playwright/test');
const fs = require('fs');
const BASE = 'http://127.0.0.1:4455/e2e-fixture?screen=org-app';
const OUT = '/tmp/shots/png';
fs.mkdirSync(OUT, { recursive: true });
const id = (p, t) => p.locator(`[data-testid="${t}"]`).first();
const click = async (p, t) => { await id(p, t).click({ timeout: 5000 }); await p.waitForTimeout(350); };
const toChart = async (p, phone) => { if (phone && await id(p, 'org-side-chart').count()) await click(p, 'org-side-chart'); };
const toOffice = async (p, phone) => { if (phone) await click(p, 'org-side-office'); else await click(p, 'org-app-view-office'); await p.waitForTimeout(600); };
const menuOf = async (p, phone, seat) => { await toChart(p, phone); if (!phone) await id(p, `org-card-${seat}`).hover(); await click(p, `org-more-${seat}`); };
const draft = async (p, ph) => { await click(p, 'org-remove-seat'); if (ph && await id(p, 'org-panel-close').count()) await click(p, 'org-panel-close'); else if (ph && await id(p, 'org-panel-back').count()) await click(p, 'org-panel-back'); await toChart(p, ph); };
const panelMenu = async (p) => click(p, 'org-panel-menu');
const S = [
  ['chart', '', toChart],
  ['chart-all-switches', '', async (p, ph) => { for (const k of ['holders','waiting','unheld','every','projects','titles']) if (await id(p, `org-show-${k}`).count()) await click(p, `org-show-${k}`); await toChart(p, ph); await p.waitForTimeout(600); }],
  ['chart-projects', '', async (p, ph) => { for (const k of ['projects','titles']) await click(p, `org-show-${k}`); await toChart(p, ph); await p.waitForTimeout(600); }],
  ['chart-projects-failed', '&at=projects-fail', async (p, ph) => { await click(p, 'org-show-projects'); await toChart(p, ph); await p.waitForTimeout(600); }],
  ['chart-projects-loading', '&at=projects-wait', async (p, ph) => { await click(p, 'org-show-projects'); await toChart(p, ph); await p.waitForTimeout(600); }],
  ['chart-areas-off', '', async (p, ph) => { await click(p, 'org-show-areas'); await toChart(p, ph); await p.waitForTimeout(600); }],
  ['list', '', async () => {}, 'phone'],
  ['chart-team', '&team=pos-3', toChart],
  ['chart-hover-peek', '', async (p) => { await id(p, 'org-seat-pos-3').hover(); await p.waitForTimeout(1200); }, 'desk'],
  ['area-panel', '&area=areas%2Fdevops', async () => {}],
  ['metric-panel', '&area=areas%2Fdevops', async (p) => { await p.locator('[data-testid^="org-panel-row-"]').first().click(); await p.waitForTimeout(350); }],
  ['metric-setup', '&area=areas%2Fdevops', async (p) => click(p, 'org-setup-open')],
  ['seat-panel', '&seat=pos-23', async () => {}],
  ['seat-panel-vacant', '&seat=pos-15', async () => {}],
  ['search-open', '', async (p) => click(p, 'org-search')],
  ['search-results', '', async (p) => { await click(p, 'org-search'); await id(p, 'org-search-field').fill('de'); await p.waitForTimeout(300); }],
  ['search-none', '', async (p) => { await click(p, 'org-search'); await id(p, 'org-search-field').fill('zzz'); await p.waitForTimeout(300); }],
  ['card-menu', '', async (p) => menuOf(p, false, 'pos-3'), 'desk'],
  ['seat-menu', '&seat=pos-3', async (p) => panelMenu(p), 'phone'],
  ['add-menu', '', async (p) => click(p, 'org-add'), 'desk'],
  ['add-position', '', async (p) => { await click(p, 'org-add'); await click(p, 'org-menu-newSeat'); }, 'desk'],
  ['add-area', '', async (p) => { await click(p, 'org-add'); await click(p, 'org-menu-newArea'); }, 'desk'],
  ['rename', '&seat=pos-3', async (p) => { await panelMenu(p); await click(p, 'org-menu-rename'); }],
  ['holder-picker', '&seat=pos-23', async (p) => click(p, 'org-held-by')],
  ['area-menu', '&area=areas%2Fdevops', async (p) => panelMenu(p)],
  ['delete-area', '&area=areas%2Fdevops', async (p) => { await panelMenu(p); await click(p, 'org-menu-remove'); }],
  ['draft-waiting', '&seat=pos-10', draft],
  ['published', '&seat=pos-10', async (p, ph) => { await draft(p, ph); await click(p, 'org-publish'); }],
  ['publish-stopped', '&seat=pos-10&at=stuck', async (p, ph) => { await draft(p, ph); await click(p, 'org-publish'); }],
  ['reader', '&at=reader', toChart],
  ['numbers-loading', '&at=numbers-land', toChart],
  ['office', '', toOffice],
  ['office-team', '&team=pos-3&view=office', async () => {}],
  ['office-desk-panel', '&view=office', async (p) => click(p, 'org-desk-pos-3')],
  ['office-replay', '&view=office', async (p) => { await click(p, 'org-office-replay'); await p.waitForTimeout(1500); }],
  ['replay-day-loading', '&view=office&at=day-waits', async (p) => { await click(p, 'org-office-replay'); await p.waitForTimeout(800); }],
  ['replay-day-failed', '&view=office&at=day-fails', async (p) => { await click(p, 'org-office-replay'); await p.waitForTimeout(800); }],
  ['loading', '&at=loading', async () => {}],
  ['empty', '&at=empty', async () => {}],
  ['read-failed', '&at=failed', async () => {}],
];
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME });
  const only = process.argv[2];
  const report = [];
  for (const [w, h, phone] of [[1440, 900, false], [390, 844, true]]) for (const scheme of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, deviceScaleFactor: 1, ...(phone ? { hasTouch: true, isMobile: true } : {}) });
    for (const [name, q, act, on] of S) {
      if ((on === 'desk' && phone) || (on === 'phone' && !phone) || (only && !new RegExp(only).test(name))) continue;
      const p = await ctx.newPage(); const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(BASE + q); await p.waitForTimeout(1500);
      let note = '';
      try { await act(p, phone); await p.waitForTimeout(400); } catch (e) { note = 'STEP FAILED ' + e.message.split('\n').slice(0, 3).join(' '); }
      if (!/hover/.test(name)) await p.mouse.move(0, 0).catch(() => undefined);
      const cuts = await p.evaluate(() => [...document.querySelectorAll('[data-testid="org-app"] *, [role="dialog"] *, [role="menu"] *')].filter((e) => { const c = getComputedStyle(e); return e.children.length === 0 && e.textContent.trim() && (c.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1 || c.webkitLineClamp !== 'none' && e.scrollHeight > e.clientHeight + 2); }).map((e) => { let t = e; while (t && !t.getAttribute('title')) t = t.parentElement; return e.textContent.trim() + (t ? ' [title]' : ''); }));
      if (cuts.length) fs.appendFileSync('/tmp/shots/cuts.txt', `${name} ${w} ${scheme}: ${[...new Set(cuts)].join(' | ')}\n`);
      await p.screenshot({ path: `${OUT}/${name}-${w}-${scheme}.png` });
      if (note || errors.length) report.push(`${name} ${w} ${scheme}: ${note} ${errors.join('|')}`);
      await p.close();
    }
    await ctx.close();
  }
  console.log(report.join('\n') || 'all steps ran');
  await b.close();
})();

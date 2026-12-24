// Synthetic, deterministic transport delays, not a production latency forecast.
import { performance } from 'node:perf_hooks';
import { botCheckAnswer } from '../src/orient/botCheck.js';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const samples = [];
for (let i = 0; i < 8; i++) {
  const phases = {};
  const store = {
    orientParallelBinding: process.argv.includes('--parallel'),
    actor: { name: '@nora' },
    treeFacts: async ({ ask }) => {
      if (ask === 'jobs') { await delay(5); return { served: true, jobs: { areas: 'areas' }, roots: [] }; }
      await delay(65); return { served: true, props: [] };
    },
    objectBots: { check: async () => { await delay(136); return { items: [] }; } },
    phase: async (name, run) => { const t = performance.now(); try { return await run(); } finally { phases[name] = performance.now() - t; } },
  };
  const start = performance.now();
  await botCheckAnswer(store, 'Forge', null, Date.now(), async () => { await delay(75); return [{ bot: 'forge', name: 'Forge' }]; });
  samples.push({ ...phases, total: performance.now() - start });
}
for (const key of ['check_bound', 'check_inbox', 'total']) {
  const sorted = samples.map(x => x[key]).sort((a,b) => a-b);
  console.log(`${key} p50=${sorted[4].toFixed(1)}ms n=${sorted.length}`);
}

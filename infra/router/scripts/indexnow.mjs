// Run after production publishes: node infra/router/scripts/indexnow.mjs /writing /guides
// Only canonical Context URLs can be submitted; the ownership key is public.
const key = 'c570368c06e14de0a6153fa10b37e2a7';
const paths = process.argv.slice(2);
if (!paths.length || paths.some(path => !/^\/[a-z0-9][a-z0-9/-]*$/.test(path))) {
  console.error('Pass one or more canonical paths, for example /writing');
  process.exit(1);
}
const response = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: 'context.lc', key, keyLocation: `https://context.lc/${key}.txt`, urlList: [...new Set(paths)].map(path => `https://context.lc${path}`) }),
});
console.log(`IndexNow: ${response.status} ${await response.text()}`);
if (!response.ok) process.exitCode = 1;

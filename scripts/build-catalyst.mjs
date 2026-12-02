// Assembles the deployable Catalyst project in ./catalyst:
//   catalyst/catalyst.json
//   catalyst/functions/api     (Advanced I/O function, bundled)
//   catalyst/functions/poller  (Job function, bundled)
//   catalyst/client            (the PWA, built with base path /app/; Lite in client/lite)
// Then: cd catalyst && catalyst deploy --project <id> --org <org> --token <token>
import { build } from 'esbuild';
import { execSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = 'catalyst';
const STACK = process.env.CATALYST_STACK || 'node20';
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'functions'), { recursive: true });

const fns = [
  { name: 'api', entry: 'server/catalyst-api.ts', type: 'advancedio' },
  { name: 'poller', entry: 'server/catalyst-poller.ts', type: 'job' },
];

// Runtime config. Secrets (APP_KEY, SPOTIFY_CLIENT_SECRET, DISCOGS_TOKEN, LASTFM_API_KEY) are injected at
// deploy time from GitHub Actions secrets and never committed.
const env = Object.fromEntries(
  ['APP_KEY', 'SPOTIFY_CLIENT_ID', 'SPOTIFY_CLIENT_SECRET', 'DISCOGS_TOKEN', 'LASTFM_API_KEY', 'LASTFM_USER', 'LITE_INVITE_CODE', 'PUBLIC_URL', 'NOSQL_TABLE', 'ALLOWED_ORIGINS']
    .filter((k) => process.env[k])
    .map((k) => [k, process.env[k]]),
);

for (const fn of fns) {
  const dir = join(out, 'functions', fn.name);
  mkdirSync(dir, { recursive: true });
  await build({
    entryPoints: [fn.entry],
    outfile: join(dir, 'index.js'),
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    minify: false,
    sourcemap: false,
    legalComments: 'none',
    // Catalyst loads the function with require(); expose the default export directly.
    footer: { js: 'module.exports = module.exports.default;' },
    logLevel: 'warning',
  });
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: fn.name, version: '1.0.0', main: 'index.js', private: true }, null, 2),
  );
  writeFileSync(
    join(dir, 'catalyst-config.json'),
    JSON.stringify(
      {
        deployment: { name: fn.name, stack: STACK, type: fn.type, env_variables: env },
        execution: { main: 'index.js' },
      },
      null,
      2,
    ),
  );
}

writeFileSync(
  join(out, 'catalyst.json'),
  JSON.stringify(
    {
      functions: { targets: fns.map((f) => f.name), ignore: [], source: 'functions' },
      client: { source: 'client' },
    },
    null,
    2,
  ),
);

if (!process.argv.includes('--no-client')) {
  execSync(`npx vite build --outDir ${join(out, 'client')} --emptyOutDir`, {
    stdio: 'inherit',
    env: { ...process.env, BASE_PATH: '/app/', VITE_CLOUD: '1' },
  });
  // Crate Digger Lite, the shareable version for friends, at /app/lite/.
  const liteEnv = { ...process.env, BASE_PATH: '/app/lite/', VITE_LITE: '1' };
  delete liteEnv.VITE_CLOUD;
  execSync(`npx vite build --outDir ${join(out, 'client', 'lite')} --emptyOutDir`, { stdio: 'inherit', env: liteEnv });
  writeFileSync(
    join(out, 'client', 'client-package.json'),
    JSON.stringify({ name: 'crate-digger', version: '0.2.0', homepage: 'index.html' }, null, 2),
  );
}
console.log(`Catalyst project assembled in ./${out} (functions: ${fns.map((f) => f.name).join(', ')}; env keys: ${Object.keys(env).join(', ') || 'none'})`);

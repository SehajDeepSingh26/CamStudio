// Bundles every entry point into a single self-contained script in dist/ and copies static files.
// Content scripts must be classic (non-module) scripts, so each entry is built as its own IIFE bundle.
import { build, context } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import { bundleReactions, report } from './reactions.mjs';

const watch = process.argv.includes('--watch');

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });

const options = {
  entryPoints: {
    inject: 'src/inject/index.ts',            // runs in the page (MAIN world)
    bridge: 'src/content/bridge.ts',          // runs in the extension's isolated world
    'service-worker': 'src/background/service-worker.ts',
    popup: 'src/popup/popup.ts',
    'ai-frame': 'src/ai-frame/ai-frame.ts',  // invisible helper frame for sites that block the models in the page (Teams)
    'ai-worker': 'src/ai-frame/ai-worker.ts', // runs one model per worker inside that helper frame
  },
  outdir: 'dist',
  bundle: true,
  format: 'iife',
  target: 'chrome110',
  sourcemap: watch,
  minify: !watch,
  logLevel: 'info',
};

await cp('manifest.json', 'dist/manifest.json');
await cp('src/popup/popup.html', 'dist/popup.html');
await cp('src/popup/popup.css', 'dist/popup.css');
await cp('src/ai-frame/ai-frame.html', 'dist/ai-frame.html');
await cp('public', 'dist', { recursive: true });

// Your reactions (reactions/reactions.json, or the example if you have none): checked, then bundled.
if (!report(await bundleReactions({ outDir: 'dist/reactions' }))) process.exit(1);

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  console.log('Watching for changes... reload the extension in chrome://extensions after each rebuild.');
} else {
  await build(options);
  console.log('Built to dist/. Load that folder via chrome://extensions > Load unpacked.');
}

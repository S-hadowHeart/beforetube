// Rebuilds data/home.json with fresh, date-verified, most-viewed videos
// for every archive category. Run with: npm run refresh-home

import { buildHome, flushCache, HOME_CATEGORIES } from '../src/catalog.js';

const started = Date.now();
console.log('Building the archive home feed...');
try {
  const data = await buildHome();
  await flushCache();
  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  for (const category of data.categories) {
    console.log(`  ${category.name.padEnd(11)} ${String(category.videos.length).padStart(2)} videos`);
  }
  console.log(`  All         ${data.all.length} unique videos`);
} catch (err) {
  console.error('Home feed build failed:', err.message);
  await flushCache();
  process.exitCode = 1;
}

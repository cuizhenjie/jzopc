import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { homeBannerPatchSchema, homeBannerPatchToRow } from '@/lib/admin/resource-configs';

test('banner reorder validates a bounded integer and writes only the requested sorting field', () => {
  const parsed = homeBannerPatchSchema.parse({ sort_order: 2 });
  assert.deepEqual(homeBannerPatchToRow(parsed), { sort_order: 2 });
  for (const invalid of [{}, { sort_order: -1 }, { sort_order: 1.5 }, { sort_order: 10000 }, { sort_order: '2' }, { sort_order: 2, image_url: '/stale.jpg' }, { sort_order: 2, published: false }]) {
    assert.equal(homeBannerPatchSchema.safeParse(invalid).success, false);
  }
  const full = { image_url: '/banner.jpg', alt: '首页', sort_order: 3, published: true };
  assert.deepEqual(homeBannerPatchToRow(homeBannerPatchSchema.parse(full)), full);
});

const expectedStats = [
  { key: 'agents', value: 3000, suffix: '+ m²', label: '首期空间', sort_order: 1 },
  { key: 'creators', value: 5, suffix: '+ 月', label: '工位免租期', sort_order: 2 },
  { key: 'courses', value: 8, suffix: '+', label: '赋能体系', sort_order: 3 },
  { key: 'partners', value: 40, suffix: '+ 年', label: '集团产业积累', sort_order: 4 },
];
async function runStats(after: typeof expectedStats) {
  let selects = 0;
  const writes: unknown[] = [];
  const client = { from(table: string) {
    assert.equal(table, 'site_stats');
    return {
      select: () => ({ order: async () => ({ data: selects++ === 0 ? [] : after, error: null }) }),
      upsert: async (data: unknown, options: unknown) => { writes.push({ data, options }); return { error: null }; },
    };
  } };
  const source = readFileSync(new URL('../scripts/update-home-stats-once.mjs', import.meta.url), 'utf8')
    .replace(/^#!.*\n/, '').replace(/^import .*;\n/gm, '');
  // Execute the actual one-off script against an in-memory client; no environment reads or database access.
  const execute = new Function('createClient', 'readFileSync', 'console', `return (async () => { ${source} })();`);
  await execute(() => client, () => 'NEXT_PUBLIC_SUPABASE_URL=https://example.invalid\nSUPABASE_SERVICE_ROLE_KEY=fixture', { log() {} });
  return writes;
}
test('stats migration inserts missing keys in one batch and includes deterministic order', async () => {
  assert.deepEqual(await runStats(expectedStats), [{ data: expectedStats, options: { onConflict: 'key' } }]);
});
test('stats migration rejects wrong values and substituted keys even with four returned rows', async () => {
  await assert.rejects(runStats(expectedStats.map((row, i) => i === 0 ? { ...row, value: 999 } : row)), /回查内容不一致/);
  await assert.rejects(runStats(expectedStats.map((row, i) => i === 0 ? { ...row, key: 'unexpected' } : row)), /回查内容不一致/);
  await assert.rejects(runStats(expectedStats.map((row, i) => i === 0 ? { ...row, sort_order: 99 } : row)), /回查内容不一致/);
});

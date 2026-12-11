#!/usr/bin/env node
/** 一次性脚本：首页统计数字墙换口径（2026-11-11）。
 *
 * hero__meta 一行文案（3000+ m² 首期空间 · 5 个月 工位免租期 · …）已从烘焙
 * 产物删除，四项数据改由统计数字墙承载，site_stats 同步换值：
 *   入驻智能体   → 3000+ m² 首期空间
 *   活跃创业者   → 5+ 月 工位免租期
 *   精品课程     → 6+ 赋能体系（2026-11-19 八大→六大赋能后同步改值）
 *   集团产业积累 → 40+ 年 集团产业积累
 * key 是纯标识符（无前台消费方按 key 取数），沿用不动，只改 value/suffix/label。
 *
 * ⚠️ suffix 里同时装了符号与单位（'+ m²' / '+' / '+ 年'），
 * 分行由渲染层负责（blocks-runtime.statItemHtml，2026-11-11 定）：
 *   第一行只放数字与 '+'，单位下沉到第二行标签前面。
 *   改这里的值时按「数字 + 符号 + 单位」三段来写，别把单位单独放进 label。
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync('.env', 'utf8')
    .split('\n')
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const idx = line.indexOf('=');
      return [line.slice(0, idx).trim(), line.slice(idx + 1).trim()];
    }),
);

const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('缺少 Supabase 配置');

const sb = createClient(url, key, { auth: { persistSession: false } });

const NEW_STATS = [
  { key: 'agents', value: 3000, suffix: '+ m²', label: '首期空间', sort_order: 1 },
  { key: 'creators', value: 5, suffix: '+ 月', label: '工位免租期', sort_order: 2 },
  { key: 'courses', value: 6, suffix: '+', label: '赋能体系', sort_order: 3 },
  { key: 'partners', value: 40, suffix: '+ 年', label: '集团产业积累', sort_order: 4 },
];

const { data: before, error: selectErr } = await sb
  .from('site_stats')
  .select('key, value, suffix, label, sort_order')
  .order('sort_order');
if (selectErr) throw new Error(`查询失败：${selectErr.message}`);
console.log('更新前:');
for (const row of before ?? []) console.log(`  ${row.key} = ${row.value}${row.suffix} ${row.label}`);

const { error: upsertErr } = await sb.from('site_stats').upsert(NEW_STATS, { onConflict: 'key' });
if (upsertErr) throw new Error(`批量更新失败：${upsertErr.message}`);

const { data: after, error: verifyErr } = await sb
  .from('site_stats')
  .select('key, value, suffix, label, sort_order')
  .order('sort_order');
if (verifyErr) throw new Error(`回查失败：${verifyErr.message}`);
console.log('更新后:');
for (const row of after ?? []) console.log(`  ${row.key} = ${row.value}${row.suffix} ${row.label}`);
if ((after ?? []).length !== NEW_STATS.length) {
  throw new Error(`行数异常：期望 ${NEW_STATS.length} 条，实际 ${(after ?? []).length} 条`);
}
for (const expected of NEW_STATS) {
  const actual = after?.find((row) => row.key === expected.key);
  if (!actual || Object.entries(expected).some(([field, value]) => actual[field] !== value)) {
    throw new Error(`回查内容不一致：${expected.key}`);
  }
}
console.log('[OK] site_stats 已换口径');

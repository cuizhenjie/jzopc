#!/usr/bin/env node
/**
 * 生产库迁移执行状态核验（只读，2026-11-10）。
 *
 * 对 supabase/migrations/0001..0012 的每一条，用「该迁移独有的结构/数据事实」
 * 在真库上验证是否已生效（不靠 supabase_migrations 跟踪表——历史迁移是
 * 手工/psql 执行的，没有 CLI 留痕；结构事实才是 ground truth）。
 *
 * 用法：node scripts/check-migrations-applied.mjs
 */
import { createClient } from '@supabase/supabase-js';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

for (const f of ['.env.local', '.env']) {
  const p = resolve(f);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('✗ 缺少 NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY（检查 .env.local）');
  process.exit(2);
}
const sb = createClient(url, key, { auth: { persistSession: false } });

/** PostgREST「表/列不存在」口径：旧 PG 文案 + schema cache 文案都算。 */
function isMissingRelation(error) {
  if (!error) return false;
  const code = error.code ?? '';
  const msg = error.message ?? '';
  return (
    code === '42703' ||
    code === '42P01' ||
    code === 'PGRST205' ||
    /does not exist/i.test(msg) ||
    /could not find the (table|column)/i.test(msg) ||
    /schema cache/i.test(msg)
  );
}

/** 探一个列/表是否存在：head 请求，按 PostgREST 错误码判定。 */
async function probe(selectable) {
  const { error } = await sb.from(selectable).select('*', { head: true, count: 'exact' });
  if (!error) return { ok: true };
  if (isMissingRelation(error)) {
    return { ok: false, message: error.message };
  }
  // 其它错误（如 42501 权限）不影响「对象存在」的判定
  return { ok: true, note: `(${error.code ?? ''} ${error.message})` };
}

const results = [];
const check = (id, desc, ok, detail = '') =>
  results.push({ id, desc, ok, detail });

/* ── 0001 初始化：核心表存在 ─────────────────────────────────────────── */
for (const t of ['leads', 'market_items', 'news_posts', 'agents', 'courses', 'empower_modules']) {
  const p = await probe(t);
  check('0001', `表 ${t} 存在`, p.ok, p.detail ?? (p.ok ? '' : '表不存在'));
}

/* ── 0003 body_jsonb：market_items.body 是 jsonb 列（存在即可，旧 text 列名是 body_md）── */
{
  const p = await probe('market_items').then(() => sb.from('market_items').select('body', { head: true }));
  check('0003', 'market_items.body（jsonb）列存在', !p.error, p.error?.message ?? '');
}

/* ── 0004 管理员账号表 ───────────────────────────────────────────────── */
{
  const p = await probe('admin_users');
  check('0004', '表 admin_users 存在', p.ok, p.detail ?? (p.ok ? '' : '表不存在'));
}

/* ── 0005 模块种子：agent_categories / empower_modules / site_stats 有数据 ── */
for (const t of ['agent_categories', 'empower_modules', 'site_stats']) {
  const { count, error } = await sb.from(t).select('*', { head: true, count: 'exact' });
  check('0005', `${t} 种子数据已灌入`, !error && (count ?? 0) > 0, error?.message ?? `共 ${count ?? 0} 行`);
}

/* ── 0006 下线 site_contents：表必须不存在 ──────────────────────────────
 * ⚠️ 不能用 head:true：对本托管库，已删除的表 HEAD 仍可能回 204/无 error
 * （实测 2026-12-11）；必须拉一行 body，才能拿到 schema cache 404。 */
{
  const { error } = await sb.from('site_contents').select('section').limit(1);
  const gone = isMissingRelation(error);
  check('0006', 'site_contents 已 DROP', gone, gone ? '' : '表仍存在！');
}

/* ── 0007 首页 Banner 表 ─────────────────────────────────────────────── */
{
  const p = await probe('home_banners');
  check('0007', '表 home_banners 存在', p.ok, p.detail ?? (p.ok ? '' : '表不存在'));
}

/* ── 0008 地址口径：empower_modules 不再含旧地址 ─────────────────────── */
{
  const { data, error } = await sb.from('empower_modules').select('slug,hero_desc,highlights');
  if (error) check('0008', 'empower_modules 无旧地址残留', false, error.message);
  else {
    const stale = (data ?? []).filter(
      (r) => JSON.stringify(r).includes('北京丰台大红门') || JSON.stringify(r).includes('丰台 · 大红门'),
    );
    check('0008', 'empower_modules 地址已统一为新口径', stale.length === 0,
      stale.length ? `仍有旧地址：${stale.map((r) => r.slug).join(', ')}` : '');
  }
}

/* ── 0009 leads.form_payload ───────────────────────────────────────── */
{
  const { error } = await sb.from('leads').select('form_payload', { head: true });
  const ok = !error;
  check('0009', 'leads.form_payload 列存在（供需表单结构化数据入库依赖）', ok,
    ok ? '' : `列不存在：${error?.code} ${error?.message}`);
}

/* ── 0011 八大赋能 → 六大：保留模块上架、合并模块下架、统计墙 6+ ───────── */
{
  const { data, error } = await sb
    .from('empower_modules')
    .select('slug, published')
    .in('slug', ['space', 'agents', 'compute', 'market', 'academy', 'capital', 'enterprise', 'traffic']);
  if (error) {
    check('0011', 'empower_modules 六大赋能上架状态', false, error.message);
  } else {
    const bySlug = Object.fromEntries((data ?? []).map((r) => [r.slug, r.published]));
    const keep = ['space', 'agents', 'compute', 'market', 'academy', 'capital'];
    const dropped = ['enterprise', 'traffic'];
    const keepOk = keep.every((slug) => bySlug[slug] === true);
    const dropOk = dropped.every((slug) => bySlug[slug] === false);
    check(
      '0011',
      '六大赋能 published=true，enterprise/traffic published=false',
      keepOk && dropOk,
      keepOk && dropOk
        ? ''
        : `状态：${JSON.stringify(bySlug)}`,
    );
  }
}
{
  const { data, error } = await sb
    .from('site_stats')
    .select('key, value, suffix, label')
    .eq('key', 'courses')
    .maybeSingle();
  if (error) check('0011', 'site_stats 赋能体系为 6+', false, error.message);
  else {
    const ok = data?.value === 6 && String(data?.suffix ?? '').includes('+');
    check(
      '0011',
      'site_stats.courses = 6+ 赋能体系',
      ok,
      ok ? '' : `实际：${data?.value ?? '∅'}${data?.suffix ?? ''} ${data?.label ?? ''}`,
    );
  }
}

/* ── 0012 线索附件：leads.attachment 列 + 私有附件桶 ──────────────────────
   /apply 入驻意向表的「项目介绍资料」依赖这两样；桶必须是私有（public=false），
   且 anon 写不进去——附件属商业敏感文件，只能经后台鉴权的下载接口取回。 */
{
  const { error } = await sb.from('leads').select('attachment', { head: true });
  const ok = !error;
  check('0012', 'leads.attachment 列存在（入驻意向表「项目介绍资料」入库依赖）', ok,
    ok ? '' : `列不存在：${error?.code} ${error?.message}`);
}
{
  const bucket = 'lead-attachments';
  const got = await sb.storage.getBucket(bucket);
  if (got.error) check('0012', `私有附件桶 ${bucket} 存在`, false, got.error.message);
  else {
    check('0012', `私有附件桶 ${bucket} 存在且非公开`, got.data?.public === false,
      got.data?.public === false ? '' : `public=${got.data?.public}（必须为 false）`);

    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!anonKey) {
      check('0012', 'anon 无法写入附件桶', false, '缺少 NEXT_PUBLIC_SUPABASE_ANON_KEY，无法验证');
    } else {
      // 用 anon key 模拟公网访客，真写一个探针文件，必须被拒。
      // （不能拿「列举返回空」当证据：私有桶对 anon 是静默过滤，空桶同样返回空数组。）
      const anon = createClient(url, anonKey, { auth: { persistSession: false } });
      const probePath = `__probe__/check-${Date.now()}.txt`;
      const probe = await anon.storage.from(bucket).upload(probePath, new Uint8Array([0x5f]), {
        contentType: 'text/plain',
      });
      if (!probe.error) await sb.storage.from(bucket).remove([probePath]);
      check('0012', 'anon 无法写入附件桶（附件桶不对外放开）', !!probe.error,
        probe.error ? '' : 'anon 竟然写入了探针文件（已清理）——请检查 storage.objects 上的通配策略！');
    }
  }
}

/* ── 汇总 ─────────────────────────────────────────────────────────────── */
console.log('\n迁移执行状态核验结果');
console.log('─'.repeat(72));
let fail = 0;
for (const r of results) {
  const mark = r.ok ? '✔' : '✗';
  if (!r.ok) fail++;
  console.log(`${mark} ${r.id}  ${r.desc}${r.detail ? `  — ${r.detail}` : ''}`);
}
console.log('─'.repeat(72));
console.log(fail === 0 ? '全部迁移均已生效。' : `有 ${fail} 项未生效（见上表 ✗）。`);
process.exit(fail === 0 ? 0 : 1);

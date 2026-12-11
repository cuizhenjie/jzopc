#!/usr/bin/env node
/**
 * 创建线索附件的私有存储桶（/apply 入驻意向表「项目介绍资料」）。
 *
 * 迁移 supabase/migrations/0012_leads_attachment.sql 里也会建这个桶；但执行迁移的角色
 * 未必有权限直写 storage.buckets（本项目的托管库就不通过 PostgREST 暴露 storage schema）。
 * 这条路走 Storage API + service_role，不依赖 SQL 权限。两条路建出来的是同一个桶，
 * 先后顺序无所谓，都幂等。
 *
 * 安全口径（与迁移一致，别在这里放宽）：
 *   - public=false：附件属商业敏感文件，只能经后台鉴权的下载接口取回；
 *   - file_size_limit=20MB：应用层校验之外的第二道闸；
 *   - 不建任何 anon / authenticated 策略。
 *
 * 用法：
 *   node scripts/create-attachment-bucket.mjs
 *
 * 已存在时只做「兜底」：公开的改成私有、缺大小上限的补上，其它属性不动。
 * 自检：建完用 anon 身份试写一个探针，必须被拒；万一写进去了立刻删掉并以非零退出。
 */
import './lib/load-env.mjs';
import { createClient } from '@supabase/supabase-js';

const BUCKET = 'lead-attachments';
const SIZE_LIMIT = 20 * 1024 * 1024;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (!url || !serviceKey) {
  console.error('✗ 缺少 NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY（检查 .env.local）');
  process.exit(2);
}
const sb = createClient(url, serviceKey, { auth: { persistSession: false } });

/* ── 1. 建桶 / 兜底 ─────────────────────────────────────────────────────── */
const existing = await sb.storage.getBucket(BUCKET);
if (!existing.error && existing.data) {
  const fixes = [];
  if (existing.data.public !== false) fixes.push('public → false');
  if (!existing.data.file_size_limit) fixes.push('file_size_limit → 20MB');
  if (fixes.length) {
    const { error } = await sb.storage.updateBucket(BUCKET, {
      ...(existing.data.public !== false ? { public: false } : {}),
      ...(!existing.data.file_size_limit ? { fileSizeLimit: SIZE_LIMIT } : {}),
    });
    if (error) {
      console.error(`✗ 桶 ${BUCKET} 已存在但兜底失败：${error.message}`);
      process.exit(1);
    }
    console.log(`✔ 桶 ${BUCKET} 已存在，已兜底修正：${fixes.join('、')}`);
  } else {
    console.log(`✔ 桶 ${BUCKET} 已存在且配置正确，无需改动`);
  }
} else {
  const created = await sb.storage.createBucket(BUCKET, { public: false, fileSizeLimit: SIZE_LIMIT });
  if (created.error) {
    console.error(`✗ 创建桶 ${BUCKET} 失败：${created.error.message}`);
    process.exit(1);
  }
  console.log(`✔ 已创建私有桶 ${BUCKET}（public=false，单文件上限 20MB）`);
}

/* ── 2. 自检：私有 + anon 写不进去 ──────────────────────────────────────── */
const after = await sb.storage.getBucket(BUCKET);
const isPrivate = !after.error && after.data?.public === false;
console.log(`${isPrivate ? '✔' : '✗'} 桶为私有（public=false）`);
if (!isPrivate) process.exit(1);

if (!anonKey) {
  console.warn('！ 缺少 NEXT_PUBLIC_SUPABASE_ANON_KEY，跳过「anon 写入被拒」自检');
  process.exit(0);
}
const anon = createClient(url, anonKey, { auth: { persistSession: false } });
const probePath = `__probe__/anon-${Date.now()}.txt`;
const probe = await anon.storage.from(BUCKET).upload(probePath, new Uint8Array([0x5f]), {
  contentType: 'text/plain',
});
if (probe.error) {
  console.log(`✔ 自检通过：anon 无法写入附件桶（${probe.error.statusCode ?? ''} ${probe.error.message}）`);
  process.exit(0);
}
// 竟然写进去了：立刻用 service_role 清掉，并以失败退出——桶策略过宽，必须人工处理
await sb.storage.from(BUCKET).remove([probePath]);
console.error('✗ 自检失败：anon 竟然能写入附件桶（探针已清理）——请检查 storage.objects 上是否有通配的 anon 策略');
process.exit(1);

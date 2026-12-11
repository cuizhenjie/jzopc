#!/usr/bin/env node
/**
 * 清理线索附件的孤儿文件（/apply 入驻意向表「项目介绍资料」）。
 *
 * 附件是「选文件即上传、提交表单才认领」两步走的：访客选了文件却没提交表单
 * （关页面 / 换文件 / 提交失败后放弃），私有桶里就留下一个没有任何线索引用的文件。
 * 这个脚本把它们找出来删掉。
 *
 * 什么叫孤儿（三条同时成立才删，缺一不可）：
 *   1. 桶 `lead-attachments` 的 attachments/ 前缀下的对象；
 *   2. leads.attachment 里没有任何一条线索引用它（记录哪怕形态不合法，只要带着这个 key 也算引用）；
 *   3. 上传时间早于阈值（默认 24 小时）。
 *      —— 上传票据有效期 6 小时，访客完全可能「上午传了文件、下午才提交」，
 *         阈值必须远大于票据有效期（脚本强制不小于 12 小时），否则会删掉人家马上要提交的附件。
 *
 * 处处保守（宁可漏删，不可误删）：
 *   - 默认**试运行**，只打印会删什么；真删必须显式带 --apply；
 *   - 对象的上传时间缺失 / 解析不了 → 不删；
 *   - 读取线索引用或列举对象时出错 → 整体中止，一个文件都不删
 *     （引用读不全时，「没人引用」这个判断本身就不可信）。
 *
 * 用法：
 *   node scripts/cleanup-lead-attachments.mjs                      # 试运行（默认）
 *   node scripts/cleanup-lead-attachments.mjs --apply               # 真删
 *   node scripts/cleanup-lead-attachments.mjs --apply --older-than 48h
 *
 * 退出码：0 = 正常完成（含「没有可清理的文件」）；1 = 中途出错或部分删除失败；2 = 参数 / 配置错误。
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const LEAD_ATTACHMENT_BUCKET = 'lead-attachments';
/** 对象 key 的固定前缀（与 src/lib/lead/attachment-storage.ts 的 buildAttachmentKey 一致）。 */
export const LEAD_ATTACHMENT_PREFIX = 'attachments/';
/** 默认阈值：24 小时（票据有效期 6 小时的 4 倍）。 */
export const DEFAULT_MIN_AGE_MS = 24 * 60 * 60 * 1000;
/**
 * 允许的最小阈值：12 小时——票据有效期（6 小时）的两倍。
 * 阈值恰好等于票据有效期是不够的：应用服务器与对象存储的时钟会有偏差，
 * 没有余量就可能删掉票据仍有效、访客马上要提交的附件。
 */
export const MIN_ALLOWED_AGE_MS = 12 * 60 * 60 * 1000;
const PAGE_SIZE = 1000;
const DELETE_BATCH = 100;

/** `'48h'` / `'30m'` / `'7d'` / 裸数字（小时）→ 毫秒；不合法返回 null。 */
export function parseDuration(text) {
  const match = typeof text === 'string' ? text.trim().match(/^(\d+(?:\.\d+)?)([hmd]?)$/) : null;
  if (!match) return null;
  const value = Number(match[1]);
  const unit = { '': 60 * 60 * 1000, h: 60 * 60 * 1000, m: 60 * 1000, d: 24 * 60 * 60 * 1000 }[match[2]];
  const ms = value * unit;
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null;
}

/**
 * 从线索行里收集「被引用的对象 key」。
 * 只要 attachment.key 是字符串就计入——记录哪怕其它字段坏了，也说明有线索指着这个文件。
 */
export function collectReferencedKeys(rows) {
  const keys = new Set();
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = row && row.attachment && row.attachment.key;
    if (typeof key === 'string' && key) keys.add(key);
  }
  return keys;
}

/**
 * 挑出可删的孤儿。
 * @param objects 对象列表：[{ key, createdAt }]（createdAt 为 ISO 时间；缺失按「不删」处理）
 * @param referencedKeys 被线索引用的 key 集合
 * @returns {{ orphans: string[], kept: { referenced: number, tooYoung: number, unknownAge: number } }}
 */
export function selectOrphanAttachments(objects, referencedKeys, { now = Date.now(), minAgeMs = DEFAULT_MIN_AGE_MS } = {}) {
  const referenced = referencedKeys instanceof Set ? referencedKeys : new Set(referencedKeys ?? []);
  const orphans = [];
  const kept = { referenced: 0, tooYoung: 0, unknownAge: 0 };
  for (const object of Array.isArray(objects) ? objects : []) {
    if (!object || typeof object.key !== 'string' || !object.key) continue;
    if (referenced.has(object.key)) {
      kept.referenced += 1;
      continue;
    }
    const age = typeof object.createdAt === 'string' ? now - Date.parse(object.createdAt) : Number.NaN;
    // 时间缺失 / 解析不了 / 来自未来：一律不删
    if (!Number.isFinite(age) || age < 0) {
      kept.unknownAge += 1;
      continue;
    }
    if (age < minAgeMs) {
      kept.tooYoung += 1;
      continue;
    }
    orphans.push(object.key);
  }
  return { orphans, kept };
}

/** 读出全部带附件的线索行（分页读完为止）。任何一页出错都抛出——调用方据此整体中止。 */
export async function fetchLeadsWithAttachments(sb) {
  const rows = [];
  for (let page = 0; page < 200; page += 1) {
    const from = page * PAGE_SIZE;
    const { data, error } = await sb
      .from('leads')
      .select('id, attachment')
      .not('attachment', 'is', null)
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`读取线索附件引用失败（第 ${page + 1} 页）：${error.message}`);
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE_SIZE) return rows;
  }
  throw new Error('线索附件引用超过 20 万行，分页上限保护性中止');
}

/** 列出附件前缀下的全部对象 [{ key, createdAt }]。任何一层出错都抛出。 */
export async function fetchAttachmentObjects(sb) {
  const bucket = sb.storage.from(LEAD_ATTACHMENT_BUCKET);
  const list = async (prefix) => {
    const out = [];
    for (let offset = 0; offset < 100000; offset += PAGE_SIZE) {
      const { data, error } = await bucket.list(prefix, { limit: PAGE_SIZE, offset, sortBy: { column: 'name', order: 'asc' } });
      if (error) throw new Error(`列举附件对象失败（${prefix || '根目录'}）：${error.message}`);
      out.push(...(data ?? []));
      if ((data ?? []).length < PAGE_SIZE) return out;
    }
    throw new Error(`列举附件对象超过上限（${prefix}）`);
  };

  const objects = [];
  for (const year of await list(LEAD_ATTACHMENT_PREFIX)) {
    for (const month of await list(`${LEAD_ATTACHMENT_PREFIX}${year.name}/`)) {
      for (const file of await list(`${LEAD_ATTACHMENT_PREFIX}${year.name}/${month.name}/`)) {
        // 只有带 id 的才是文件；文件夹条目没有 id
        if (!file.id) continue;
        objects.push({ key: `${LEAD_ATTACHMENT_PREFIX}${year.name}/${month.name}/${file.name}`, createdAt: file.created_at });
      }
    }
  }
  return objects;
}

async function main() {
  const argv = process.argv.slice(2);
  const apply = argv.includes('--apply');
  const olderIndex = argv.indexOf('--older-than');
  const minAgeMs = olderIndex >= 0 ? parseDuration(argv[olderIndex + 1]) : DEFAULT_MIN_AGE_MS;
  if (minAgeMs === null) {
    console.error('✗ --older-than 取值不合法（示例：48h / 30m / 7d / 12）');
    process.exit(2);
  }
  if (minAgeMs < MIN_ALLOWED_AGE_MS) {
    console.error(`✗ --older-than 不能小于 12 小时：上传票据有效期 6 小时，访客可能上午传文件、下午才提交表单，阈值要留足余量`);
    process.exit(2);
  }

  await import('./lib/load-env.mjs');
  const { createClient } = await import('@supabase/supabase-js');
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    console.error('✗ 缺少 NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY（检查 .env.local）');
    process.exit(2);
  }
  const sb = createClient(url, serviceKey, { auth: { persistSession: false } });

  const hours = (minAgeMs / 3600000).toFixed(minAgeMs % 3600000 ? 1 : 0);
  console.log(`${apply ? '【真删】' : '【试运行】'}桶 ${LEAD_ATTACHMENT_BUCKET} · 阈值：上传超过 ${hours} 小时且无线索引用\n`);

  let objects;
  let referenced;
  try {
    referenced = collectReferencedKeys(await fetchLeadsWithAttachments(sb));
    objects = await fetchAttachmentObjects(sb);
  } catch (error) {
    console.error(`✗ ${error.message}\n  → 中止，没有删除任何文件`);
    process.exit(1);
  }

  const { orphans, kept } = selectOrphanAttachments(objects, referenced, { minAgeMs });
  console.log(`对象总数 ${objects.length}：被线索引用 ${kept.referenced}，年龄不够暂不处理 ${kept.tooYoung}，上传时间异常不处理 ${kept.unknownAge}，孤儿 ${orphans.length}`);
  for (const key of orphans) console.log(`  ${key}`);

  if (orphans.length === 0) {
    console.log('\n没有需要清理的文件。');
    return;
  }
  if (!apply) {
    console.log('\n以上为试运行结果；确认无误后加 --apply 才会真正删除。');
    return;
  }

  let deleted = 0;
  let failed = 0;
  for (let index = 0; index < orphans.length; index += DELETE_BATCH) {
    const batch = orphans.slice(index, index + DELETE_BATCH);
    const { error } = await sb.storage.from(LEAD_ATTACHMENT_BUCKET).remove(batch);
    if (error) {
      failed += batch.length;
      console.error(`✗ 删除失败（${batch[0]} 等 ${batch.length} 个）：${error.message}`);
    } else {
      deleted += batch.length;
    }
  }
  console.log(`\n已删除 ${deleted} 个孤儿文件${failed ? `，${failed} 个删除失败（可重跑）` : ''}。`);
  if (failed) process.exit(1);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) await main();

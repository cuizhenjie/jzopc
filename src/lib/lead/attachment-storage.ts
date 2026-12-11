import { randomUUID } from 'node:crypto';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { LEAD_ATTACHMENT_RULES, type LeadAttachmentExt } from './attachment';

/**
 * 线索附件的对象存储（服务端专用，全部走 service_role 的 Storage API）。
 *
 * 为什么走服务端中转、而不是浏览器直传对象存储：
 *   - 附件桶是**私有**的（项目介绍资料属商业敏感文件，不能像 weboss 那样公开读），
 *     匿名访客手里没有任何能直接写它的凭据；
 *   - 文件经本服务，才能在落桶前把大小、文件头、类型逐项验死（预签名直传约束不了
 *     实际 PUT 上去的字节数）；
 *   - 不依赖 S3_* 那组可选配置与浏览器到对象存储端点的跨域放行——只要线索能落库，
 *     这里就一定能用（同一地址、同一把 service_role 密钥）。
 */

/** 附件桶 id（与 supabase/migrations/0012_leads_attachment.sql 建的桶一致）。 */
export const LEAD_ATTACHMENT_BUCKET_ID = 'lead-attachments';

const BUCKET_NAME_RE = /^[a-z0-9][a-z0-9_-]{1,62}$/;

/** 桶名可用环境变量 LEAD_ATTACHMENT_BUCKET 覆盖（仅供隔离测试 / 预发环境指向另一个私有桶）。 */
function bucketName(): string {
  const override = process.env.LEAD_ATTACHMENT_BUCKET?.trim() ?? '';
  return override && BUCKET_NAME_RE.test(override) ? override : LEAD_ATTACHMENT_BUCKET_ID;
}

function storageBucket() {
  // 没有 service_role 时 getSupabaseAdmin 会回落到 anon key——私有桶对它不可写，
  // 也没有签票据的密钥，这里直接判定「上传功能未开通」。
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const sb = getSupabaseAdmin();
  return sb ? sb.storage.from(bucketName()) : null;
}

/** 上传功能是否可用（service_role 已配置）。前台据此决定字段是可用还是提示「暂未开通」。 */
export function attachmentUploadAvailable(): boolean {
  return storageBucket() !== null;
}

/**
 * 生成对象 key：`attachments/<yyyy>/<mm>/<uuid>.<ext>`。
 * 文件名不进 key（用户输入不参与存储路径），UUID 由服务端生成、不可能碰撞或被猜测；
 * 按月分目录，孤儿清理脚本可以按前缀分批列举。
 */
export function buildAttachmentKey(ext: LeadAttachmentExt, now = new Date()): string {
  const yyyy = String(now.getUTCFullYear()).padStart(4, '0');
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `attachments/${yyyy}/${mm}/${randomUUID()}.${ext}`;
}

/** 把已校验的文件写入私有桶。成功返回 true；任何失败都只记日志、返回 false。 */
export async function storeLeadAttachment(
  key: string,
  bytes: Uint8Array<ArrayBuffer>,
  ext: LeadAttachmentExt,
): Promise<boolean> {
  const bucket = storageBucket();
  if (!bucket) return false;
  const contentType = LEAD_ATTACHMENT_RULES[ext].mime;
  const { error } = await bucket.upload(key, new Blob([bytes], { type: contentType }), {
    contentType,
    cacheControl: '0',
    upsert: false,
  });
  if (error) {
    console.error('[lead:attachment-store-failed]', error.message);
    return false;
  }
  return true;
}

/**
 * 读取附件内容（后台下载用）。对象不存在 / 读取失败 / 功能未配置 → null。
 * 直接返回对象存储给的 Blob（≤20MB，整块在内存里），由下载接口原样回给浏览器。
 */
export async function loadLeadAttachment(key: string): Promise<Blob | null> {
  const bucket = storageBucket();
  if (!bucket) return null;
  const { data, error } = await bucket.download(key);
  if (error || !data) {
    console.error('[lead:attachment-load-failed]', error?.message ?? 'empty body');
    return null;
  }
  return data;
}

/** 删除附件（线索被删除时连带清理）。返回实际删掉的对象数；失败只记日志，不向上抛。 */
export async function deleteLeadAttachments(keys: string[]): Promise<number> {
  const bucket = storageBucket();
  if (!bucket || keys.length === 0) return 0;
  const { data, error } = await bucket.remove(keys);
  if (error) {
    console.error('[lead:attachment-remove-failed]', error.message);
    return 0;
  }
  return Array.isArray(data) ? data.length : 0;
}

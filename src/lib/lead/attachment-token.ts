import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { LEAD_ATTACHMENT_TOKEN_MAX_LENGTH, parseLeadAttachment } from './attachment';

/**
 * 线索附件的上传票据（服务端专用，node:crypto）。
 *
 * 上传与入库是两步：选文件后先传到私有桶（POST /api/leads/attachments），
 * 提交表单时只带一张票据（POST /api/leads 的 attachmentToken），服务端凭票据取回
 * 已上传对象的 key 与元数据再落库。票据把「对象 key / 原始文件名 / 大小 / Content-Type /
 * 有效期」签在一起，因此：
 *   - 客户端改不了文件名与大小（元数据只从验过签的票据里取，不信请求体）；
 *   - 没经过上传接口的 key 挂不到线索上（票据只能由本模块签发）；
 *   - 表单页面开很久再提交 → 票据过期 → 拒绝入库并提示重新上传，而不是挂一个
 *     可能已被清理的孤儿文件。
 */

/** 票据版本前缀（换签名算法 / 载荷结构时递增，旧票据自然失效）。 */
const TOKEN_VERSION = 'la1';

/** 票据有效期：6 小时（足够填完一张表；孤儿清理阈值为 24 小时，一定晚于票据过期）。 */
export const ATTACHMENT_TOKEN_TTL_MS = 6 * 60 * 60 * 1000;

/** 上传接口验签通过后交给入库方的声明。 */
export type LeadAttachmentClaim = {
  key: string;
  name: string;
  size: number;
  contentType: string;
};

/** 票据载荷（字段名取短，减小体积）。 */
type TokenPayload = { k: string; n: string; s: number; t: string; e: number };

/**
 * 签名密钥：从既有服务端密钥派生（零新增配置），与后台会话密钥用不同的域分隔串，
 * 两类 token 不能互相冒用。
 *
 * 没有 service_role 密钥时返回 null：私有桶本来也写不进去，上传功能整体关闭；
 * 绝不退化成「用公开的 anon key 签名」——那等于任何人都能自签票据。
 */
function tokenSecret(): Buffer | null {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  if (!serviceKey) return null;
  const material = ['jz-lead-attachment-v1', serviceKey, process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''].join('|');
  return createHash('sha256').update(material).digest();
}

/** 对载荷计算版本化 HMAC 签名（base64url）。 */
function signPayload(secret: Buffer, payloadB64: string): string {
  return createHmac('sha256', secret).update([TOKEN_VERSION, payloadB64].join('.')).digest().toString('base64url');
}

/** 签发票据：`la1.<payloadB64url>.<sigB64url>`；密钥不可用时返回 null（上传功能关闭）。 */
export function signAttachmentToken(claim: LeadAttachmentClaim, now = Date.now()): string | null {
  const secret = tokenSecret();
  if (!secret) return null;
  const payload: TokenPayload = {
    k: claim.key,
    n: claim.name,
    s: claim.size,
    t: claim.contentType,
    e: now + ATTACHMENT_TOKEN_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return [TOKEN_VERSION, payloadB64, signPayload(secret, payloadB64)].join('.');
}

/**
 * 验证票据：签名不符 / 过期 / 格式或载荷不合法 → null（不抛错，调用方给「附件已失效」提示）。
 * 常量时间比较签名，防时序侧信道。
 */
export function verifyAttachmentToken(token: unknown, now = Date.now()): LeadAttachmentClaim | null {
  if (typeof token !== 'string' || token.length === 0 || token.length > LEAD_ATTACHMENT_TOKEN_MAX_LENGTH) {
    return null;
  }
  const secret = tokenSecret();
  if (!secret) return null;

  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) return null;
  const payloadB64 = parts[1];
  if (!/^[A-Za-z0-9_-]+$/.test(payloadB64)) return null;

  const sig = Buffer.from(parts[2], 'base64url');
  const expected = Buffer.from(signPayload(secret, payloadB64), 'base64url');
  if (sig.length === 0 || sig.length !== expected.length || !timingSafeEqual(sig, expected)) return null;

  let payload: TokenPayload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as TokenPayload;
  } catch {
    return null;
  }
  if (typeof payload.e !== 'number' || !Number.isFinite(payload.e) || payload.e <= now) return null;

  // 载荷里的元数据按入库记录的同一套规则再过一遍（key 形态 / 大小上限 / Content-Type 白名单）
  const record = parseLeadAttachment({
    key: payload.k,
    name: payload.n,
    size: payload.s,
    contentType: payload.t,
  });
  if (!record) return null;
  return record;
}

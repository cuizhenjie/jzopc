import { NextResponse } from 'next/server';
import { LEAD_ATTACHMENT_RULES } from '@/lib/lead/attachment';
import {
  attachmentUploadAvailable,
  buildAttachmentKey,
  deleteLeadAttachments,
  storeLeadAttachment,
} from '@/lib/lead/attachment-storage';
import {
  ATTACHMENT_RATE_LIMITED_MESSAGE,
  attachmentRateLimited,
  drainRequestBody,
  readAttachmentUpload,
} from '@/lib/lead/attachment-upload';
import { signAttachmentToken } from '@/lib/lead/attachment-token';

/**
 * 入驻意向表「项目介绍资料」的上传接口（匿名可调）。
 *
 * POST /api/leads/attachments
 *   body: multipart/form-data，文件放 `file` 字段
 *   → { ok, token, name, size, contentType }
 *
 * 选文件后立即上传到**私有**桶（lead-attachments，见迁移 0012），返回一张带签名的票据；
 * 提交入驻意向表时把票据作为 attachmentToken 带给 POST /api/leads，服务端验签后把
 * 附件记录写进 leads.attachment。文件本身永远不公开，只能由后台鉴权的下载接口取回。
 *
 * 防线（由外到内）：跨站拒绝 → 功能开关（service_role）→ 限流 → 请求体上限 →
 * 扩展名 / 大小 / 文件头校验 → 入桶 → 签票据。
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 上传功能未开通时给访客的口径：字段是选填，明确告知「可以先提交」。 */
const ATTACHMENT_UNAVAILABLE_MESSAGE = '附件上传暂未开通，请先提交表单，资料可在沟通时补充。';

export async function POST(req: Request) {
  // 其它站点的页面发起的跨站上传一律不接（浏览器都会带 Sec-Fetch-Site；
  // 脚本直连伪造不了浏览器身份，但也没有「借访客浏览器刷量」的问题，交给下面的限流兜）
  if (req.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({ ok: false, message: '不接受跨站上传' }, { status: 403 });
  }

  if (!attachmentUploadAvailable()) {
    return NextResponse.json({ ok: false, message: ATTACHMENT_UNAVAILABLE_MESSAGE }, { status: 503 });
  }

  // 限流在读请求体之前：被限流的请求不解析任何文件内容。
  // 但客户端往往已经在上传了——把已在发送的字节丢掉再回包，它才能读到下面的原因
  // （否则多半只看到「连接被重置」）。丢弃有上限与超时，见 drainRequestBody。
  if (attachmentRateLimited(req)) {
    await drainRequestBody(req);
    return NextResponse.json({ ok: false, message: ATTACHMENT_RATE_LIMITED_MESSAGE }, { status: 429 });
  }

  const upload = await readAttachmentUpload(req);
  if (!upload.ok) {
    // 按 content-length 判出的超限还没碰请求体：同样先丢掉再回 413
    if (upload.status === 413) await drainRequestBody(req);
    return NextResponse.json({ ok: false, message: upload.message }, { status: upload.status });
  }

  const key = buildAttachmentKey(upload.ext);
  // readAttachmentUpload 故意只交回 Blob（不把整文件再拷成 Uint8Array）；入桶前才读一次字节。
  const bytes = new Uint8Array(await upload.file.arrayBuffer());
  if (!(await storeLeadAttachment(key, bytes, upload.ext))) {
    return NextResponse.json({ ok: false, message: '上传失败，请稍后重试。' }, { status: 500 });
  }

  const contentType = LEAD_ATTACHMENT_RULES[upload.ext].mime;
  const token = signAttachmentToken({ key, name: upload.name, size: bytes.byteLength, contentType });
  if (!token) {
    // 签不出票据的文件挂在桶里只会变成没人认领的孤儿，立即回收
    void deleteLeadAttachments([key]);
    return NextResponse.json({ ok: false, message: '上传失败，请稍后重试。' }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    token,
    name: upload.name,
    size: bytes.byteLength,
    contentType,
  });
}

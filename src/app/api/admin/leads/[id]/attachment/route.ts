import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { rejectIfUnauthedApi } from '@/lib/admin/auth';
import { attachmentContentDisposition, parseLeadAttachment } from '@/lib/lead/attachment';
import { loadLeadAttachment } from '@/lib/lead/attachment-storage';

/**
 * 后台下载线索附件（/apply 入驻意向表的「项目介绍资料」）。
 *
 * GET /api/admin/leads/[id]/attachment
 *
 * 附件桶是私有的，文件只能经这里取回：管理员会话鉴权 → 读该线索的附件记录 →
 * 校验记录 → 服务端向对象存储取文件 → 以「强制下载」回给浏览器。
 *
 * 响应头是安全边界的一部分，别改：
 *   - Content-Disposition: attachment —— 浏览器只下载、不内联渲染，
 *     附件内容哪怕被伪装成网页也不会在本站源下执行；
 *   - Content-Type: application/octet-stream + nosniff —— 不信任文件自带类型；
 *   - Cache-Control: no-store —— 商业敏感文件不落任何中间缓存。
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const jsonError = (message: string, status: number) => NextResponse.json({ ok: false, message }, { status });

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const unauthed = await rejectIfUnauthedApi(req);
  if (unauthed) return unauthed;

  const { id } = await ctx.params;
  const leadId = Number(id);
  if (!Number.isInteger(leadId) || leadId <= 0) {
    return jsonError('参数不合法', 400);
  }

  const sb = getSupabaseAdmin();
  if (!sb) {
    return jsonError('未连接数据库', 503);
  }

  const { data, error } = await sb.from('leads').select('attachment').eq('id', leadId).maybeSingle();
  if (error) {
    console.error('[admin:lead-attachment-lookup-failed]', error);
    return jsonError('读取线索失败', 500);
  }
  if (!data) {
    return jsonError('线索不存在', 404);
  }

  // 记录形态不合法 = 当作没有附件：key 不合法时绝不能拿去对象存储取东西
  const record = parseLeadAttachment(data.attachment);
  if (!record) {
    return jsonError('该线索没有附件', 404);
  }

  const file = await loadLeadAttachment(record.key);
  if (!file) {
    return jsonError('附件不存在或已被清理', 404);
  }

  return new NextResponse(file, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(file.size),
      'Content-Disposition': attachmentContentDisposition(record.name),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}

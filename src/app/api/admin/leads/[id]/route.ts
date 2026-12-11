import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { rejectIfUnauthedApi } from '@/lib/admin/auth';
import { LEAD_STATUSES, leadStatusLabels } from '@/lib/admin/data';
import { parseLeadAttachment } from '@/lib/lead/attachment';
import { deleteLeadAttachments } from '@/lib/lead/attachment-storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const allowedStatus = new Set<string>(LEAD_STATUSES);

/** 更新线索（状态 / 备注）。note 与 status 至少传一个。 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const unauthed = await rejectIfUnauthedApi(req);
  if (unauthed) return unauthed;

  const { id } = await ctx.params;
  const leadId = Number(id);
  if (!Number.isInteger(leadId) || leadId <= 0) {
    return NextResponse.json({ ok: false, message: '参数不合法' }, { status: 400 });
  }

  let body: { status?: unknown; note?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: '请求格式错误' }, { status: 400 });
  }

  const patch: Record<string, unknown> = {};

  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !allowedStatus.has(body.status)) {
      return NextResponse.json(
        { ok: false, message: `状态不合法，可选：${Object.values(leadStatusLabels).join('/')}` },
        { status: 400 },
      );
    }
    patch.status = body.status;
  }

  if (body.note !== undefined) {
    if (typeof body.note !== 'string' || body.note.length > 2000) {
      return NextResponse.json({ ok: false, message: '备注需为不超过 2000 字的文本' }, { status: 400 });
    }
    patch.note = body.note.trim() || null;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ ok: false, message: '没有要更新的字段' }, { status: 400 });
  }

  const sb = getSupabaseAdmin();
  if (!sb) {
    return NextResponse.json({ ok: false, message: '未连接数据库' }, { status: 503 });
  }

  const { error } = await sb.from('leads').update(patch).eq('id', leadId);
  if (error) {
    console.error('[admin:lead-update-failed]', error);
    return NextResponse.json({ ok: false, message: '更新失败' }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}

/**
 * 是否还有**其它**线索引用着同一个附件对象。
 *
 * 同一张上传票据可以被用在多条线索上（票据 6 小时内有效，提交时只验签），
 * 所以「删一条线索」不等于「这个文件没人用了」。
 * 查询出错按「仍被引用」处理：宁可留下一个孤儿文件（清理脚本会兜底），
 * 也不能删掉别的线索正在用的附件。
 */
async function attachmentStillReferenced(
  sb: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  key: string,
  excludeLeadId: number,
): Promise<boolean> {
  const { count, error } = await sb
    .from('leads')
    .select('id', { count: 'exact', head: true })
    .eq('attachment->>key', key)
    .neq('id', excludeLeadId);
  if (error) {
    console.error('[admin:lead-attachment-refs-failed]', error);
    return true;
  }
  return (count ?? 1) > 0;
}

/**
 * 删除线索（误提交 / 垃圾数据清理，前端有二次确认）。
 * 带附件的线索会连带删除私有桶里的文件——但仅当没有别的线索还在引用它时
 * （同一张票据可能被用在多条线索上），不在存储里留下孤儿、也不删掉别人在用的附件。
 */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const unauthed = await rejectIfUnauthedApi(req);
  if (unauthed) return unauthed;

  const { id } = await ctx.params;
  const leadId = Number(id);
  if (!Number.isInteger(leadId) || leadId <= 0) {
    return NextResponse.json({ ok: false, message: '参数不合法' }, { status: 400 });
  }

  const sb = getSupabaseAdmin();
  if (!sb) {
    return NextResponse.json({ ok: false, message: '未连接数据库' }, { status: 503 });
  }

  // 先取附件记录：行删掉之后就没有地方能找回对应文件的 key 了。
  // 同时确认没有别的线索引用同一个文件（同一张票据可能被用在多条线索上）。
  // 检查与删文件之间理论上仍有极小的竞态窗口（同一张票据恰在此刻被另一条线索使用）：
  // 票据只有上传者本人持有、6 小时即失效，实际可忽略，不为此加锁。
  const { data: existing, error: lookupError } = await sb
    .from('leads')
    .select('attachment')
    .eq('id', leadId)
    .maybeSingle();
  if (lookupError) {
    console.error('[admin:lead-delete-lookup-failed]', lookupError);
    return NextResponse.json({ ok: false, message: '删除失败' }, { status: 500 });
  }
  const attachment = parseLeadAttachment(existing?.attachment);
  const shared = attachment ? await attachmentStillReferenced(sb, attachment.key, leadId) : false;

  const { error } = await sb.from('leads').delete().eq('id', leadId);
  if (error) {
    console.error('[admin:lead-delete-failed]', error);
    return NextResponse.json({ ok: false, message: '删除失败' }, { status: 500 });
  }

  // 文件删除失败不算线索删除失败（记录已删，残留文件由清理脚本兜底）；
  // 还有别的线索在用这个文件时不动它。
  if (attachment && !shared) await deleteLeadAttachments([attachment.key]);

  return NextResponse.json({ ok: true });
}

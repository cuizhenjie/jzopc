-- 集智 AI OPC 社区 · 线索附件（/apply 入驻意向表「项目介绍资料」）
--
-- 背景（2026-11-24 需求）：入驻意向表在「项目一句话简介」下新增选填的
-- 「项目介绍资料」文件字段（PDF / PPT / PPTX / DOC / DOCX / XLS / XLSX / ZIP，
-- 单文件 ≤20MB），后台线索详情可下载。
--
-- 本迁移做两件事：
--
-- 1. leads 新增 attachment 列（jsonb，可空）：保存已上传附件的对象 key 与展示
--    元数据（结构见 src/lib/lead/attachment.ts 的 LeadAttachmentRecord）。
--    选填字段——未附文件的线索为 null，旧行与旧代码都不受影响。
--
-- 2. 建一个**私有**存储桶 lead-attachments 存放附件原文件。
--    ⚠️ 不能复用现有 weboss 桶：它是公开读的，而项目介绍资料（BP / 财务数据）
--    属于商业敏感文件。附件只能经后台鉴权的下载接口取回
--    （GET /api/admin/leads/[id]/attachment），桶本身不开放公开读、不建任何
--    anon / authenticated 策略，只有 service_role 可读写。
--    桶级 file_size_limit = 20MB，是应用层校验之外的第二道闸。
--    执行迁移的角色未必有权限直写 storage.buckets：没权限时不让迁移失败，
--    只提示改走 Storage API——`node scripts/create-attachment-bucket.mjs`。
--    两条路建出来的是同一个桶，先后顺序无所谓，都幂等。

alter table leads add column if not exists attachment jsonb;

comment on column leads.attachment is
  '线索附件（/apply 入驻意向表「项目介绍资料」）：{key,name,size,contentType}；选填，未附文件为 null。';

do $$
begin
  -- 非 Supabase 环境（如 scripts/db-smoke.mjs 起的一次性 PG）没有 storage schema：
  -- 跳过建桶，列变更照常生效。
  if to_regclass('storage.buckets') is null then
    raise notice '[skip] storage.buckets 不存在（非 Supabase 环境）：跳过创建附件桶';
    return;
  end if;

  begin
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('lead-attachments', 'lead-attachments', false, 20971520)
    on conflict (id) do update
      -- 幂等重跑时只兜住「必须是私有桶」这一条，不覆盖其它人工调整
      set public = false;
  exception
    when insufficient_privilege then
      raise notice '[manual] 当前角色无权写 storage.buckets：请改用 `node scripts/create-attachment-bucket.mjs` 创建私有附件桶 lead-attachments';
  end;
end $$;

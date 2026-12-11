/**
 * 线索附件（/apply 入驻意向表「项目介绍资料」）的契约测试。
 *
 * 2026-11-24 需求：入驻意向表在「项目一句话简介」下新增选填的附件字段，
 * 支持 PDF / PPT / PPTX / DOC / DOCX / XLS / XLSX / ZIP，单文件 ≤20MB，后台可下载。
 *
 * 全链路与各段守的东西：
 *   前台选文件 → 预检（格式 / 大小）
 *   → POST /api/leads/attachments（限流 → 请求体上限 → 扩展名 / 大小 / 文件头）→ 私有桶 → 签发票据
 *   → POST /api/leads 带 attachmentToken（验签 → 写 leads.attachment）
 *   → GET /api/admin/leads/[id]/attachment（管理员鉴权 → 强制下载）
 *
 * 本文件不连库、不连对象存储：纯函数直接测；涉及存储 / 路由的部分用构造的 Request、
 * 假 XHR 与源码契约断言。真实对象存储的行为由端到端验证覆盖（不在单测里碰真库）。
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LEAD_ATTACHMENT_ACCEPT,
  LEAD_ATTACHMENT_EXTS,
  LEAD_ATTACHMENT_HINT,
  LEAD_ATTACHMENT_MAX_BYTES,
  LEAD_ATTACHMENT_MESSAGES,
  LEAD_ATTACHMENT_RULES,
  LEAD_ATTACHMENT_TOKEN_MAX_LENGTH,
  attachmentContentDisposition,
  attachmentDisplayName,
  attachmentExtOf,
  formatAttachmentSize,
  leadAttachmentError,
  parseLeadAttachment,
  sanitizeAttachmentName,
  sniffAttachmentFamily,
} from '@/lib/lead/attachment';
import {
  ATTACHMENT_TOKEN_TTL_MS,
  signAttachmentToken,
  verifyAttachmentToken,
} from '@/lib/lead/attachment-token';
import {
  ATTACHMENT_RATE_GLOBAL_MAX,
  ATTACHMENT_RATE_LIMITED_MESSAGE,
  attachmentRateLimited,
  drainRequestBody,
  readAttachmentUpload,
} from '@/lib/lead/attachment-upload';
import { LEAD_ATTACHMENT_BUCKET_ID, buildAttachmentKey } from '@/lib/lead/attachment-storage';
import { leadSchema } from '@/lib/lead/schema';
import {
  APPLY_ATTACHMENT_LINE_PREFIX,
  buildApplyLeadPayload,
  type ApplyFormValues,
} from '@/lib/opc/form-payload';
import {
  LEAD_ATTACHMENT_ENDPOINT,
  LeadAttachmentAbortError,
  uploadLeadAttachment,
  type UploadXhr,
} from '@/lib/opc/lead-attachment-client';
import {
  DEFAULT_MIN_AGE_MS,
  LEAD_ATTACHMENT_BUCKET as CLEANUP_BUCKET,
  LEAD_ATTACHMENT_PREFIX,
  MIN_ALLOWED_AGE_MS,
  collectReferencedKeys,
  fetchAttachmentObjects,
  fetchLeadsWithAttachments,
  parseDuration,
  selectOrphanAttachments,
} from '../scripts/cleanup-lead-attachments.mjs';

const read = (rel: string) => readFileSync(rel, 'utf8');

/* ── 测试素材 ─────────────────────────────────────────────────────────────── */

const encoder = new TextEncoder();
/** 各家族的合法文件头 */
const PDF_HEAD = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a]); // %PDF-1.7\n
const ZIP_HEAD = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]); // PK\x03\x04
const OLE_HEAD = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]); // OLE2
const HTML_BODY = encoder.encode('<html><script>alert(1)</script></html>');
const MZ_HEAD = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]); // Windows 可执行文件

const UUID = '3f2504e0-4f89-4d6f-9a1b-2c3d4e5f6a7b';
const VALID_KEY = `attachments/2026/11/${UUID}.pdf`;

/** 一条合法的附件记录（parseLeadAttachment 的正例基线） */
const VALID_RECORD = {
  key: VALID_KEY,
  name: '项目介绍.pdf',
  size: 1024,
  contentType: 'application/pdf',
};

/** 构造一个 multipart 上传请求（与浏览器 XHR send(FormData) 同形） */
function uploadRequest(part: File | string, headers: Record<string, string> = {}): Request {
  const form = new FormData();
  form.append('file', part);
  return new Request('http://localhost/api/leads/attachments', { method: 'POST', body: form, headers });
}

const fileOf = (head: Uint8Array<ArrayBuffer>, name: string, declaredType = 'application/octet-stream') =>
  new File([head], name, { type: declaredType });

/* ── 环境变量（票据签名密钥派生自 service_role）──────────────────────────── */

const savedServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const savedSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

before(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key-A';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.example.com';
});
after(() => {
  if (savedServiceKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = savedServiceKey;
  if (savedSupabaseUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = savedSupabaseUrl;
});

/* ══ 1. 规则层（前后台共用一份口径）════════════════════════════════════════ */

describe('附件规则 · 扩展名白名单', () => {
  test('对外口径：8 种格式、accept 取值、大小上限 20MB', () => {
    assert.deepEqual(LEAD_ATTACHMENT_EXTS, ['pdf', 'ppt', 'pptx', 'doc', 'docx', 'xls', 'xlsx', 'zip']);
    assert.equal(LEAD_ATTACHMENT_ACCEPT, '.pdf,.ppt,.pptx,.doc,.docx,.xls,.xlsx,.zip');
    assert.equal(LEAD_ATTACHMENT_MAX_BYTES, 20 * 1024 * 1024);
    assert.ok(LEAD_ATTACHMENT_HINT.includes('支持格式：PDF、PPT、PPTX、DOC、DOCX、XLS、XLSX、ZIP'));
    assert.ok(LEAD_ATTACHMENT_HINT.includes('推荐上传 PDF'));
    assert.ok(LEAD_ATTACHMENT_HINT.includes('20M'));
  });

  test('attachmentExtOf：大小写不敏感；不在白名单 / 没有扩展名 / 双扩展名取最后一个', () => {
    assert.equal(attachmentExtOf('商业计划书.PDF'), 'pdf');
    assert.equal(attachmentExtOf('a.pptx'), 'pptx');
    assert.equal(attachmentExtOf('a.exe'), null);
    assert.equal(attachmentExtOf('noext'), null);
    assert.equal(attachmentExtOf('trailing.'), null);
    // 可执行文件改名成 pdf 伪装不了：扩展名取最后一段
    assert.equal(attachmentExtOf('x.pdf.exe'), null);
    assert.equal(attachmentExtOf('x.pdf '), null);
  });

  test('每个扩展名都映射到明确的家族与 Content-Type，Content-Type 彼此不重复', () => {
    const mimes = new Set<string>();
    for (const ext of LEAD_ATTACHMENT_EXTS) {
      const rule = LEAD_ATTACHMENT_RULES[ext];
      assert.ok(rule.families.length > 0, `${ext} 必须声明至少一个文件头家族`);
      assert.ok(
        rule.families.every((family) => ['pdf', 'zip', 'ole2'].includes(family)),
        `${ext} 的家族非法：${rule.families.join(',')}`,
      );
      assert.ok(rule.mime.startsWith('application/'), `${ext} 的 MIME 非法`);
      assert.ok(!mimes.has(rule.mime), `${ext} 与其它扩展名共用了 MIME`);
      mimes.add(rule.mime);
    }
    assert.equal(LEAD_ATTACHMENT_RULES.pdf.mime, 'application/pdf');
    assert.equal(LEAD_ATTACHMENT_RULES.zip.mime, 'application/zip');
    // 加密 OOXML 外层是 OLE2：pptx/docx/xlsx 必须同时放行 zip 与 ole2
    for (const ext of ['pptx', 'docx', 'xlsx'] as const) {
      assert.deepEqual([...LEAD_ATTACHMENT_RULES[ext].families].sort(), ['ole2', 'zip']);
    }
  });
});

describe('附件规则 · 文件头识别', () => {
  test('PDF / ZIP 家族 / OLE2 家族能识别，网页与可执行文件识别不出', () => {
    assert.equal(sniffAttachmentFamily(PDF_HEAD), 'pdf');
    assert.equal(sniffAttachmentFamily(ZIP_HEAD), 'zip');
    assert.equal(sniffAttachmentFamily(new Uint8Array([0x50, 0x4b, 0x05, 0x06])), 'zip');
    assert.equal(sniffAttachmentFamily(OLE_HEAD), 'ole2');
    assert.equal(sniffAttachmentFamily(HTML_BODY), null);
    assert.equal(sniffAttachmentFamily(MZ_HEAD), null);
    // 太短 / 空文件
    assert.equal(sniffAttachmentFamily(new Uint8Array([0x25, 0x50])), null);
    assert.equal(sniffAttachmentFamily(new Uint8Array(0)), null);
  });
});

describe('附件规则 · 前台预检与服务端同口径', () => {
  test('格式不符 / 空文件 / 超限给出对应的中文原因，合法文件返回 null', () => {
    assert.equal(leadAttachmentError('a.exe', 100), LEAD_ATTACHMENT_MESSAGES.badType);
    assert.equal(leadAttachmentError('a.pdf', 0), LEAD_ATTACHMENT_MESSAGES.empty);
    assert.equal(leadAttachmentError('a.pdf', Number.NaN), LEAD_ATTACHMENT_MESSAGES.empty);
    assert.equal(leadAttachmentError('a.pdf', LEAD_ATTACHMENT_MAX_BYTES + 1), LEAD_ATTACHMENT_MESSAGES.tooLarge);
    assert.equal(leadAttachmentError('a.pdf', LEAD_ATTACHMENT_MAX_BYTES), null);
    assert.equal(leadAttachmentError('a.zip', 1), null);
  });
});

describe('附件规则 · 文件名净化', () => {
  test('只取最后一段路径，去掉控制字符 / 零宽 / 双向字符 / 引号，收敛空白与前导点', () => {
    assert.equal(sanitizeAttachmentName('C:\\fakepath\\商业计划.pdf'), '商业计划.pdf');
    assert.equal(sanitizeAttachmentName('../../etc/passwd.pdf'), 'passwd.pdf');
    assert.equal(sanitizeAttachmentName('  a\u0000\u001fb\u200b\u202ec\ufeff.pdf  '), 'abc.pdf');
    assert.equal(sanitizeAttachmentName('我的 "BP".pdf'), '我的 BP.pdf');
    assert.equal(sanitizeAttachmentName("it's.docx"), 'its.docx');
    assert.equal(sanitizeAttachmentName('a   b\t\tc.pptx'), 'a b c.pptx');
    assert.equal(sanitizeAttachmentName('...hidden.pdf'), 'hidden.pdf');
    assert.equal(sanitizeAttachmentName('"\''), '');
    assert.equal(sanitizeAttachmentName(''), '');
  });

  test('超长文件名截断到 80 个码元内并保住扩展名；结果是定点（再净化不变）', () => {
    const long = `${'很长的项目介绍'.repeat(20)}.pdf`;
    const once = sanitizeAttachmentName(long);
    assert.ok(once.length <= 80, `净化后长度 ${once.length}`);
    assert.ok(once.endsWith('.pdf'), '扩展名必须保住');
    assert.equal(sanitizeAttachmentName(once), once);
    // 「扩展名」本身长到挤不下主体：整体截断，不留悬空的点或空格
    const weird = `${'a'.repeat(30)}.${'b'.repeat(70)}`;
    const trimmed = sanitizeAttachmentName(weird);
    assert.ok(trimmed.length <= 80);
    assert.ok(!/[. ]$/.test(trimmed));
    assert.equal(sanitizeAttachmentName(trimmed), trimmed);
  });

  test('attachmentDisplayName：保留合法名；没有可用名字时回落「项目介绍.<ext>」且扩展名一定对', () => {
    assert.equal(attachmentDisplayName('BP.PDF', 'pdf'), 'BP.PDF');
    assert.equal(attachmentDisplayName('"\'', 'pdf'), '项目介绍.pdf');
    assert.equal(attachmentDisplayName('.pdf', 'pdf'), 'pdf.pdf');
    // 原名的扩展名与校验通过的不一致（只可能来自截断）：补上正确的扩展名
    assert.equal(attachmentDisplayName('方案.docx', 'ppt'), '方案.ppt');
    for (const ext of LEAD_ATTACHMENT_EXTS) {
      assert.equal(attachmentExtOf(attachmentDisplayName('', ext)), ext);
      assert.equal(attachmentExtOf(attachmentDisplayName('x'.repeat(200), ext)), ext);
    }
  });
});

describe('附件规则 · parseLeadAttachment（入库记录 / 票据声明的唯一入口）', () => {
  test('合法记录原样返回', () => {
    assert.deepEqual(parseLeadAttachment(VALID_RECORD), VALID_RECORD);
  });

  test('对象 key 形态不合法一律拒绝（防路径穿越到别的桶 / 别的前缀）', () => {
    for (const key of [
      '../../weboss/covers/x.pdf',
      'attachments/2026/11/not-a-uuid.pdf',
      `attachments/2026/11/${UUID}.exe`,
      `attachments/2026/11/${UUID}.pdf.html`,
      `attachments/2026/11/${UUID}`,
      `other/2026/11/${UUID}.pdf`,
      `attachments/2026/11/../12/${UUID}.pdf`,
      '',
    ]) {
      assert.equal(parseLeadAttachment({ ...VALID_RECORD, key }), null, `key=${key}`);
    }
  });

  test('大小 / Content-Type / 文件名不合法拒绝；扩展名与 Content-Type 必须同源', () => {
    assert.equal(parseLeadAttachment({ ...VALID_RECORD, size: 0 }), null);
    assert.equal(parseLeadAttachment({ ...VALID_RECORD, size: -1 }), null);
    assert.equal(parseLeadAttachment({ ...VALID_RECORD, size: 1.5 }), null);
    assert.equal(parseLeadAttachment({ ...VALID_RECORD, size: LEAD_ATTACHMENT_MAX_BYTES + 1 }), null);
    assert.equal(parseLeadAttachment({ ...VALID_RECORD, size: '1024' }), null);
    assert.equal(parseLeadAttachment({ ...VALID_RECORD, contentType: 'text/html' }), null);
    assert.equal(parseLeadAttachment({ ...VALID_RECORD, contentType: 'application/msword' }), null);
    assert.equal(parseLeadAttachment({ ...VALID_RECORD, name: '' }), null);
    assert.equal(parseLeadAttachment({ ...VALID_RECORD, name: 'x'.repeat(81) }), null);
    // 未净化的名字（带引号 / 路径 / 控制字符）不收
    assert.equal(parseLeadAttachment({ ...VALID_RECORD, name: 'a"b.pdf' }), null);
    assert.equal(parseLeadAttachment({ ...VALID_RECORD, name: '../a.pdf' }), null);
  });

  test('非对象 / 数组 / 缺字段 → null', () => {
    for (const raw of [null, undefined, 'x', 42, [], {}, { key: VALID_KEY }]) {
      assert.equal(parseLeadAttachment(raw), null);
    }
  });
});

describe('附件规则 · 下载响应头与大小展示', () => {
  test('Content-Disposition 强制 attachment：ASCII 回退名 + RFC 5987 的 UTF-8 文件名', () => {
    const header = attachmentContentDisposition('项目介绍 v2.pdf');
    assert.ok(header.startsWith('attachment; filename='), header);
    assert.ok(header.includes(`filename*=UTF-8''${encodeURIComponent('项目介绍 v2.pdf')}`), header);
    // RFC 5987 的 attr-char 不允许 ' ( ) * —— 必须百分号编码
    const tricky = attachmentContentDisposition("a'b(c)d*e.pdf");
    assert.ok(!/filename\*=UTF-8''[^'()*]*['()*]/.test(tricky), tricky);
    // 头里不能出现会截断 / 注入响应头的字符；ASCII 回退名不能含引号或反斜杠
    for (const name of ['项目介绍.pdf', 'a"b.pdf', 'a\\b.pdf']) {
      const value = attachmentContentDisposition(name);
      assert.ok(!/[\r\n]/.test(value), '响应头不得含换行');
      const ascii = value.match(/filename="([^"]*)"/)?.[1] ?? '';
      assert.ok(ascii.length > 0 && !/["\\]/.test(ascii), `ASCII 回退名不能含引号或反斜杠：${ascii}`);
    }
  });

  test('formatAttachmentSize：KB / MB 两档', () => {
    assert.equal(formatAttachmentSize(512), '1 KB');
    assert.equal(formatAttachmentSize(20 * 1024), '20 KB');
    assert.equal(formatAttachmentSize(20 * 1024 * 1024), '20.0 MB');
    assert.equal(formatAttachmentSize(0), '0 KB');
  });
});

/* ══ 2. 上传票据（签名 / 验签）════════════════════════════════════════════ */

describe('附件票据', () => {
  const claim = { key: VALID_KEY, name: '项目介绍.pdf', size: 2048, contentType: 'application/pdf' };

  test('签发 → 验签原样取回 key / 文件名 / 大小 / 类型，且带版本前缀', () => {
    const token = signAttachmentToken(claim);
    assert.ok(token, '有 service_role 时必须能签发');
    assert.ok(token.startsWith('la1.'), token.slice(0, 12));
    assert.deepEqual(verifyAttachmentToken(token), claim);
    assert.ok(token.length <= LEAD_ATTACHMENT_TOKEN_MAX_LENGTH);
  });

  test('有效期 6 小时：到期前有效，到点即失效', () => {
    const now = Date.UTC(2026, 10, 24, 0, 0, 0);
    const token = signAttachmentToken(claim, now) ?? '';
    assert.deepEqual(verifyAttachmentToken(token, now + ATTACHMENT_TOKEN_TTL_MS - 1), claim);
    assert.equal(verifyAttachmentToken(token, now + ATTACHMENT_TOKEN_TTL_MS), null);
  });

  test('载荷或签名被改 → null；版本前缀不对 → null', () => {
    const token = signAttachmentToken(claim) ?? '';
    const [version, payload, signature] = token.split('.');
    // 换签名
    assert.equal(verifyAttachmentToken([version, payload, `${signature.slice(0, -2)}AA`].join('.')), null);
    // 换载荷（把文件名换掉再拼回原签名）
    const forged = Buffer.from(
      JSON.stringify({ k: VALID_KEY, n: '别人的文件.pdf', s: 2048, t: 'application/pdf', e: Date.now() + 1000 }),
      'utf8',
    ).toString('base64url');
    assert.equal(verifyAttachmentToken([version, forged, signature].join('.')), null);
    assert.equal(verifyAttachmentToken(`la2.${payload}.${signature}`), null);
    assert.equal(verifyAttachmentToken('la1.not-base64.xxx'), null);
  });

  test('格式非法 / 过长 / 非字符串 → null（不抛错）', () => {
    for (const bad of ['', 'x', 'a.b', 'a.b.c.d', 'la1..', 'x'.repeat(LEAD_ATTACHMENT_TOKEN_MAX_LENGTH + 1)]) {
      assert.equal(verifyAttachmentToken(bad), null, JSON.stringify(bad.slice(0, 20)));
    }
    for (const bad of [null, undefined, 42, {}, []]) assert.equal(verifyAttachmentToken(bad), null);
  });

  test('签名正确但载荷不合法（key 路径穿越 / 超限大小）同样拒绝', () => {
    const token = signAttachmentToken({ ...claim, key: '../../weboss/x.pdf' }) ?? '';
    assert.equal(verifyAttachmentToken(token), null);
    const huge = signAttachmentToken({ ...claim, size: LEAD_ATTACHMENT_MAX_BYTES + 1 }) ?? '';
    assert.equal(verifyAttachmentToken(huge), null);
  });

  test('密钥轮换后旧票据失效；换成 anon key 等价于「没有密钥」——不能签也验不过', () => {
    const token = signAttachmentToken(claim) ?? '';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key-B';
    assert.equal(verifyAttachmentToken(token), null, '换了 service_role 旧票据必须失效');

    process.env.SUPABASE_SERVICE_ROLE_KEY = '';
    assert.equal(signAttachmentToken(claim), null, '没有 service_role 不能签发票据');
    assert.equal(verifyAttachmentToken(token), null);

    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key-A';
    assert.deepEqual(verifyAttachmentToken(token), claim, '换回原密钥后恢复有效');
  });
});

/* ══ 3. 上传校验层（限流 / 请求体上限 / 文件校验）══════════════════════════ */

describe('上传接口 · 限流', () => {
  const requestOf = (ip: string) =>
    new Request('http://localhost/api/leads/attachments', {
      method: 'POST',
      headers: { 'x-forwarded-for': `${ip}, 10.0.0.1` },
    });

  test('单 IP 10 分钟内第 6 次起被限流；别的 IP 不受影响；窗口过后恢复', () => {
    const t0 = Date.UTC(2026, 10, 24, 1, 0, 0);
    for (let i = 0; i < 5; i += 1) {
      assert.equal(attachmentRateLimited(requestOf('9.9.9.9'), t0 + i * 1000), false, `第 ${i + 1} 次应放行`);
    }
    assert.equal(attachmentRateLimited(requestOf('9.9.9.9'), t0 + 6000), true, '第 6 次应限流');
    assert.equal(attachmentRateLimited(requestOf('9.9.9.8'), t0 + 7000), false, '别的 IP 不受影响');
    assert.equal(attachmentRateLimited(requestOf('9.9.9.9'), t0 + 10 * 60 * 1000), false, '窗口过后恢复');
  });

  test('全实例 10 分钟最多 ATTACHMENT_RATE_GLOBAL_MAX 次：伪造 IP 也刷不动；被限流的 IP 不消耗全局额度', () => {
    const t0 = Date.UTC(2026, 10, 24, 2, 0, 0);
    // 先把 9.8.8.8 打满：5 次放行（这 5 次合法地计入全局），之后全是单 IP 限流
    for (let i = 0; i < 5; i += 1) attachmentRateLimited(requestOf('9.8.8.8'), t0 + i);
    // 再被单 IP 限流 20 次——这些请求不得消耗全局额度
    for (let i = 0; i < 20; i += 1) {
      assert.equal(attachmentRateLimited(requestOf('9.8.8.8'), t0 + 10 + i), true, '已超单 IP 上限应持续被限流');
    }
    // 全局还剩 GLOBAL_MAX - 5 个额度：这些不同 IP 全部放行
    const remaining = ATTACHMENT_RATE_GLOBAL_MAX - 5;
    for (let i = 0; i < remaining; i += 1) {
      assert.equal(
        attachmentRateLimited(requestOf(`8.8.${Math.floor(i / 256)}.${i % 256}`), t0 + 100 + i),
        false,
        `第 ${i + 1} 个 IP`,
      );
    }
    // 再来一个不同 IP：单 IP 没超，但全局额度已用完
    assert.equal(attachmentRateLimited(requestOf('8.6.6.6'), t0 + 1000), true, '全局额度用完后应限流');
  });
});

describe('上传接口 · readAttachmentUpload', () => {
  test('8 种格式的合法文件全部通过，字节原样、扩展名与存档名正确', async () => {
    const cases: Array<[string, Uint8Array<ArrayBuffer>]> = [
      ['项目介绍.pdf', PDF_HEAD],
      ['融资路演.ppt', OLE_HEAD],
      ['融资路演.PPTX', ZIP_HEAD],
      ['合同.doc', OLE_HEAD],
      ['合同.docx', ZIP_HEAD],
      ['财务测算.xls', OLE_HEAD],
      ['财务测算.xlsx', ZIP_HEAD],
      ['素材包.zip', ZIP_HEAD],
    ];
    for (const [name, head] of cases) {
      const result = await readAttachmentUpload(uploadRequest(fileOf(head, name)));
      assert.ok(result.ok, `${name} 应通过：${JSON.stringify(result)}`);
      if (!result.ok) continue;
      const ext = attachmentExtOf(name) ?? '';
      assert.equal(result.ext, ext, `${name} 的扩展名`);
      assert.equal(result.name, name, `${name} 的存档名`);
      const bytes = new Uint8Array(await result.file.arrayBuffer());
      assert.deepEqual(Array.from(bytes), Array.from(head), `${name} 的字节应原样保留`);
    }
  });

  test('浏览器声明的 MIME 不可信：文件名与文件头说了算', async () => {
    // 声明成 text/html 的真 PDF → 通过；声明成 application/pdf 的网页 → 拒绝
    const honest = await readAttachmentUpload(uploadRequest(fileOf(PDF_HEAD, 'a.pdf', 'text/html')));
    assert.equal(honest.ok, true);
    const lying = await readAttachmentUpload(uploadRequest(fileOf(HTML_BODY, 'a.pdf', 'application/pdf')));
    assert.deepEqual(lying, { ok: false, status: 400, message: LEAD_ATTACHMENT_MESSAGES.mismatch });
  });

  test('扩展名不在白名单 / 文件头与扩展名家族不符 / 空文件 → 400', async () => {
    const exe = await readAttachmentUpload(uploadRequest(fileOf(MZ_HEAD, 'setup.exe')));
    assert.deepEqual(exe, { ok: false, status: 400, message: LEAD_ATTACHMENT_MESSAGES.badType });
    const renamed = await readAttachmentUpload(uploadRequest(fileOf(MZ_HEAD, '伪装.pdf')));
    assert.deepEqual(renamed, { ok: false, status: 400, message: LEAD_ATTACHMENT_MESSAGES.mismatch });
    // docx 允许 ole2（加密 OOXML）；用 PDF 头冒充 docx 才算家族不符
    const crossFamily = await readAttachmentUpload(uploadRequest(fileOf(PDF_HEAD, 'a.docx')));
    assert.deepEqual(crossFamily, { ok: false, status: 400, message: LEAD_ATTACHMENT_MESSAGES.mismatch });
    const encryptedDocx = await readAttachmentUpload(uploadRequest(fileOf(OLE_HEAD, '加密.docx')));
    assert.equal(encryptedDocx.ok, true, '加密 OOXML（OLE2 外层）的 docx 应放行');
    const empty = await readAttachmentUpload(uploadRequest(fileOf(new Uint8Array(0), '空.pdf')));
    assert.deepEqual(empty, { ok: false, status: 400, message: LEAD_ATTACHMENT_MESSAGES.empty });
  });

  test('超过 20MB → 413（按文件实际大小）', async () => {
    const big = new Uint8Array(LEAD_ATTACHMENT_MAX_BYTES + 1);
    big.set(PDF_HEAD);
    const result = await readAttachmentUpload(uploadRequest(fileOf(big, '太大.pdf')));
    assert.deepEqual(result, { ok: false, status: 413, message: LEAD_ATTACHMENT_MESSAGES.tooLarge });
  });

  test('声明 content-length 超限：一个字节都不读直接 413', async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024));
      },
    });
    const request = new Request('http://localhost/api/leads/attachments', {
      method: 'POST',
      headers: {
        'content-type': 'multipart/form-data; boundary=x',
        'content-length': String(LEAD_ATTACHMENT_MAX_BYTES + 1024 * 1024),
      },
      body,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    // ReadableStream 构造后会按水位异步预读一块（规范行为）：等它读完后清零，从这之后才开始计数
    await new Promise((resolve) => setTimeout(resolve, 0));
    pulled = 0;
    assert.deepEqual(await readAttachmentUpload(request), {
      ok: false,
      status: 413,
      message: LEAD_ATTACHMENT_MESSAGES.tooLarge,
    });
    assert.equal(pulled, 0, '提前拒绝时不应从请求体读取任何数据');
  });

  test('分块传输（没有 content-length）超限：按实际字节数截断 → 413，剩下的字节交给路由层丢弃', async () => {
    const boundary = 'jztestboundary';
    const partHead = encoder.encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
    );
    const chunk = new Uint8Array(256 * 1024).fill(0x41);
    // 一个「有限」的大请求体：文件头 + 足以超过上限的若干块（分块传输没有 content-length 可信）
    const totalChunks = Math.ceil((LEAD_ATTACHMENT_MAX_BYTES + 2 * 1024 * 1024) / chunk.byteLength);
    let sent = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(partHead);
        sent += partHead.byteLength;
      },
      pull(controller) {
        if (sent >= totalChunks * chunk.byteLength) {
          controller.close();
          return;
        }
        controller.enqueue(chunk);
        sent += chunk.byteLength;
      },
      cancel() {
        cancelled = true;
      },
    });
    const request = new Request('http://localhost/api/leads/attachments', {
      method: 'POST',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      body,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    const result = await readAttachmentUpload(request);
    assert.deepEqual(result, { ok: false, status: 413, message: LEAD_ATTACHMENT_MESSAGES.tooLarge });
    assert.equal(cancelled, false, '截断时不能取消上游：剩余字节要留给路由层丢弃，客户端才读得到 413');

    // 路由层随后把剩下的字节丢干净（客户端于是能把请求发完、读到 413）
    assert.equal(await drainRequestBody(request), 'drained');
    assert.ok(sent >= totalChunks * chunk.byteLength, '请求体应被完整读走');
  });

  test('不是 multipart / 没有 file 字段 / file 是普通文本字段 → 400', async () => {
    const json = new Request('http://localhost/api/leads/attachments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"file":"x"}',
    });
    const noFile = new Request('http://localhost/api/leads/attachments', {
      method: 'POST',
      body: (() => {
        const form = new FormData();
        form.append('other', 'x');
        return form;
      })(),
    });
    const textFile = uploadRequest('not-a-file');
    for (const request of [json, noFile, textFile]) {
      const result = await readAttachmentUpload(request);
      assert.equal(result.ok, false, '应拒绝');
      assert.equal(!result.ok && result.status, 400);
    }
  });

  test('文件名带路径 / 引号 / 控制字符：存档名被净化', async () => {
    const result = await readAttachmentUpload(uploadRequest(fileOf(PDF_HEAD, 'C:\\fakepath\\我的 "BP"\u0000.pdf')));
    assert.ok(result.ok);
    if (result.ok) assert.equal(result.name, '我的 BP.pdf');
  });
});

describe('上传接口 · 早拒绝时丢弃请求体（drainRequestBody）', () => {
  const chunk = new Uint8Array(64 * 1024).fill(0x41);
  /** 一个有限长的流式请求体（分块传输，没有 content-length） */
  const streamRequest = (chunks: number, onDone: () => void) => {
    let index = 0;
    return new Request('http://localhost/api/leads/attachments', {
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          if (index >= chunks) {
            controller.close();
            onDone();
            return;
          }
          index += 1;
          controller.enqueue(chunk);
        },
      }),
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
  };

  test('把请求体读干净才返回（客户端因此能把请求发完、读到响应）', async () => {
    let done = false;
    const request = streamRequest(8, () => {
      done = true;
    });
    assert.equal(await drainRequestBody(request, 1024 * 1024, 5000), 'drained');
    assert.equal(done, true, '返回前请求体应已被读完');
  });

  test('声明值就超过丢弃上限的：一个字节都不读；没有请求体 → empty', async () => {
    let pulled = false;
    const request = new Request('http://localhost/api/leads/attachments', {
      method: 'POST',
      headers: { 'content-length': String(200 * 1024 * 1024) },
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled = true;
          controller.enqueue(chunk);
        },
      }),
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    pulled = false;
    assert.equal(await drainRequestBody(request, 1024 * 1024, 5000), 'skipped');
    assert.equal(pulled, false);
    assert.equal(await drainRequestBody(new Request('http://localhost/x', { method: 'POST' })), 'empty');
  });

  test('到了字节上限或时间上限就停手——不会被大包 / 慢速请求拖住', async () => {
    let cancelled = false;
    const endless = new Request('http://localhost/api/leads/attachments', {
      method: 'POST',
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(chunk);
        },
        cancel() {
          cancelled = true;
        },
      }),
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    assert.equal(await drainRequestBody(endless, 200 * 1024, 5000), 'limit');
    assert.equal(cancelled, true, '到字节上限后应取消上游');

    const slow = new Request('http://localhost/api/leads/attachments', {
      method: 'POST',
      body: new ReadableStream<Uint8Array>({
        pull() {
          // 模拟慢速客户端：一直不发数据
          return new Promise<void>(() => {});
        },
      }),
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    const started = Date.now();
    assert.equal(await drainRequestBody(slow, 1024 * 1024, 30), 'timeout');
    assert.ok(Date.now() - started < 2000, '超时应及时生效');
  });
});

/* ══ 4. 载荷映射与 schema ══════════════════════════════════════════════════ */

describe('入驻载荷 · 附件票据', () => {
  const base: ApplyFormValues = {
    type: '创业团队',
    size: '6–10 人',
    need: ['空间工位'],
    team: '某某智能科技',
    contact: '张三',
    tel: '13800138000',
    track: 'AI 应用 / 智能体开发',
    intro: '做 AI 客服，给连锁药店用',
    agree: true,
  };

  test('没选附件：载荷不带 attachmentToken 字段，幂等键与改造前一致', () => {
    const payload = buildApplyLeadPayload(base);
    assert.equal('attachmentToken' in payload, false);
    assert.equal(payload.idempotencyKey, buildApplyLeadPayload({ ...base }).idempotencyKey);
    assert.equal('attachmentToken' in buildApplyLeadPayload({ ...base, attachmentToken: '' }), false);
    assert.equal('attachmentToken' in buildApplyLeadPayload({ ...base, attachmentToken: '   ' }), false);
  });

  test('选了附件：票据进载荷；同一张票据同键（重复点击去重），换票据换键（新资料 = 新线索）', () => {
    const token = 'la1.eyJrIjoiMSJ9.sig';
    const payload = buildApplyLeadPayload({ ...base, attachmentToken: token });
    assert.equal(payload.attachmentToken, token);
    assert.equal(payload.idempotencyKey, buildApplyLeadPayload({ ...base, attachmentToken: token }).idempotencyKey);
    assert.notEqual(
      buildApplyLeadPayload({ ...base, attachmentToken: `${token}2` }).idempotencyKey,
      payload.idempotencyKey,
      '换了一张票据（重新上传）应是另一条线索',
    );
    assert.notEqual(payload.idempotencyKey, buildApplyLeadPayload(base).idempotencyKey);
    assert.ok((payload.idempotencyKey ?? '').length <= 80, '键长不得超过后台 schema 上限 80');
    assert.ok(payload.message.indexOf(APPLY_ATTACHMENT_LINE_PREFIX) === -1, '票据只进指纹，不进 message');
    assert.equal(payload.message, buildApplyLeadPayload(base).message, 'message 不受附件影响');
  });
});

describe('leadSchema · attachmentToken', () => {
  const valid = { leadType: 'apply', name: '张三', contactType: 'phone', contact: '13800138000' };

  test('可缺省、可为空串；带了则原样保留', () => {
    assert.equal(leadSchema.safeParse(valid).success, true);
    assert.equal(leadSchema.safeParse({ ...valid, attachmentToken: '' }).success, true);
    const parsed = leadSchema.safeParse({ ...valid, attachmentToken: 'la1.a.b' });
    assert.equal(parsed.success && parsed.data.attachmentToken, 'la1.a.b');
  });

  test('超过长度上限 → 拒绝并给出可读原因；非字符串 → 拒绝', () => {
    const tooLong = leadSchema.safeParse({ ...valid, attachmentToken: 'x'.repeat(LEAD_ATTACHMENT_TOKEN_MAX_LENGTH + 1) });
    assert.equal(tooLong.success, false);
    assert.equal(!tooLong.success && tooLong.error.issues[0].message, '附件信息有误，请重新上传');
    assert.equal(leadSchema.safeParse({ ...valid, attachmentToken: 123 }).success, false);
  });
});

/* ══ 5. 浏览器端上传模块（假 XHR）══════════════════════════════════════════ */

/** 可编排的假 XHR：记录请求、手动触发进度 / 响应 / 网络事件。 */
class FakeXhr implements UploadXhr {
  status = 0;
  responseText = '';
  timeout = 0;
  aborted = false;
  sent: FormData | null = null;
  opened: [string, string] | null = null;
  private readonly uploadListeners: Array<(event: { lengthComputable: boolean; loaded: number; total: number }) => void> = [];
  private readonly listeners: Record<string, Array<() => void>> = {};
  readonly upload = {
    addEventListener: (
      _type: 'progress',
      listener: (event: { lengthComputable: boolean; loaded: number; total: number }) => void,
    ) => {
      this.uploadListeners.push(listener);
    },
  };

  addEventListener(type: string, listener: () => void): void {
    (this.listeners[type] ??= []).push(listener);
  }

  open(method: string, url: string): void {
    this.opened = [method, url];
  }

  send(body: FormData): void {
    this.sent = body;
  }

  abort(): void {
    this.aborted = true;
    for (const listener of this.listeners.abort ?? []) listener();
  }

  progress(loaded: number, total: number, lengthComputable = true): void {
    for (const listener of this.uploadListeners) listener({ lengthComputable, loaded, total });
  }

  respond(status: number, body: string): void {
    this.status = status;
    this.responseText = body;
    for (const listener of this.listeners.load ?? []) listener();
  }

  emit(type: 'error' | 'timeout'): void {
    for (const listener of this.listeners[type] ?? []) listener();
  }
}

describe('浏览器端上传模块', () => {
  const sample = () => new File([PDF_HEAD], '项目介绍.pdf', { type: 'application/pdf' });

  test('端点与路由文件对得上；模块用 XHR 而不是 fetch（拿得到上传进度）', () => {
    assert.equal(LEAD_ATTACHMENT_ENDPOINT, '/api/leads/attachments');
    assert.ok(read('src/app/api/leads/attachments/route.ts').includes('export async function POST'));
    assert.ok(!read('src/lib/opc/lead-attachment-client.ts').includes('fetch('));
  });

  test('成功：POST 到上传端点、文件放 file 字段、返回票据与元数据', async () => {
    const xhr = new FakeXhr();
    const promise = uploadLeadAttachment(sample(), { createXhr: () => xhr });
    assert.deepEqual(xhr.opened, ['POST', LEAD_ATTACHMENT_ENDPOINT]);
    assert.ok(xhr.sent, '必须发出请求');
    assert.ok(xhr.timeout > 0, '必须设置超时');
    xhr.respond(200, JSON.stringify({ ok: true, token: 'la1.tok.sig', name: '项目介绍.pdf', size: 10, contentType: 'application/pdf' }));
    assert.deepEqual(await promise, {
      token: 'la1.tok.sig',
      name: '项目介绍.pdf',
      size: 10,
      contentType: 'application/pdf',
    });
    const sentFile = xhr.sent?.get('file');
    assert.ok(sentFile instanceof File, 'file 字段必须是文件');
    if (sentFile instanceof File) {
      assert.equal(sentFile.name, '项目介绍.pdf');
      assert.equal(sentFile.size, PDF_HEAD.byteLength);
    }
  });

  test('进度回调收到 0..1 的比例，越界的进度被钳制', async () => {
    const xhr = new FakeXhr();
    const ratios: number[] = [];
    const promise = uploadLeadAttachment(sample(), { createXhr: () => xhr, onProgress: (ratio) => ratios.push(ratio) });
    xhr.progress(0, 100);
    xhr.progress(50, 100);
    xhr.progress(120, 100);
    xhr.progress(10, 0, false);
    xhr.respond(200, JSON.stringify({ ok: true, token: 't', name: 'a.pdf', size: 1 }));
    await promise;
    assert.deepEqual(ratios, [0, 0.5, 1]);
  });

  /** 失败原因提取：resolve 视为「没报错」（返回空串），reject 返回 message */
  const reasonOf = (promise: Promise<unknown>): Promise<string> =>
    promise.then(
      () => '',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );

  test('服务端给了原因就用服务端的；没给则按状态码兜底', async () => {
    const respond = async (status: number, body: string) => {
      const xhr = new FakeXhr();
      const promise = uploadLeadAttachment(sample(), { createXhr: () => xhr });
      xhr.respond(status, body);
      return reasonOf(promise);
    };
    assert.equal(await respond(413, JSON.stringify({ ok: false, message: LEAD_ATTACHMENT_MESSAGES.tooLarge })), LEAD_ATTACHMENT_MESSAGES.tooLarge);
    assert.equal(await respond(503, JSON.stringify({ ok: false, message: '附件上传暂未开通，请先提交表单' })), '附件上传暂未开通，请先提交表单');
    assert.equal(await respond(429, '<html>'), '上传过于频繁，请稍后再试；也可以先移除附件提交表单');
    assert.equal(await respond(413, 'not json'), LEAD_ATTACHMENT_MESSAGES.tooLarge);
    assert.match(await respond(500, ''), /上传失败/);
    assert.equal(await respond(200, JSON.stringify({ ok: true, name: '缺票据.pdf', size: 1 })), LEAD_ATTACHMENT_MESSAGES.badType);
  });

  test('网络异常 / 超时给出明确的中文原因', async () => {
    const fail = async (emit: 'error' | 'timeout') => {
      const xhr = new FakeXhr();
      const promise = uploadLeadAttachment(sample(), { createXhr: () => xhr });
      xhr.emit(emit);
      return reasonOf(promise);
    };
    assert.match(await fail('error'), /网络异常/);
    assert.match(await fail('timeout'), /上传超时/);
  });

  test('取消：abort 信号触发 XHR 中止，并以 LeadAttachmentAbortError 拒绝（界面不提示）', async () => {
    const xhr = new FakeXhr();
    const controller = new AbortController();
    const promise = uploadLeadAttachment(sample(), { createXhr: () => xhr, signal: controller.signal });
    controller.abort();
    await assert.rejects(promise, LeadAttachmentAbortError);
    assert.equal(xhr.aborted, true);
  });

  test('信号已中止：连请求都不发', async () => {
    const xhr = new FakeXhr();
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(uploadLeadAttachment(sample(), { createXhr: () => xhr, signal: controller.signal }), LeadAttachmentAbortError);
    assert.equal(xhr.sent, null);
  });
});

/* ══ 6. 路由与组件的源码契约 ═══════════════════════════════════════════════ */

/** 子串 a 必须排在子串 b 之前（用于断言「鉴权 / 限流在读请求体之前」这类顺序约束） */
function assertOrder(source: string, first: string, second: string, what: string): void {
  const a = source.indexOf(first);
  const b = source.indexOf(second);
  assert.ok(a >= 0, `${what}：找不到「${first}」`);
  assert.ok(b >= 0, `${what}：找不到「${second}」`);
  assert.ok(a < b, `${what}：「${first}」必须排在「${second}」之前`);
}

describe('上传接口 · 防线顺序', () => {
  const route = read('src/app/api/leads/attachments/route.ts');

  test('跨站拒绝 → 功能开关 → 限流，全部排在读取请求体之前', () => {
    assertOrder(route, "'sec-fetch-site') === 'cross-site'", 'attachmentUploadAvailable()', '跨站拒绝');
    assertOrder(route, 'attachmentUploadAvailable()', 'attachmentRateLimited(req)', '功能开关');
    assertOrder(route, 'attachmentRateLimited(req)', 'readAttachmentUpload(req)', '限流');
    assertOrder(route, 'readAttachmentUpload(req)', 'storeLeadAttachment(', '入桶');
    assertOrder(route, 'storeLeadAttachment(', 'signAttachmentToken(', '签票据');
  });

  test('签不出票据的文件立即回收，不留在桶里当孤儿', () => {
    assert.ok(route.includes('void deleteLeadAttachments([key])'), '票据签发失败时必须删除已入桶的文件');
  });

  test('限流与未开通各有一句给访客的口径，且限流文案取自共享常量', () => {
    assert.ok(route.includes('message: ATTACHMENT_RATE_LIMITED_MESSAGE'), '限流必须用共享口径');
    assert.ok(ATTACHMENT_RATE_LIMITED_MESSAGE.includes('稍后再试'));
    assert.ok(route.includes('附件上传暂未开通，请先提交表单，资料可在沟通时补充。'), '未开通必须提示可以先提交表单');
    assert.match(
      route,
      /if \(!attachmentUploadAvailable\(\)\) \{\s*return NextResponse\.json\(\{ ok: false, message: ATTACHMENT_UNAVAILABLE_MESSAGE \}, \{ status: 503 \}\);\s*\}/,
      '上传未开通时必须以 503 返回访客提示',
    );
  });

  test('早拒绝（限流 / 超限）先丢弃请求体再回包——否则客户端多半只看到连接被重置', () => {
    assertOrder(route, 'if (attachmentRateLimited(req)) {', 'await drainRequestBody(req);', '限流分支');
    assertOrder(route, 'await drainRequestBody(req);', 'message: ATTACHMENT_RATE_LIMITED_MESSAGE', '限流分支');
    assert.ok(
      route.includes('if (upload.status === 413) await drainRequestBody(req);'),
      '按 content-length 判出的超限必须先丢弃请求体再回 413',
    );
  });
});

describe('线索接口 · 附件票据验签与入库', () => {
  const route = read('src/app/api/leads/route.ts');

  test('insert 带 attachment 列；票据验签在无库兜底之后、落库之前', () => {
    assert.match(route, /^\s{4}attachment: attachment,$/m);
    assertOrder(route, 'if (!sb) {', 'resolveLeadAttachment(data.attachmentToken)', '验签');
    assertOrder(route, "resolveLeadAttachment(data.attachmentToken)", "insertLead(sb, data, data.idempotencyKey || null, attachment)", '落库');
  });

  test('验不过 = 拒收并指回 attachmentToken 字段（不能当「没附件」放行）', () => {
    assert.ok(route.includes("if (attachment === 'invalid') {"), '必须有 invalid 分支');
    assert.match(route, /errors: \{ attachmentToken: ATTACHMENT_INVALID_MESSAGE \}/);
    assert.ok(route.includes('{ status: 400 }'), '验不过必须 400');
  });

  test('幂等冲突的重试路径同样带上附件；通知带附件名', () => {
    assert.ok(route.includes('handleIdempotencyConflict(sb, data, attachment)'), '冲突处理必须带附件');
    assert.ok(route.includes('insertLead(sb, data, nextKey, attachment)'), '换键重落库必须带附件');
    assert.equal(route.split('void notify({ ...data, attachmentName: attachment?.name });').length - 1, 2, '两条成功路径都要带附件名通知');
  });
});

describe('后台下载接口 · 鉴权与强制下载', () => {
  const route = read('src/app/api/admin/leads/[id]/attachment/route.ts');

  test('先鉴权再读库；记录必须过 parseLeadAttachment 才能去取文件', () => {
    assertOrder(route, 'rejectIfUnauthedApi(req)', "sb.from('leads')", '鉴权');
    assertOrder(route, 'parseLeadAttachment(data.attachment)', 'loadLeadAttachment(record.key)', '记录校验');
    assert.ok(!route.includes('loadLeadAttachment(data.attachment'), '不能拿未校验的记录去取文件');
  });

  test('响应头强制下载：attachment + 二进制类型 + nosniff + 不缓存', () => {
    for (const header of [
      "'Content-Type': 'application/octet-stream'",
      "'Content-Disposition': attachmentContentDisposition(record.name)",
      "'X-Content-Type-Options': 'nosniff'",
      "'Cache-Control': 'no-store'",
    ]) {
      assert.ok(route.includes(header), `缺少响应头：${header}`);
    }
  });
});

describe('后台删除线索 · 连带删除附件文件', () => {
  const route = read('src/app/api/admin/leads/[id]/route.ts');

  test('先取附件记录，再删行，最后删文件', () => {
    const remove = route.slice(route.indexOf('export async function DELETE'));
    assertOrder(remove, 'parseLeadAttachment(existing?.attachment)', ".from('leads').delete()", '先取记录');
    assertOrder(remove, ".from('leads').delete()", 'deleteLeadAttachments([attachment.key])', '后删文件');
  });

  test('还有别的线索引用同一个文件时不删它（同一张票据可用在多条线索上）', () => {
    const remove = route.slice(route.indexOf('export async function DELETE'));
    assert.ok(
      remove.includes('attachmentStillReferenced(sb, attachment.key, leadId)'),
      '删行之前必须确认没有其它线索引用同一个附件',
    );
    assertOrder(remove, 'attachmentStillReferenced(sb, attachment.key, leadId)', ".from('leads').delete()", '先查引用');
    assert.ok(
      remove.includes('if (attachment && !shared) await deleteLeadAttachments([attachment.key]);'),
      '文件删除必须以「未被其它线索引用」为前提',
    );

    // 引用检查本身：按 attachment->>key 精确计数，排除本条；查询出错按「仍被引用」处理（宁可留孤儿，不可删别人在用的）
    const helper = route.slice(route.indexOf('async function attachmentStillReferenced'), route.indexOf('export async function DELETE'));
    assert.ok(helper.includes(".eq('attachment->>key', key)"), '必须按对象 key 精确匹配');
    assert.ok(helper.includes(".neq('id', excludeLeadId)"), '必须排除正在删除的这条');
    assert.match(helper, /if \(error\) \{[\s\S]*?return true;/, '查询出错必须返回「仍被引用」');
    assert.match(helper, /return \(count \?\? 1\) > 0;/, '计数拿不到时按「仍被引用」处理');
  });
});

describe('后台线索详情 · 下载入口', () => {
  test('有附件给下载链接（走后台下载接口），没有则占位', () => {
    const table = read('src/components/admin/LeadsTable.tsx');
    assert.ok(table.includes('href={`/api/admin/leads/${row.id}/attachment`}'), '下载链接必须指向后台下载接口');
    assert.ok(table.includes('parseLeadAttachment(row.attachment)'), '展示前必须校验记录');
    assert.ok(table.includes('介绍资料'), '详情里应有「介绍资料」一栏');
    assert.ok(table.includes('<LeadAttachmentCell row={r} />'), '详情里应挂载附件单元格');
    // 后台行类型带上 attachment 列（select('*') 带回）
    assert.match(read('src/lib/admin/data.ts'), /attachment: Record<string, unknown> \| null;/);
  });
});

describe('前台交互 · 附件字段的状态机', () => {
  const source = read('src/components/opc/ReferenceInteractions.tsx');

  test('走共享的上传模块与预检，不自己拼请求', () => {
    assert.ok(source.includes("from '@/lib/opc/lead-attachment-client'"), '必须复用共享上传模块');
    assert.ok(source.includes('uploadLeadAttachment(file,'), '必须调用共享上传函数');
    assert.ok(source.includes('leadAttachmentError(file.name, file.size)'), '选文件后必须预检');
  });

  test('上传中 / 没传成都不许提交（不能悄悄丢附件）；票据经映射层进载荷', () => {
    assertOrder(source, 'if (attachmentBusy) {', 'buildApplyLeadPayload({', '上传中拦截');
    assertOrder(source, 'if (attachmentBroken) {', 'buildApplyLeadPayload({', '失败拦截');
    assert.match(source, /^\s{10}attachmentToken,$/m, '必须把票据交给 buildApplyLeadPayload');
  });

  test('票据失效时把用户带回上传字段并要求重新处理；状态文案只用 textContent 写入', () => {
    assert.ok(source.includes('result.errors?.attachmentToken'), '必须识别服务端的 attachmentToken 错误');
    assert.ok(source.includes('attachmentBroken = true;'), '失效后必须标记为待处理');
    assert.ok(source.includes('if (fileMsg) fileMsg.textContent = text;'), '状态文案必须用 textContent');
    assert.ok(!source.includes('fileMsg.innerHTML'), '状态文案不得拼 HTML');
    assert.ok(!/fileName\.innerHTML/.test(source), '文件名不得拼 HTML');
  });

  test('移除附件会清空票据并中止在传的那笔', () => {
    const reset = source.slice(source.indexOf('const resetAttachment ='), source.indexOf('const startAttachmentUpload'));
    assert.ok(reset.includes("attachmentToken = '';"), '移除后票据必须清空');
    assert.ok(reset.includes('attachmentAbort?.abort();'), '移除后必须中止在传的上传');
    assert.ok(reset.includes("setFileState('idle', '')"), '移除后回到未选文件状态');
  });
});

/* ══ 7. 烘焙产物与样式契约 ═════════════════════════════════════════════════ */

describe('/apply 烘焙产物 · 「项目介绍资料」字段', () => {
  const pages = JSON.parse(read('src/lib/opc/generated/pages.json')) as Record<string, { html: string }>;
  const html = pages['/apply'].html;
  /** 取 id=xxx 的开标签 */
  const tagOf = (id: string) => html.match(new RegExp(`<[a-z]+\\b[^>]*\\sid="${id}"[^>]*>`))?.[0] ?? '';

  test('字段紧跟在「项目一句话简介」之后、「需要哪些赋能」之前，且全站只有 /apply 有', () => {
    const intro = html.indexOf('id="join-intro"');
    const field = html.indexOf('id="joinFileField"');
    const needs = html.indexOf('class="msel"');
    assert.ok(intro >= 0 && field > intro && field < needs, `顺序不对：intro=${intro} field=${field} needs=${needs}`);
    assert.equal(html.split('id="joinFileField"').length - 1, 1, '字段恰好一处');
    for (const [path, page] of Object.entries(pages)) {
      if (path !== '/apply') assert.ok(!page.html.includes('joinFileField'), `${path} 不应出现附件字段`);
    }
  });

  test('字段是选填：文件框不带 required，label 标注「选填」且与文件框关联', () => {
    const input = tagOf('joinFileInput');
    assert.match(input, /^<input type="file"/);
    assert.ok(!/\srequired/.test(input), '文件框不得带 required');
    assert.ok(!/\sname=/.test(input), '文件框不设 name：附件不走表单字段，走上传票据');
    assert.ok(html.includes('<label for="joinFileInput">项目介绍资料<span class="jfile__opt">选填</span></label>'));
  });

  test('accept 与格式说明同源（与规则层逐字一致）', () => {
    assert.ok(tagOf('joinFileInput').includes(`accept="${LEAD_ATTACHMENT_ACCEPT}"`), tagOf('joinFileInput'));
    assert.ok(html.includes(`<small class="jfile__hint">${LEAD_ATTACHMENT_HINT}</small>`), '格式说明必须与规则层同文案');
  });

  test('状态区可被读屏播报且初始为空；移除按钮不会误提交表单', () => {
    assert.match(tagOf('joinFileMsg'), /role="status"/);
    assert.match(tagOf('joinFileMsg'), /aria-live="polite"/);
    assert.ok(html.includes('<span class="jfile__msg" id="joinFileMsg" role="status" aria-live="polite"></span>'));
    assert.ok(html.includes('<button type="button" class="jfile__remove" id="joinFileRemove">'), '移除按钮必须是 type="button"');
    assert.ok(tagOf('joinFileInput').includes('aria-describedby="joinFileMsg"'), '文件框要关联状态区');
  });

  test('编译脚本里的扩展名 / 口径常量与规则层同步（.mjs 引不了 TS，靠这条断言把守）', () => {
    const build = read('scripts/build-opc-reference.mjs');
    const extsSource = build.match(/const LEAD_ATTACHMENT_EXTS = \[([^\]]*)\]/)?.[1] ?? '';
    const exts = extsSource.match(/'([a-z0-9]+)'/g)?.map((token) => token.replaceAll("'", '')) ?? [];
    assert.deepEqual(exts, LEAD_ATTACHMENT_EXTS);
    assert.equal(build.match(/const LEAD_ATTACHMENT_HINT =\s*\n?\s*'([^']+)'/)?.[1], LEAD_ATTACHMENT_HINT);
    // 净化白名单放行了文件框需要的属性，否则烘焙后 accept / aria-describedby 会被剥掉
    assert.match(build, /input: \[[^\]]*'accept'/);
    assert.match(build, /'\*': \[[^\]]*'aria-describedby'/);
  });
});

describe('附件字段样式 · extension.css', () => {
  const css = read('public/opc/reference/extension.css');

  test('原生文件框视觉隐藏但可聚焦，焦点环画在点选热区上', () => {
    const hidden = css.match(/\.opc-site \.jfile \.jfile__input\{[^}]*\}/)?.[0] ?? '';
    assert.match(hidden, /position:absolute/);
    assert.match(hidden, /clip:rect\(0 0 0 0\)/);
    assert.ok(css.includes('.opc-site .jfile .jfile__input:focus-visible + .jfile__box{'), '焦点环必须落在 box 上');
  });

  test('进度条与移除按钮默认隐藏，由状态类点亮', () => {
    assert.match(css.match(/\.opc-site \.jfile__progress\{[^}]*\}/)?.[0] ?? '', /display:none/);
    assert.ok(css.includes('.opc-site .jfile--busy .jfile__progress{display:block}'));
    assert.match(css.match(/\.opc-site \.jfile__remove\{[^}]*\}/)?.[0] ?? '', /display:none/);
    assert.ok(css.includes('.opc-site .jfile--done .jfile__remove,\n.opc-site .jfile.bad .jfile__remove{display:inline-flex}'));
  });
});

/* ══ 8. 存储层纯函数与数据库契约 ═══════════════════════════════════════════ */

describe('附件对象 key 与迁移', () => {
  test('key 形态：attachments/<yyyy>/<mm>/<uuid>.<ext>，文件名不参与路径', () => {
    const key = buildAttachmentKey('pdf', new Date(Date.UTC(2026, 10, 5, 23, 59, 59)));
    assert.equal(key.split('/').slice(0, 3).join('/'), 'attachments/2026/11');
    assert.equal(key.split('.').pop(), 'pdf');
    assert.deepEqual(parseLeadAttachment({ ...VALID_RECORD, key }), { ...VALID_RECORD, key }, '生成的 key 必须能过记录校验');
    assert.notEqual(buildAttachmentKey('pdf'), buildAttachmentKey('pdf'), 'key 必须不可碰撞');
    assert.equal(LEAD_ATTACHMENT_BUCKET_ID, 'lead-attachments');
  });

  test('迁移 0012：leads.attachment 列 + 私有附件桶（幂等；非 Supabase 环境跳过建桶）', () => {
    const sql = read('supabase/migrations/0012_leads_attachment.sql');
    assert.match(sql, /alter table leads add column if not exists attachment jsonb;/i);
    assert.match(sql, /insert into storage\.buckets \(id, name, public, file_size_limit\)/i);
    assert.match(sql, /values \('lead-attachments', 'lead-attachments', false, 20971520\)/i, '桶必须是私有且限 20MB');
    assert.match(sql, /on conflict \(id\) do update/i, '建桶必须幂等');
    assert.match(sql, /set public = false;/i);
    assert.match(sql, /to_regclass\('storage\.buckets'\) is null/, '没有 storage schema 时必须跳过而不是报错');
    assert.ok(!/policy/i.test(sql.replace(/--[^\n]*/g, '')), '私有桶不建任何 anon / authenticated 策略');
    // 执行迁移的角色未必能直写 storage.buckets：没权限时只提示、不让迁移失败（改走建桶脚本）
    assert.match(sql, /when insufficient_privilege then/i, '建桶无权限必须降级为提示而不是让迁移失败');
    assert.match(sql, /create-attachment-bucket\.mjs/, '提示里要指明替代路径');
  });

  test('冒烟断言覆盖新列；迁移核验脚本覆盖 0012', () => {
    assert.match(read('supabase/tests/001_migration_smoke.sql'), /column_name='attachment' and data_type='jsonb'/);
    const check = read('scripts/check-migrations-applied.mjs');
    assert.ok(check.includes("check('0012',"), '迁移核验脚本应覆盖 0012');
    // 私有性必须是真探针：私有桶对 anon 是静默过滤，「列举返回空」连空桶都会满足，是假通过
    assert.ok(check.includes("check('0012', 'anon 无法写入附件桶（附件桶不对外放开）'"), '必须用写入探针验证私有性');
    assert.ok(!check.includes('anon 无法读取附件桶内容'), '不得用「列举为空」充当私有性证据');
  });

  test('建桶脚本与迁移建的是同一个桶、同一套安全口径', () => {
    const script = read('scripts/create-attachment-bucket.mjs');
    assert.ok(script.includes("const BUCKET = 'lead-attachments';"));
    assert.ok(script.includes('createBucket(BUCKET, { public: false, fileSizeLimit: SIZE_LIMIT })'), '必须是私有桶');
    assert.ok(script.includes('const SIZE_LIMIT = 20 * 1024 * 1024;'), '桶级上限与应用层一致（20MB）');
    assert.ok(script.includes('anon.storage.from(BUCKET).upload(probePath'), '建完必须用 anon 身份试写自检');
    assert.ok(script.includes("await sb.storage.from(BUCKET).remove([probePath]);"), '探针万一写进去必须清理');
  });
});

/* ══ 9. 孤儿附件清理脚本（scripts/cleanup-lead-attachments.mjs）═════════════ */

describe('孤儿附件清理 · 挑选规则（宁可漏删，不可误删）', () => {
  const NOW = Date.UTC(2026, 10, 25, 4, 0, 0);
  const HOUR = 60 * 60 * 1000;
  const hoursAgo = (hours: number) => new Date(NOW - hours * HOUR).toISOString();
  const referenced = new Set(['attachments/2026/11/referenced.pdf']);

  test('parseDuration：h / m / d / 裸数字（小时）；非法返回 null', () => {
    assert.equal(parseDuration('48h'), 48 * HOUR);
    assert.equal(parseDuration('30m'), 30 * 60 * 1000);
    assert.equal(parseDuration('7d'), 168 * HOUR);
    assert.equal(parseDuration('12'), 12 * HOUR);
    assert.equal(parseDuration('1.5h'), 1.5 * HOUR);
    for (const bad of ['', 'abc', 'h', '-3h', '0', '3x', undefined, null]) {
      assert.equal(parseDuration(bad as string), null, `不应接受：${String(bad)}`);
    }
  });

  test('阈值必须远大于上传票据有效期（否则会删掉访客马上要提交的附件）', () => {
    assert.ok(MIN_ALLOWED_AGE_MS > ATTACHMENT_TOKEN_TTL_MS, '允许的最小阈值要大于票据有效期');
    assert.ok(DEFAULT_MIN_AGE_MS >= 4 * ATTACHMENT_TOKEN_TTL_MS, '默认阈值取票据有效期的数倍');
  });

  test('被线索引用的永不入选；没引用的必须超过阈值才算孤儿', () => {
    const objects = [
      { key: 'attachments/2026/11/referenced.pdf', createdAt: hoursAgo(48 * 24) },
      { key: 'attachments/2026/11/old-orphan.pdf', createdAt: hoursAgo(25) },
      { key: 'attachments/2026/11/fresh-upload.pdf', createdAt: hoursAgo(7) },
      { key: 'attachments/2026/11/just-now.pdf', createdAt: hoursAgo(0.5) },
    ];
    const result = selectOrphanAttachments(objects, referenced, { now: NOW });
    assert.deepEqual(result.orphans, ['attachments/2026/11/old-orphan.pdf']);
    assert.deepEqual(result.kept, { referenced: 1, tooYoung: 2, unknownAge: 0 });
    // 阈值收紧后，「7 小时前上传但一直没人提交」的文件进入候选
    assert.deepEqual(
      selectOrphanAttachments(objects, referenced, { now: NOW, minAgeMs: 6 * HOUR }).orphans,
      ['attachments/2026/11/old-orphan.pdf', 'attachments/2026/11/fresh-upload.pdf'],
    );
  });

  test('上传时间缺失 / 解析不了 / 来自未来 → 一律不删', () => {
    const objects = [
      { key: 'a/missing', createdAt: undefined },
      { key: 'a/unparseable', createdAt: 'yesterday-ish' },
      { key: 'a/future', createdAt: hoursAgo(-1) },
      { key: '', createdAt: hoursAgo(48) },
      null,
    ];
    const result = selectOrphanAttachments(objects as never, referenced, { now: NOW });
    assert.deepEqual(result.orphans, [], '拿不准年龄的文件绝不能删');
    assert.equal(result.kept.unknownAge, 3);
  });

  test('collectReferencedKeys：记录哪怕形态不合法，只要 key 是字符串就算被引用', () => {
    const rows = [
      { id: 1, attachment: { ...VALID_RECORD } },
      { id: 2, attachment: { key: '../../weird/x.pdf', name: null, size: 'big' } },
      { id: 3, attachment: { key: 42 } },
      { id: 4, attachment: { name: '没有 key.pdf' } },
      { id: 5, attachment: null },
      null,
    ];
    assert.deepEqual([...collectReferencedKeys(rows)], [VALID_KEY, '../../weird/x.pdf']);
    assert.equal(collectReferencedKeys(null).size, 0);
  });

  test('脚本默认试运行；真删必须显式 --apply', () => {
    const script = read('scripts/cleanup-lead-attachments.mjs');
    assert.ok(script.includes("const apply = argv.includes('--apply');"), '只有显式 --apply 才真删');
    assert.ok(script.includes('if (!apply) {'), '试运行分支必须存在');
    assert.ok(script.indexOf('if (!apply) {') < script.indexOf('.remove(batch)'), '删除必须发生在试运行判断之后');
  });
});

describe('孤儿附件清理 · 读取阶段出错即中止', () => {
  test('fetchLeadsWithAttachments：分页读到不满一页为止；任何一页出错都抛出', async () => {
    const full = Array.from({ length: 1000 }, (_, i) => ({ id: i, attachment: null }));
    const ranges: Array<[number, number]> = [];
    const pages = [full, [{ id: 1000, attachment: { key: 'k' } }]];
    let calls = 0;
    const chain: Record<string, unknown> = {
      select: () => chain,
      not: () => chain,
      order: () => chain,
      range: (from: number, to: number) => {
        ranges.push([from, to]);
        calls += 1;
        return Promise.resolve({ data: pages[calls - 1], error: null });
      },
    };
    const rows = await fetchLeadsWithAttachments({ from: () => chain });
    assert.equal(rows.length, 1001, '两页都要读到');
    assert.deepEqual(ranges, [
      [0, 999],
      [1000, 1999],
    ]);

    const broken: Record<string, unknown> = {
      select: () => broken,
      not: () => broken,
      order: () => broken,
      range: () => Promise.resolve({ data: null, error: { message: 'db down' } }),
    };
    await assert.rejects(fetchLeadsWithAttachments({ from: () => broken }), /db down/, '读引用出错必须抛出，调用方据此整体中止');
  });

  test('fetchAttachmentObjects：年 → 月 → 文件 三层列举，跳过文件夹条目；出错抛出', async () => {
    const prefixes: string[] = [];
    const tree: Record<string, Array<{ name: string; id?: string; created_at?: string }>> = {
      'attachments/': [{ name: '2026' }],
      'attachments/2026/': [{ name: '11' }],
      'attachments/2026/11/': [
        { name: 'a.pdf', id: '1', created_at: '2026-11-24T08:00:00Z' },
        { name: 'nested-folder' },
      ],
    };
    const bucket = {
      list: async (prefix: string) => {
        prefixes.push(prefix);
        return { data: tree[prefix] ?? [], error: null };
      },
    };
    const objects = await fetchAttachmentObjects({ storage: { from: () => bucket } });
    assert.deepEqual(objects, [{ key: `${LEAD_ATTACHMENT_PREFIX}2026/11/a.pdf`, createdAt: '2026-11-24T08:00:00Z' }]);
    assert.deepEqual(prefixes, ['attachments/', 'attachments/2026/', 'attachments/2026/11/']);

    const failing = {
      list: async () => ({ data: null, error: { message: 'storage down' } }),
    };
    await assert.rejects(fetchAttachmentObjects({ storage: { from: () => failing } }), /storage down/, '列举出错必须抛出');
  });

  test('两个脚本的桶名 / 前缀与应用层同源', () => {
    assert.equal(CLEANUP_BUCKET, LEAD_ATTACHMENT_BUCKET_ID);
    assert.equal(LEAD_ATTACHMENT_PREFIX, 'attachments/');
    assert.ok(buildAttachmentKey('pdf').startsWith(LEAD_ATTACHMENT_PREFIX), '应用层生成的 key 必须落在清理脚本扫描的前缀下');
  });
});

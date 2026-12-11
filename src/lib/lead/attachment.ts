/**
 * 线索附件（/apply 入驻意向表「项目介绍资料」）的规则层。
 *
 * 纯函数、零平台依赖：前台（选文件后预检）、上传接口（入库前校验）、
 * 后台下载接口（响应头）与测试共用同一份口径，避免前后台各写一套、久了走偏。
 */

/** 单文件上限 20MB（应用层硬上限；对外文案是「建议不超过 20M」）。 */
export const LEAD_ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;

/** 原始文件名保存上限（按 UTF-16 码元计，超长截断主体、保留扩展名）。 */
export const LEAD_ATTACHMENT_MAX_NAME = 80;

/** 上传票据的文本长度上限（载荷是 base64url 的紧凑 JSON，正常远小于此值；超过直接判非法）。 */
export const LEAD_ATTACHMENT_TOKEN_MAX_LENGTH = 1000;

/**
 * 文件头家族：
 *   pdf  —— `%PDF-`（PDF 规范允许前面带少量字节，所以在开头一段里找，不要求偏移 0）
 *   zip  —— ZIP 容器（pptx / docx / xlsx 本质都是 zip 包，外加 zip 本身）
 *   ole2 —— OLE2 复合文档（Office 97-2003 的 ppt / doc / xls）
 */
export type AttachmentFamily = 'pdf' | 'zip' | 'ole2';

/** 读取文件头时取开头多少字节来识别家族。 */
export const LEAD_ATTACHMENT_SNIFF_BYTES = 1024;

type AttachmentRule = {
  /** 该扩展名允许的文件头家族 */
  families: readonly AttachmentFamily[];
  /** 入库时固定使用的 Content-Type（只认扩展名，不信浏览器声明） */
  mime: string;
};

/**
 * 扩展名 → 允许的文件头家族 + 入库 Content-Type。
 *
 * pptx / docx / xlsx 同时放行 OLE2：**加了打开密码的 OOXML 文件外层其实是 OLE2 容器**
 * （加密后的 zip 包在复合文档里），财务测算表带密码并不少见，按扩展名一刀切会误杀。
 * `.zip` 本身只认 ZIP；旧版 Office 三件套只认 OLE2。
 *
 * ⚠️ 文件头校验的定位要摆正：它比「浏览器声明的类型」可靠得多，但**不是安全边界**——
 * 在任意内容前面拼几个字节就能通过。真正的安全边界是「私有桶 + 只有管理员能取回 +
 * 强制下载不内联渲染」。它挡的是误传与随手改名，不是蓄意构造的文件。
 */
export const LEAD_ATTACHMENT_RULES: Readonly<Record<string, AttachmentRule>> = {
  pdf: { families: ['pdf'], mime: 'application/pdf' },
  ppt: { families: ['ole2'], mime: 'application/vnd.ms-powerpoint' },
  pptx: {
    families: ['zip', 'ole2'],
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  },
  doc: { families: ['ole2'], mime: 'application/msword' },
  docx: {
    families: ['zip', 'ole2'],
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  xls: { families: ['ole2'], mime: 'application/vnd.ms-excel' },
  xlsx: {
    families: ['zip', 'ole2'],
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
  zip: { families: ['zip'], mime: 'application/zip' },
};

/** 支持的扩展名（顺序即对外展示顺序）。 */
export const LEAD_ATTACHMENT_EXTS = ['pdf', 'ppt', 'pptx', 'doc', 'docx', 'xls', 'xlsx', 'zip'] as const;

export type LeadAttachmentExt = (typeof LEAD_ATTACHMENT_EXTS)[number];

/** `<input type="file">` 的 accept 取值。 */
export const LEAD_ATTACHMENT_ACCEPT = (LEAD_ATTACHMENT_EXTS as readonly string[])
  .map((ext) => `.${ext}`)
  .join(',');

/** 对外口径（选填 + 支持格式 + 推荐格式 + 大小建议）。烘焙进 /apply 表单的那段文案必须与此一致。 */
export const LEAD_ATTACHMENT_HINT =
  '支持格式：PDF、PPT、PPTX、DOC、DOCX、XLS、XLSX、ZIP；推荐上传 PDF，文件大小建议不超过 20M';

/** 入库 / 下发用的 MIME 集合（后台下载接口据此拒绝被篡改的元数据）。 */
const ALLOWED_MIMES = new Set<string>(Object.values(LEAD_ATTACHMENT_RULES).map((rule) => rule.mime));

/** 对象 key 的形态：`attachments/<yyyy>/<mm>/<uuid>.<ext>`，不允许任何其它字符（防路径穿越）。 */
const KEY_RE = /^attachments\/\d{4}\/\d{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]+$/;

/** leads.attachment 列与上传票据共用的附件记录形态。 */
export type LeadAttachmentRecord = {
  /** 存储桶内的对象 key */
  key: string;
  /** 用户上传时的原始文件名（已净化，仅用于展示与下载命名） */
  name: string;
  /** 字节数 */
  size: number;
  /** 入库时固定的 Content-Type */
  contentType: string;
};

/** 文件名 → 白名单扩展名；不在白名单（或没有扩展名）返回 null。 */
export function attachmentExtOf(filename: string): LeadAttachmentExt | null {
  const dot = filename.lastIndexOf('.');
  if (dot < 0 || dot === filename.length - 1) return null;
  const ext = filename.slice(dot + 1).toLowerCase();
  return (LEAD_ATTACHMENT_EXTS as readonly string[]).includes(ext) ? (ext as LeadAttachmentExt) : null;
}

/**
 * 读文件头判定家族；识别不出返回 null。
 * @param head 文件开头的若干字节（调用方给前 LEAD_ATTACHMENT_SNIFF_BYTES 字节即可）
 */
export function sniffAttachmentFamily(head: Uint8Array): AttachmentFamily | null {
  const startsWith = (signature: readonly number[]) =>
    signature.every((byte, index) => head[index] === byte);
  // PK\x03\x04 = 普通 zip；\x05\x06 = 空包；\x07\x08 = 分卷 / 流式包
  if (
    startsWith([0x50, 0x4b, 0x03, 0x04]) ||
    startsWith([0x50, 0x4b, 0x05, 0x06]) ||
    startsWith([0x50, 0x4b, 0x07, 0x08])
  ) {
    return 'zip';
  }
  if (startsWith([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'ole2';
  // PDF：`%PDF-` 允许不在偏移 0（被追加 / 覆盖保存过的文件前面会带旧字节），在开头一段里找
  for (let index = 0; index + 5 <= head.length; index += 1) {
    if (
      head[index] === 0x25 &&
      head[index + 1] === 0x50 &&
      head[index + 2] === 0x44 &&
      head[index + 3] === 0x46 &&
      head[index + 4] === 0x2d
    ) {
      return 'pdf';
    }
  }
  return null;
}

/** 扩展名对应的文件头是否合格（加密的 OOXML 是 OLE2 容器，所以一个扩展名可以对应多个家族）。 */
export function attachmentHeadMatches(ext: LeadAttachmentExt, head: Uint8Array): boolean {
  const family = sniffAttachmentFamily(head);
  return family !== null && LEAD_ATTACHMENT_RULES[ext].families.includes(family);
}

/** 大小可读化（1 位小数；≥1MB 用 MB，否则 KB），前后台展示同口径。 */
export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** 给用户看的拒绝原因（前台预检与服务端同文案，避免「前端说行、后端说不行」）。 */
export const LEAD_ATTACHMENT_MESSAGES = {
  badType: '仅支持 PDF、PPT、PPTX、DOC、DOCX、XLS、XLSX、ZIP 格式的文件',
  empty: '文件为空，请重新选择',
  tooLarge: '文件超过 20M，请压缩后再上传',
  // 很多系统导出的「.doc」其实是网页 / RTF 内容，扩展名对不上文件头；给人一条走得通的路
  mismatch: '文件内容与扩展名不符，请确认文件格式；也可以另存为 PDF 后重新上传',
} as const;

/**
 * 前台选文件后的预检：扩展名与大小。通过返回 null，否则返回给用户看的中文原因。
 * 与服务端的判定同口径——这里拦住的，服务端一定会拒；这里放行的仍要过服务端的文件头校验。
 */
export function leadAttachmentError(filename: string, size: number): string | null {
  const ext = attachmentExtOf(filename);
  if (!ext) return LEAD_ATTACHMENT_MESSAGES.badType;
  if (!Number.isFinite(size) || size <= 0) return LEAD_ATTACHMENT_MESSAGES.empty;
  if (size > LEAD_ATTACHMENT_MAX_BYTES) return LEAD_ATTACHMENT_MESSAGES.tooLarge;
  return null;
}

/** 按 UTF-16 码元截断到 maxUnits 内（不切断代理对）。 */
function truncateName(value: string, maxUnits: number): string {
  if (value.length <= maxUnits) return value;
  let out = '';
  for (const char of value) {
    if (out.length + char.length > maxUnits) break;
    out += char;
  }
  return out;
}

/**
 * 不可见或会破坏展示 / 响应头的字符：C0 与 C1 控制字符、软连字符、组合用隔断符、
 * 阿拉伯 / 蒙古文方向标记、零宽与双向控制符（含隔离符）、不可见运算符、引号。
 */
const UNSAFE_NAME_CHARS =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff"']/g;

/** 单轮净化（只对「已经取过最后一段路径」的字符串操作）。 */
function sanitizeNameOnce(value: string): string {
  // 顺序有讲究：先删不可见字符与引号 → 收敛空白 → 去掉前导的点与空白 → **最后**才做 NFC。
  // NFC 不能放在最前：删掉的字符可能原本隔开一个基字符和它后面的组合记号，
  // 删完再做 NFC 会把两者合成新字符，结果就不再是定点。
  const cleaned = value
    .replace(UNSAFE_NAME_CHARS, '')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '')
    .normalize('NFC');
  if (cleaned.length <= LEAD_ATTACHMENT_MAX_NAME) return cleaned;

  // 超长：截断主体、保住扩展名（下载后办公软件靠它识别格式）；扩展名本身长到挤不下主体时整体截断
  const dot = cleaned.lastIndexOf('.');
  const ext = dot > 0 ? cleaned.slice(dot) : '';
  const stemBudget = LEAD_ATTACHMENT_MAX_NAME - ext.length;
  if (stemBudget < 4) return truncateName(cleaned, LEAD_ATTACHMENT_MAX_NAME).replace(/[. ]+$/, '');
  return `${truncateName(cleaned.slice(0, dot), stemBudget).replace(/[. ]+$/, '')}${ext}`;
}

/**
 * 净化原始文件名（只用于展示与下载时的命名，不参与对象 key）：
 * 只取最后一段路径；去掉不可见字符与引号；收敛空白；去掉前导的点；超长时截断主体并尽量保住扩展名。
 * 净化后为空返回 ''。
 *
 * 结果保证是**定点**（再净化一次不变）——parseLeadAttachment 靠这一点拒绝未净化的存量脏数据，
 * 上传接口签出去的名字也必须是定点，否则会出现「传得上、提交不了」。
 * 个别 Unicode 文件名一轮之后还会再变，所以迭代到稳定为止。
 */
export function sanitizeAttachmentName(raw: string): string {
  // 落单的代理项会在 encodeURIComponent 里抛错：先替换成替换字符
  const base = (raw.split(/[\\/]/).pop() ?? '').toWellFormed();
  let out = sanitizeNameOnce(base);
  for (let round = 0; round < 4; round += 1) {
    const next = sanitizeNameOnce(out);
    if (next === out) break;
    out = next;
  }
  return out;
}

/** 由原始文件名 + 已校验的白名单扩展名组装入库存档名（用户没给出可用名字时回落到「项目介绍」）。 */
export function attachmentDisplayName(raw: string, ext: LeadAttachmentExt): string {
  const cleaned = sanitizeAttachmentName(raw.trim());
  // 存档名的扩展名必须与实际校验通过的扩展名一致（下载后办公软件靠它识别格式）
  const candidate =
    cleaned && attachmentExtOf(cleaned) === ext
      ? cleaned
      : `${truncateName(cleaned.replace(/\.[^.]*$/, '') || '项目介绍', LEAD_ATTACHMENT_MAX_NAME - ext.length - 1)}.${ext}`;
  // 签出去的名字必须自己就是净化定点；万一拼接后不是，宁可回落到默认名，也不能发一张永远提交不了的票据
  return sanitizeAttachmentName(candidate) === candidate ? candidate : `项目介绍.${ext}`;
}

/**
 * 校验并归一一份附件记录（上传票据的声明 / leads.attachment 列读出的 jsonb）。
 * 任何一项不合法都返回 null——调用方按「没有附件」处理，绝不拿脏数据去拼存储路径或响应头。
 */
export function parseLeadAttachment(raw: unknown): LeadAttachmentRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const { key, name, size, contentType } = o;
  if (typeof key !== 'string' || !KEY_RE.test(key)) return null;
  if (typeof name !== 'string' || name.length === 0 || name.length > LEAD_ATTACHMENT_MAX_NAME) return null;
  if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0 || size > LEAD_ATTACHMENT_MAX_BYTES) {
    return null;
  }
  if (typeof contentType !== 'string' || !ALLOWED_MIMES.has(contentType)) return null;
  // 记录内部的扩展名与 Content-Type 必须属于同一规则，防止「pdf 的 Content-Type + exe 的 key」这类拼接
  const ext = attachmentExtOf(key);
  if (!ext || LEAD_ATTACHMENT_RULES[ext].mime !== contentType) return null;
  if (sanitizeAttachmentName(name) !== name) return null;
  return { key, name, size, contentType };
}

/**
 * 后台下载响应的 Content-Disposition：
 *   - 强制 attachment（不内联渲染，浏览器不会把文件当页面执行）；
 *   - filename 用 ASCII 回退名，filename* 用 RFC 5987 的 UTF-8 百分号编码（中文名不乱码）。
 * 调用方传入的应是已净化的名字（parseLeadAttachment 已保证）；这里对换行、引号、反斜杠
 * 再兜一层底，保证无论入参是什么，都拼不出第二个响应头。
 */
export function attachmentContentDisposition(name: string): string {
  const safe = name.toWellFormed().replace(/[\r\n"\\]/g, '_');
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_');
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

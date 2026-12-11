import {
  LEAD_ATTACHMENT_MAX_BYTES,
  LEAD_ATTACHMENT_MESSAGES,
  LEAD_ATTACHMENT_SNIFF_BYTES,
  attachmentDisplayName,
  attachmentExtOf,
  attachmentHeadMatches,
  type LeadAttachmentExt,
} from './attachment';

/**
 * 线索附件上传接口的校验层（服务端专用）。
 *
 * 这是**匿名可调**的入口，所以顺序是刻意的：先限流与并发闸、再按上限读请求体、最后才解析与校验——
 * 任何一个环节都不给「把大请求整包读进内存」留机会。
 *
 * ⚠️ 限流与并发闸的状态都在**进程内存**里：单实例部署够用（本项目即如此），重启即清零；
 * 将来若多实例部署，需要换成 Redis / KV 这类共享存储，否则每个实例各算各的。
 */

/** multipart 表单的封装开销上限（各部分的头 + boundary）；请求体超过「文件上限 + 这段」即判超限。 */
const MULTIPART_SLACK_BYTES = 64 * 1024;

/** 早拒绝时最多替客户端丢弃的字节数 / 最长等待时间（见 drainRequestBody）。 */
export const ATTACHMENT_DRAIN_MAX_BYTES = LEAD_ATTACHMENT_MAX_BYTES + 4 * 1024 * 1024;
export const ATTACHMENT_DRAIN_TIMEOUT_MS = 15 * 1000;

/**
 * 限流窗口 10 分钟。
 *   - 单 IP 5 次：正常填表足够重试几次；
 *   - 全实例 120 次：兜住「换着 IP 刷」的分布式刷量。不能定得太低——它是全站共享的，
 *     定低了十几个 IP 就能让所有真实访客都传不上附件。
 */
export const ATTACHMENT_RATE_WINDOW_MS = 10 * 60 * 1000;
export const ATTACHMENT_RATE_PER_IP_MAX = 5;
export const ATTACHMENT_RATE_GLOBAL_MAX = 120;

/**
 * 限流表的清理与上限。表以访客 IP 为键，没有天然上界：
 *   - 超过软阈值后**最多每分钟**全表清一次（清理是 O(n) 的同步操作，每个请求都扫会把事件循环占满）；
 *   - 到硬上限后不再接纳新来源（旧来源照常判定），兜住内存与 CPU。
 * 只在 10 分钟内出现成千上万个不同来源 IP 时才会触到——那是被刷的迹象，此时宁可让新来的等一会儿。
 */
export const ATTACHMENT_RATE_TABLE_SOFT_MAX = 2000;
export const ATTACHMENT_RATE_TABLE_MAX = 20000;
export const ATTACHMENT_RATE_SWEEP_INTERVAL_MS = 60 * 1000;

/**
 * 同时在处理的上传数上限。限流管的是「次数」，管不到「同时」：
 * 每个在途上传约占 40–60MB 进程内存（文件本体 + multipart 解析的中间拷贝），
 * 不设闸的话十几个并发就能把单实例顶过内存重启线。
 */
export const ATTACHMENT_MAX_INFLIGHT = 3;
export const ATTACHMENT_RETRY_AFTER_SECONDS = 5;

export const ATTACHMENT_RATE_LIMITED_MESSAGE =
  '上传过于频繁，请稍后再试；也可以移除附件后先提交表单，资料在沟通时补充。';
export const ATTACHMENT_BUSY_MESSAGE =
  '当前上传的人较多，请稍后重试；也可以移除附件后先提交表单，资料在沟通时补充。';

/* ── 限流 ─────────────────────────────────────────────────────────────────── */

function slidingWindow(windowMs: number, max: number) {
  const hits = new Map<string, number[]>();
  let sweptAt = 0;
  return {
    limited(key: string, now = Date.now()): boolean {
      if (hits.size > ATTACHMENT_RATE_TABLE_SOFT_MAX && now - sweptAt >= ATTACHMENT_RATE_SWEEP_INTERVAL_MS) {
        sweptAt = now;
        for (const [known, list] of hits) {
          const alive = list.filter((t) => now - t < windowMs);
          if (alive.length) hits.set(known, alive);
          else hits.delete(known);
        }
      }
      // 表满了就不再接纳新来源
      if (!hits.has(key) && hits.size >= ATTACHMENT_RATE_TABLE_MAX) return true;
      const alive = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (alive.length >= max) {
        hits.set(key, alive);
        return true;
      }
      alive.push(now);
      hits.set(key, alive);
      return false;
    },
  };
}

const perIp = slidingWindow(ATTACHMENT_RATE_WINDOW_MS, ATTACHMENT_RATE_PER_IP_MAX);
const global = slidingWindow(ATTACHMENT_RATE_WINDOW_MS, ATTACHMENT_RATE_GLOBAL_MAX);
/** 上一次打出「全局限流命中」日志的时间：它意味着所有人此刻都传不了附件，值得留痕，但不能每个请求都打。 */
let globalLimitedLoggedAt = 0;

/**
 * IPv6 按 /64 归并。一个访客通常独占一个 /64，而 /64 里有 2^64 个地址——
 * 不归并的话，同一个访客换个地址就绕过了按 IP 的限流。
 * 解析不了的原样返回（宁可少归并，也不能把不同访客错并成一个）。
 */
export function normalizeIpForRateLimit(ip: string): string {
  if (!ip.includes(':')) return ip;
  const bare = ip.startsWith('[') && ip.includes(']') ? ip.slice(1, ip.indexOf(']')) : ip;
  const [head, tail, extra] = bare.toLowerCase().split('::');
  if (extra !== undefined) return ip; // 只允许出现一次 ::
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const missing = 8 - left.length - right.length;
  const groups = missing > 0 ? [...left, ...Array<string>(missing).fill('0'), ...right] : [...left, ...right];
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return ip;
  return `${groups.slice(0, 4).join(':')}::/64`;
}

/**
 * 取访客 IP，与 /api/leads、后台登录同一套口径（反向代理写入的 x-forwarded-for 首段）。
 * 生产上 nginx 用 $remote_addr **覆盖**这个头，所以它就是真实来源；若前面再加 CDN，
 * 必须先在 nginx 配好可信的 real_ip，否则访客就能自己填这个头。
 */
export function attachmentClientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  const ip = fwd ? fwd.split(',')[0].trim() : (req.headers.get('x-real-ip') ?? 'unknown');
  return normalizeIpForRateLimit(ip);
}

/**
 * 是否限流。注意顺序：**全局计数只在单 IP 未被限流时才累加**——
 * 否则被限流的刷量请求会把全局额度也吃光，等于一个坏客户端拖垮所有人。
 */
export function attachmentRateLimited(req: Request, now = Date.now()): boolean {
  if (perIp.limited(attachmentClientIp(req), now)) return true;
  if (!global.limited('*', now)) return false;
  if (now - globalLimitedLoggedAt >= ATTACHMENT_RATE_WINDOW_MS) {
    globalLimitedLoggedAt = now;
    console.warn('[lead:attachment-rate-global] 附件上传的全局限流已命中：接下来 10 分钟内所有访客都传不了附件');
  }
  return true;
}

/* ── 并发闸 ───────────────────────────────────────────────────────────────── */

let inflight = 0;

/** 申请一个在途上传名额；满了返回 false（调用方回 429 并带 Retry-After）。 */
export function tryAcquireUploadSlot(): boolean {
  if (inflight >= ATTACHMENT_MAX_INFLIGHT) return false;
  inflight += 1;
  return true;
}

/** 归还在途上传名额。必须放在 finally 里——任何一条提前 return 的路径都不能漏。 */
export function releaseUploadSlot(): void {
  if (inflight > 0) inflight -= 1;
}

/* ── 请求体：带上限读取 ───────────────────────────────────────────────────── */

class BodyTooLargeError extends Error {
  constructor() {
    super('request body too large');
    this.name = 'BodyTooLargeError';
  }
}

/**
 * 把请求体包成「超过上限即出错」的流。content-length 可信时调用方已经提前拒绝；
 * 这里兜的是分块传输（没有 content-length）或声明值造假的情况——按**实际读到的字节数**截断。
 *
 * 超限时只松开对上游的占用、**不取消**上游：剩下的字节交给 drainRequestBody 丢掉，
 * 客户端才能把请求发完、读到 413（见该函数注释）。
 */
function limitBody(stream: ReadableStream<Uint8Array> | null, maxBytes: number): ReadableStream<Uint8Array> | null {
  if (!stream) return null;
  const reader = stream.getReader();
  let seen = 0;
  /** 上游占用是否已交还（读完 / 超限）。交还后再收到 cancel 不能去动上游。 */
  let released = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        released = true;
        reader.releaseLock();
        controller.close();
        return;
      }
      seen += value.byteLength;
      if (seen > maxBytes) {
        released = true;
        reader.releaseLock();
        controller.error(new BodyTooLargeError());
        return;
      }
      controller.enqueue(value);
    },
    cancel(reason) {
      return released ? undefined : reader.cancel(reason);
    },
  });
}

/**
 * 早拒绝时替客户端把请求体丢掉（最多 maxBytes / timeoutMs，先到为准），然后调用方再回包。
 *
 * 为什么需要：请求体还没收完就回包，服务端会随之关闭连接——客户端那边多半表现为
 * 「连接被重置」而不是读到我们给的 413 / 429。最典型的是上传途中被限流：浏览器把一个
 * 十几 MB 的文件发到一半，如果只看到「网络异常」，用户就会反复重试、反复撞限流，
 * 而看不到「稍后再试 / 可以先移除附件提交表单」这句真正有用的话。
 *
 * 上限与超时保证这不会被利用：大不了丢 maxBytes 字节、等 timeoutMs 毫秒就回包。
 * 返回值只用于日志与测试：drained（丢干净了）/ limit（到了字节上限）/ timeout（到了时间上限）/
 * skipped（声明值就超过上限，不读）/ empty（没有请求体）。
 */
export async function drainRequestBody(
  req: Request,
  maxBytes: number = ATTACHMENT_DRAIN_MAX_BYTES,
  timeoutMs: number = ATTACHMENT_DRAIN_TIMEOUT_MS,
): Promise<'drained' | 'limit' | 'timeout' | 'skipped' | 'empty'> {
  const declared = Number(req.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > maxBytes + MULTIPART_SLACK_BYTES) return 'skipped';
  if (!req.body) return 'empty';

  const reader = req.body.getReader();
  let seen = 0;
  let outcome: 'drained' | 'limit' | 'timeout' = 'drained';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      outcome = 'timeout';
      void reader.cancel();
      resolve();
    }, timeoutMs);
  });
  const discard = async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      seen += value.byteLength;
      if (seen > maxBytes) {
        outcome = 'limit';
        await reader.cancel();
        return;
      }
    }
  };
  try {
    await Promise.race([discard(), timeout]);
  } catch {
    // 客户端中途断开等：能丢多少丢多少，不影响回包
  } finally {
    clearTimeout(timer);
    try {
      reader.releaseLock();
    } catch {
      /* 仍有未结算的 read：留给运行时回收 */
    }
  }
  return outcome;
}

/* ── 解析与校验 ───────────────────────────────────────────────────────────── */

/** readAttachmentUpload 的成功结果：已校验的文件本体 + 归一后的元数据。 */
export type AttachmentUpload = {
  /** 已通过全部校验的文件本体（就是 multipart 解析出来的那个 Blob，不再另拷一份） */
  file: Blob;
  ext: LeadAttachmentExt;
  /** 入库存档名（已净化、带白名单扩展名） */
  name: string;
};

export type AttachmentUploadResult =
  | ({ ok: true } & AttachmentUpload)
  | { ok: false; status: 400 | 413; message: string };

const reject = (status: 400 | 413, message: string): AttachmentUploadResult => ({ ok: false, status, message });

/**
 * 读取并校验一次附件上传请求（multipart/form-data，文件在 `file` 字段）。
 * 通过时文件已完整读入内存（≤20MB）；不通过时返回给用户看的状态码与原因。
 */
export async function readAttachmentUpload(req: Request): Promise<AttachmentUploadResult> {
  const cap = LEAD_ATTACHMENT_MAX_BYTES + MULTIPART_SLACK_BYTES;

  // ① 请求体大小：声明值明显超限的，解析时一个字节都不读
  //    （调用方随后用 drainRequestBody 把它丢掉，客户端才能读到 413）
  const declared = Number(req.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > cap) return reject(413, LEAD_ATTACHMENT_MESSAGES.tooLarge);

  // ② 必须是 multipart 表单
  if (!/^multipart\/form-data\s*;/i.test(req.headers.get('content-type') ?? '')) {
    return reject(400, '上传请求格式不正确，请刷新页面后重试');
  }

  // ③ 带上限地解析（分块传输按实际字节数截断）
  let form: FormData;
  try {
    // RequestInit 类型里没有 duplex（lib.dom 尚未收录），但流式请求体在运行时必须带它
    const init = {
      method: 'POST',
      headers: req.headers,
      body: limitBody(req.body, cap),
      duplex: 'half',
    } as RequestInit & { duplex: 'half' };
    form = await new Request(req.url, init).formData();
  } catch (error) {
    if (error instanceof BodyTooLargeError) return reject(413, LEAD_ATTACHMENT_MESSAGES.tooLarge);
    return reject(400, '上传内容无法解析，请重新选择文件');
  }

  // ④ 文件本体
  const file = form.get('file');
  if (!(file instanceof Blob)) return reject(400, '请选择要上传的文件');

  const base = ((file as File).name ?? '').split(/[\\/]/).pop() ?? '';
  const ext = attachmentExtOf(base.trim());
  if (!ext) return reject(400, LEAD_ATTACHMENT_MESSAGES.badType);
  if (!Number.isInteger(file.size) || file.size <= 0) return reject(400, LEAD_ATTACHMENT_MESSAGES.empty);
  if (file.size > LEAD_ATTACHMENT_MAX_BYTES) return reject(413, LEAD_ATTACHMENT_MESSAGES.tooLarge);

  // ⑤ 文件头：只读开头一小段来识别（不把整个文件再拷一份）。
  //    家族对不上就拒——它挡的是误传与随手改名（把可执行文件 / 网页改名成 .pdf 这类），
  //    不是蓄意构造的文件；后者靠「私有桶 + 只有管理员能取回 + 强制下载」兜底。
  const head = new Uint8Array(await file.slice(0, LEAD_ATTACHMENT_SNIFF_BYTES).arrayBuffer());
  if (!attachmentHeadMatches(ext, head)) return reject(400, LEAD_ATTACHMENT_MESSAGES.mismatch);

  return { ok: true, file, ext, name: attachmentDisplayName(base, ext) };
}

import { LEAD_ATTACHMENT_MESSAGES, LEAD_ATTACHMENT_TOKEN_MAX_LENGTH } from '@/lib/lead/attachment';

/**
 * 入驻意向表「项目介绍资料」的浏览器端上传（与 /api/leads/attachments 配对）。
 *
 * 独立成模块而不是写在 ReferenceInteractions 里：组件只负责读 DOM、调函数、写回状态，
 * 上传本身（进度、超时、取消、错误归一）在这里，可用注入的假 XHR 直接测。
 *
 * 用 XHR 而不是 fetch：fetch 拿不到上传进度，20M 的文件在慢网络下会让用户干等；
 * XHR 的 upload.progress 能给出百分比。
 */

export const LEAD_ATTACHMENT_ENDPOINT = '/api/leads/attachments';

/** 上传超时：20M 文件在较差的上行下也够用；超时按失败处理并给出明确文案。 */
const UPLOAD_TIMEOUT_MS = 120 * 1000;

/** 上传成功后拿到的结果（票据 + 归一后的元数据）。 */
export type LeadAttachmentUpload = {
  token: string;
  name: string;
  size: number;
  contentType: string;
};

/** 上传被主动取消（换了文件 / 点了移除）——不是错误，界面不必提示。 */
export class LeadAttachmentAbortError extends Error {
  constructor() {
    super('attachment upload aborted');
    this.name = 'LeadAttachmentAbortError';
  }
}

/** 本模块用到的 XHR 能力面（只声明用得到的部分，测试里可注入假实现）。 */
export type UploadXhr = {
  status: number;
  responseText: string;
  timeout: number;
  upload: {
    addEventListener(
      type: 'progress',
      listener: (event: { lengthComputable: boolean; loaded: number; total: number }) => void,
    ): void;
  };
  addEventListener(type: 'load' | 'error' | 'timeout' | 'abort', listener: () => void): void;
  open(method: string, url: string): void;
  send(body: FormData): void;
  abort(): void;
};

type UploadOptions = {
  /** 上传进度回调（0..1） */
  onProgress?: (ratio: number) => void;
  /** 中止信号：abort 时取消上传，Promise 以 LeadAttachmentAbortError 拒绝 */
  signal?: AbortSignal;
  /** XHR 工厂，默认 new XMLHttpRequest()；测试注入假实现 */
  createXhr?: () => UploadXhr;
};

type UploadResponse = {
  ok?: unknown;
  message?: unknown;
  token?: unknown;
  name?: unknown;
  size?: unknown;
  contentType?: unknown;
};

function parseJson(text: string): UploadResponse | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' ? (value as UploadResponse) : null;
  } catch {
    return null;
  }
}

/** 服务端没给可读原因时的兜底文案（按状态码）。 */
function fallbackMessage(status: number): string {
  if (status === 413) return LEAD_ATTACHMENT_MESSAGES.tooLarge;
  if (status === 429) return '上传过于频繁，请稍后再试；也可以先移除附件提交表单';
  if (status >= 500) return '上传失败，请稍后重试；也可以先移除附件提交表单';
  return LEAD_ATTACHMENT_MESSAGES.badType;
}

/**
 * 上传一个文件，成功返回票据与元数据。
 * 失败一律以带中文文案的 Error 拒绝（组件直接展示 message）；
 * 被取消以 LeadAttachmentAbortError 拒绝。
 */
export function uploadLeadAttachment(file: File, options: UploadOptions = {}): Promise<LeadAttachmentUpload> {
  const { onProgress, signal, createXhr = () => new XMLHttpRequest() } = options;
  return new Promise((resolve, reject) => {
    const xhr = createXhr();
    const form = new FormData();
    form.append('file', file, file.name);
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    xhr.open('POST', LEAD_ATTACHMENT_ENDPOINT);
    xhr.timeout = UPLOAD_TIMEOUT_MS;
    if (onProgress) {
      xhr.upload.addEventListener('progress', (event) => {
        if (event.lengthComputable && event.total > 0) onProgress(Math.min(1, event.loaded / event.total));
      });
    }
    xhr.addEventListener('load', () => {
      const data = parseJson(xhr.responseText);
      if (
        xhr.status === 200 &&
        data?.ok === true &&
        typeof data.token === 'string' &&
        data.token.length > 0 &&
        data.token.length <= LEAD_ATTACHMENT_TOKEN_MAX_LENGTH &&
        typeof data.name === 'string' &&
        data.name.length > 0 &&
        typeof data.size === 'number' &&
        Number.isInteger(data.size) &&
        data.size > 0
      ) {
        settled = true;
        resolve({
          token: data.token,
          name: data.name,
          size: data.size,
          contentType: typeof data.contentType === 'string' ? data.contentType : '',
        });
        return;
      }
      fail(
        new Error(
          data && typeof data.message === 'string' && data.message.trim()
            ? data.message
            : fallbackMessage(xhr.status),
        ),
      );
    });
    xhr.addEventListener('error', () => fail(new Error('网络异常，上传失败，请重试')));
    xhr.addEventListener('timeout', () => fail(new Error('上传超时，请检查网络后重试，或换用更小的文件')));
    xhr.addEventListener('abort', () => fail(new LeadAttachmentAbortError()));
    // 已经中止过的信号：连请求都不发
    if (signal?.aborted) {
      fail(new LeadAttachmentAbortError());
      return;
    }
    signal?.addEventListener('abort', () => xhr.abort());
    xhr.send(form);
  });
}

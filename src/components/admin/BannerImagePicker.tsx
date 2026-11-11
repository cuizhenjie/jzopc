'use client';

import { useRef, useState } from 'react';
import { uploadImageFile } from '@/lib/admin/upload-client';

/**
 * Banner 图选择器：只露出预览与「上传 / 更换」，不显示图片地址输入框。
 *
 * 点击预览框直接弹系统文件选择，上传走 /api/admin/uploads 票据 + 浏览器直传；
 * 成功后把 URL 回写给表单。地址值只在内存里流转，界面不展示长串文字。
 */
export default function BannerImagePicker({
  id,
  value,
  onChange,
  scene,
  disabled = false,
  onUploadStart,
  onUploadEnd,
  className = '',
}: {
  id?: string;
  value: string;
  onChange: (url: string) => void;
  /** 上传场景（对象 key 顶层目录）：covers / body / media */
  scene: string;
  disabled?: boolean;
  onUploadStart: () => boolean;
  onUploadEnd: () => void;
  className?: string;
}) {
  const uploadLock = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [broken, setBroken] = useState(false);

  async function handleFile(file: File | undefined) {
    if (!file || uploadLock.current) return;
    if (disabled || !onUploadStart()) {
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    uploadLock.current = true;
    setBusy(true);
    setError('');
    try {
      const uploaded = await uploadImageFile(file, scene);
      setBroken(false);
      onChange(uploaded.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败，请重试。');
    } finally {
      uploadLock.current = false;
      setBusy(false);
      onUploadEnd();
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const showImage = Boolean(value) && !broken;

  return (
    <div className={className}>
      <button
        id={id}
        type="button"
        disabled={disabled || busy}
        onClick={() => fileRef.current?.click()}
        className="group relative block aspect-video w-full overflow-hidden rounded-lg border border-dashed border-border bg-secondary/40 text-left transition-colors hover:border-[var(--color-brand-blue)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-wait"
      >
        {showImage && (
          // eslint-disable-next-line @next/next/no-img-element -- 后台表单预览任意外链/上传 URL，不走 next/image 优化
          <img
            src={value}
            alt="Banner 预览"
            className="absolute inset-0 h-full w-full object-cover"
            onError={() => setBroken(true)}
            onLoad={() => setBroken(false)}
          />
        )}
        <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-black/45 px-2 py-1.5 text-[12px] font-medium text-white backdrop-blur-[2px]">
          {busy ? '上传中…' : showImage ? '更换图片' : '＋ 上传图片'}
        </span>
        {!showImage && !busy && (
          <span className="pointer-events-none absolute inset-x-0 top-0 flex h-[calc(100%-32px)] items-center justify-center text-[12px] text-muted-foreground">
            {broken ? '图片加载失败，请重新上传' : '建议横图、主体居中'}
          </span>
        )}
      </button>
      <input
        ref={fileRef}
        type="file"
        disabled={disabled || busy}
        accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
        className="hidden"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />
      {error && <p className="mt-1.5 text-[12px] text-red-600">{error}</p>}
    </div>
  );
}

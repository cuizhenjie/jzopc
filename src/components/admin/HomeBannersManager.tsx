'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import type { AdminHomeBannerRow } from '@/lib/admin/resources';
import BannerImagePicker from '@/components/admin/BannerImagePicker';
import { Button } from '@/components/admin/ui/button';
import { Card } from '@/components/admin/ui/card';
import { Input } from '@/components/admin/ui/input';
import { Switch } from '@/components/admin/ui/switch';
import { useConfirm } from '@/components/admin/ui/confirm';

type BannerDraft = {
  image_url: string;
  alt: string;
  sort_order: number;
  published: boolean;
};

type ApiResult = { ok?: boolean; message?: string; errors?: Record<string, string> };

const EMPTY_DRAFT: BannerDraft = { image_url: '', alt: '', sort_order: 0, published: true };

function toDraft(row: AdminHomeBannerRow): BannerDraft {
  return {
    image_url: row.image_url,
    alt: row.alt,
    sort_order: row.sort_order,
    published: row.published,
  };
}

function sameDraft(a: BannerDraft, b: BannerDraft): boolean {
  return a.image_url === b.image_url && a.alt === b.alt && a.sort_order === b.sort_order && a.published === b.published;
}

function firstError(data: ApiResult | null, fallback: string): string {
  const fieldError = data?.errors ? Object.values(data.errors)[0] : undefined;
  return fieldError ?? data?.message ?? fallback;
}

/** 新增 Banner 的默认排序：排在现有图之后。 */
function nextSortOf(rows: AdminHomeBannerRow[]): number {
  return rows.reduce((max, row) => Math.max(max, row.sort_order), -1) + 1;
}

/**
 * 首页首屏 Banner 维护。每张图一张卡片：预览上传、替代文本、排序、发布开关。
 * 上移/下移按显示顺序整体重排并即时保存；其余字段编辑后走「保存」。
 */
export default function HomeBannersManager({ rows }: { rows: AdminHomeBannerRow[] }) {
  const router = useRouter();
  const [confirm, confirmDialog] = useConfirm();
  const [drafts, setDrafts] = useState<Record<number, BannerDraft>>(() =>
    Object.fromEntries(rows.map((row) => [row.id, toDraft(row)])),
  );
  const [busyId, setBusyId] = useState<number | 'new' | null>(null);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState('');
  const [savedId, setSavedId] = useState<number | null>(null);
  const [creating, setCreating] = useState<BannerDraft>(() => ({ ...EMPTY_DRAFT, sort_order: nextSortOf(rows) }));

  const actionLock = useRef(false);
  const refreshing = useRef(false);
  const refreshSort = useRef(false);
  const previousRows = useRef(rows);
  const [locked, setLocked] = useState(false);
  const [refreshPending, startRefresh] = useTransition();

  useEffect(() => {
    const oldRows = new Map(previousRows.current.map((row) => [row.id, toDraft(row)]));
    const syncOrder = refreshSort.current;
    setDrafts((current) => Object.fromEntries(rows.map((row) => {
      const old = oldRows.get(row.id);
      const local = current[row.id];
      let next = toDraft(row);
      if (old && local) {
        for (const field of Object.keys(next) as (keyof BannerDraft)[]) {
          if (field === 'sort_order' && syncOrder) continue;
          if (local[field] !== old[field]) next = { ...next, [field]: local[field] };
        }
      }
      return [row.id, next];
    })));
    previousRows.current = rows;
    refreshSort.current = false;
  }, [rows]);

  useEffect(() => {
    if (refreshPending || !refreshing.current) return;
    refreshing.current = false;
    actionLock.current = false;
    setLocked(false);
  }, [refreshPending, rows]);

  function acquire() {
    if (actionLock.current) return false;
    actionLock.current = true;
    setLocked(true);
    setError('');
    setSavedId(null);
    return true;
  }

  function release() {
    if (refreshing.current) return;
    actionLock.current = false;
    setLocked(false);
  }

  function refreshRows() {
    refreshing.current = true;
    try {
      startRefresh(() => router.refresh());
    } catch (cause) {
      refreshing.current = false;
      throw cause;
    }
  }

  async function execute(action: () => Promise<void>) {
    if (!acquire()) return;
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '请求失败，请重试。');
    } finally {
      setBusyId(null);
      setMoving(false);
      release();
    }
  }

  function update(id: number, patch: Partial<BannerDraft>) {
    setDrafts((current) => ({ ...current, [id]: { ...(current[id] ?? EMPTY_DRAFT), ...patch } }));
  }

  async function request(url: string, method: string, payload?: Partial<BannerDraft>) {
    const res = await fetch(url, {
      method,
      headers: payload ? { 'Content-Type': 'application/json' } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const data = (await res.json().catch(() => null)) as ApiResult | null;
    if (!res.ok || !data?.ok) throw new Error(firstError(data, '保存失败，请重试。'));
  }

  const save = (id: number) => execute(async () => {
    if (!drafts[id]) return;
    setBusyId(id);
    await request(`/api/admin/banners/${id}`, 'PATCH', drafts[id]);
    setSavedId(id);
    refreshRows();
  });

  const move = (index: number, direction: -1 | 1) => execute(async () => {
    const target = index + direction;
    if (target < 0 || target >= rows.length) return;
    setMoving(true);
    const ordered = [...rows];
    [ordered[index], ordered[target]] = [ordered[target], ordered[index]];
    try {
      for (const [position, row] of ordered.entries()) {
        if (row.sort_order !== position) {
          await request(`/api/admin/banners/${row.id}`, 'PATCH', { sort_order: position });
        }
      }
    } catch {
      setError('排序未全部完成，部分修改可能已保存。已请求重新加载实际顺序，请核对后重试；其他未保存内容保留。');
    } finally {
      refreshSort.current = true;
      refreshRows();
    }
  });

  const remove = (row: AdminHomeBannerRow) => execute(async () => {
    const accepted = await confirm({
      title: '删除这张 Banner',
      description: row.alt ? `「${row.alt}」将从首页轮播中移除。` : '删除后这张图不再出现在首页轮播。',
      actionLabel: '删除',
      destructive: true,
    });
    if (!accepted) return;
    setBusyId(row.id);
    await request(`/api/admin/banners/${row.id}`, 'DELETE');
    refreshRows();
  });

  function create(event: React.FormEvent) {
    event.preventDefault();
    return execute(async () => {
      if (!creating.image_url) throw new Error('请先上传图片。');
      setBusyId('new');
      await request('/api/admin/banners', 'POST', creating);
      setCreating((current) => ({ ...EMPTY_DRAFT, sort_order: Math.max(nextSortOf(rows), current.sort_order + 1) }));
      refreshRows();
    });
  }

  const globalBusy = locked || refreshPending || moving || busyId !== null;

  return (
    <div className="space-y-5">
      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-[13px] text-red-600 ring-1 ring-red-100">{error}</p>}

      <fieldset disabled={globalBusy} className="min-w-0 space-y-5">
      {rows.length === 0 && (
        <Card className="px-5 py-10 text-center text-[13px] text-muted-foreground">
          还没有 Banner。在下方添加第一张，发布后首页首屏就会换成这张图。
        </Card>
      )}

      {rows.map((row, index) => {
        const draft = drafts[row.id] ?? toDraft(row);
        const dirty = !sameDraft(draft, toDraft(row));
        const busy = busyId === row.id;
        return (
          <Card key={row.id} className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[12px] font-medium text-muted-foreground">第 {index + 1} 位</span>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => move(index, -1)}
                  disabled={index === 0 || globalBusy}
                  title="与上一张交换位置，立即生效"
                >
                  ↑ 上移
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => move(index, 1)}
                  disabled={index === rows.length - 1 || globalBusy}
                  title="与下一张交换位置，立即生效"
                >
                  ↓ 下移
                </Button>
              </div>
            </div>
            <div className="grid gap-4 lg:grid-cols-[224px_minmax(0,1fr)]">
              <BannerImagePicker
                id={`banner-image-${row.id}`}
                value={draft.image_url}
                onChange={(url) => update(row.id, { image_url: url })}
                scene="covers"
                disabled={globalBusy}
                onUploadStart={acquire}
                onUploadEnd={release}
              />
              <div className="space-y-3">
                <label className="block text-[12px] text-[var(--color-ink-2)]" htmlFor={`banner-alt-${row.id}`}>
                  替代文本
                  <Input
                    id={`banner-alt-${row.id}`}
                    value={draft.alt}
                    maxLength={80}
                    onChange={(event) => update(row.id, { alt: event.target.value })}
                    placeholder="描述这张图里的场景"
                    className="mt-1"
                  />
                </label>
                <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
                  <label className="text-[12px] text-[var(--color-ink-2)]" htmlFor={`banner-sort-${row.id}`}>
                    排序
                    <Input
                      id={`banner-sort-${row.id}`}
                      type="number"
                      min={0}
                      max={9999}
                      value={draft.sort_order}
                      onChange={(event) => update(row.id, { sort_order: Number(event.target.value) })}
                      className="mt-1 block w-20"
                    />
                  </label>
                  <div className="flex items-center gap-2 pb-2">
                    <Switch
                      checked={draft.published}
                      onCheckedChange={(checked) => update(row.id, { published: checked })}
                      id={`banner-pub-${row.id}`}
                    />
                    <label htmlFor={`banner-pub-${row.id}`} className="text-[12px] text-[var(--color-ink-2)]">
                      {draft.published ? '已发布' : '未发布'}
                    </label>
                  </div>
                  <div className="ml-auto flex items-center gap-2 pb-1">
                    <Button size="sm" onClick={() => save(row.id)} disabled={globalBusy || !dirty}>
                      {busy ? '保存中…' : savedId === row.id && !dirty ? '已保存' : '保存'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => remove(row)}
                      disabled={globalBusy}
                      className="text-red-600 hover:bg-red-50 hover:text-red-700"
                    >
                      删除
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </Card>
        );
      })}

      <Card className="p-5">
        <p className="text-[13px] font-semibold text-[var(--color-brand-navy)]">新增 Banner</p>
        <form className="mt-3 grid gap-4 lg:grid-cols-[224px_minmax(0,1fr)]" onSubmit={create}>
          <BannerImagePicker
            id="banner-image-new"
            value={creating.image_url}
            onChange={(url) => setCreating((current) => ({ ...current, image_url: url }))}
            scene="covers"
                disabled={globalBusy}
                onUploadStart={acquire}
                onUploadEnd={release}
          />
          <div className="space-y-3">
            <label className="block text-[12px] text-[var(--color-ink-2)]" htmlFor="banner-alt-new">
              替代文本
              <Input
                id="banner-alt-new"
                required
                value={creating.alt}
                maxLength={80}
                onChange={(event) => setCreating((current) => ({ ...current, alt: event.target.value }))}
                placeholder="描述这张图里的场景"
                className="mt-1"
              />
            </label>
            <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
              <label className="text-[12px] text-[var(--color-ink-2)]" htmlFor="banner-sort-new">
                排序
                <Input
                  id="banner-sort-new"
                  type="number"
                  min={0}
                  max={9999}
                  value={creating.sort_order}
                  onChange={(event) =>
                    setCreating((current) => ({ ...current, sort_order: Number(event.target.value) }))
                  }
                  className="mt-1 block w-20"
                />
              </label>
              <div className="flex items-center gap-2 pb-2">
                <Switch
                  checked={creating.published}
                  onCheckedChange={(checked) => setCreating((current) => ({ ...current, published: checked }))}
                  id="banner-pub-new"
                />
                <label htmlFor="banner-pub-new" className="text-[12px] text-[var(--color-ink-2)]">
                  {creating.published ? '已发布' : '未发布'}
                </label>
              </div>
              <div className="ml-auto pb-1">
                <Button type="submit" disabled={globalBusy}>
                  {busyId === 'new' ? '创建中…' : '添加'}
                </Button>
              </div>
            </div>
          </div>
        </form>
      </Card>
      </fieldset>
      {confirmDialog}
    </div>
  );
}

'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Box, MapPin, Minus, Pause, Play, Plus, X } from 'lucide-react';
import { Button } from '@/components/admin/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/admin/ui/dialog';
import type { BannerRow } from '@/lib/opc/blocks-runtime';
import { HERO_AUTOPLAY_MS, stepIndex } from '@/lib/opc/hero-carousel';
import { getTourScenes, swipeDirection, type Scene } from '@/lib/opc/space-tour';
import './space-tour.css';

const pad = (n: number) => String(n).padStart(2, '0');

function useParallax(disabled: boolean) {
  const stage = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = stage.current;
    if (!el || disabled || new URLSearchParams(location.search).has('noanim')) return;
    const allowed = matchMedia('(prefers-reduced-motion: no-preference) and (pointer: fine) and (min-width: 1001px)');
    let frame = 0;
    let x = 0;
    let y = 0;
    const draw = () => {
      frame = 0;
      const rect = el.getBoundingClientRect();
      if (rect.bottom <= 0) return;
      const scroll = Math.max(0, -rect.top);
      el.style.setProperty('--pan-x', x + 'px');
      el.style.setProperty('--pan-y', y + Math.min(scroll * .04, 32) + 'px');
      el.style.setProperty('--push', String(1.035 + Math.min(scroll / rect.height, 1) * .065));
    };
    const schedule = () => {
      if (allowed.matches && !frame) frame = requestAnimationFrame(draw);
    };
    const look = (event: globalThis.PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      x = 18 * (.5 - event.clientX / innerWidth);
      y = 12 * (.5 - event.clientY / innerHeight);
      schedule();
    };
    const reset = () => {
      x = y = 0;
      cancelAnimationFrame(frame);
      frame = 0;
      for (const name of ['--pan-x', '--pan-y', '--push']) el.style.removeProperty(name);
      schedule();
    };
    const ac = new AbortController();
    const options = { passive: true, signal: ac.signal };
    el.addEventListener('pointermove', look, options);
    el.addEventListener('pointerleave', reset, options);
    window.addEventListener('scroll', schedule, options);
    allowed.addEventListener('change', reset, options);
    schedule();
    return () => { ac.abort(); cancelAnimationFrame(frame); };
  }, [disabled]);
  return stage;
}

function Hotspot({ link, title, select }: {
  link: NonNullable<Scene['link']>; title: string; select: (index: number) => void;
}) {
  return (
    <button className="tour-hotspot" type="button" onClick={() => select(link.to)}
      style={{ '--x': link.x + '%', '--y': link.y + '%' } as CSSProperties}>
      <span className="tour-dot"><Plus aria-hidden="true" /></span>
      <span className="tour-destination">{title}<ArrowUpRight aria-hidden="true" /></span>
    </button>
  );
}

function GalleryControls({ scenes, active, select, playing, toggle, failed }: {
  scenes: Scene[]; active: number; select: (index: number) => void;
  playing: boolean; toggle: () => void; failed: (scene: Scene) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  // 浏览器对横向懒加载的预取范围较大，后台原图只在即将滚入缩略条时请求。
  useEffect(() => {
    const row = strip.current;
    if (!row) return;
    const load = (image: HTMLImageElement) => {
      if (image.dataset.src) image.src = image.dataset.src;
    };
    const images = row.querySelectorAll<HTMLImageElement>('img[data-src]:not([src])');
    if (!images.length) return;
    if (!('IntersectionObserver' in window)) {
      images.forEach(load);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        load(entry.target as HTMLImageElement);
        observer.unobserve(entry.target);
      }
    }, { root: row, rootMargin: '0px 120px' });
    images.forEach(image => observer.observe(image));
    return () => observer.disconnect();
  }, [scenes]);
  useEffect(() => {
    const row = strip.current;
    const thumb = row?.children[active] as HTMLElement | undefined;
    if (!row || !thumb) return;
    if (thumb.offsetLeft < row.scrollLeft || thumb.offsetLeft + thumb.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollLeft = thumb.offsetLeft - (row.clientWidth - thumb.offsetWidth) / 2;
    }
  }, [active]);

  return (
    <div className="tour-controls">
      <div className="tour-pager">
        <div className="tour-arrows">
          <Button size="icon" variant="ghost" aria-label="上一张" onClick={() => select(active - 1)}><ArrowLeft /></Button>
          <Button size="icon" variant="ghost" aria-label="下一张" onClick={() => select(active + 1)}><ArrowRight /></Button>
        </div>
        <div className="tour-current" aria-live={playing ? 'off' : 'polite'} aria-atomic="true">
          <b>{pad(active + 1)}</b><span className="tour-slash">/</span>{pad(scenes.length)}
          <span className="tour-name" title={scenes[active].title}>{scenes[active].title}</span>
        </div>
        <Button size="icon" variant="ghost" className="tour-play" aria-label={playing ? '暂停轮播' : '自动轮播'} onClick={toggle}>
          {playing ? <Pause /> : <Play />}
        </Button>
      </div>
      <div className="tour-strip" ref={strip} role="group" aria-label="选择照片">
        {scenes.map((scene, i) => (
          <button key={scene.image} type="button" className="tour-thumb" aria-label={`查看${scene.title}`}
            aria-pressed={active === i} onClick={() => select(i)}>
            <img src={scene.link ? scene.image : undefined} data-src={scene.link ? undefined : scene.image}
              onError={() => failed(scene)} loading={i ? 'lazy' : 'eager'} alt="" draggable={false} />
          </button>
        ))}
      </div>
    </div>
  );
}

/** 放大后用拖拽查看细节，移动范围由原图与窗口的实际交集决定。 */
function TourPhoto({ scenes, active, select, failed }: {
  scenes: Scene[]; active: number; select: (index: number) => void; failed: (scene: Scene) => void;
}) {
  const scene = scenes[active];
  const link = scene.link;
  const [image, setImage] = useState(scene.image);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const photo = useRef<HTMLImageElement>(null);
  const resize = (factor: number) => {
    setZoom(factor);
    setOffset({ x: 0, y: 0 });
  };
  // 切图时只重置照片的位置，保留键盘当前聚焦的按钮。
  if (image !== scene.image) {
    setImage(scene.image);
    resize(1);
  }
  useEffect(() => {
    drag.current = null;
    const center = () => setOffset({ x: 0, y: 0 });
    window.addEventListener('resize', center);
    return () => window.removeEventListener('resize', center);
  }, [scene.image]);
  const pan = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || !photo.current) return;
    if (zoom === 1) {
      // 允许从热点上起滑，手势成立后将抬起事件交给照片，避免误点热点。
      if (swipeDirection(event.clientX - start.x, event.clientY - start.y)) {
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      return;
    }
    const { naturalWidth, naturalHeight } = photo.current;
    if (!naturalWidth || !naturalHeight) return;
    const { clientWidth, clientHeight } = event.currentTarget;
    const fit = Math.min(clientWidth / naturalWidth, clientHeight / naturalHeight);
    const clamp = (n: number, dim: number, viewport: number) => {
      const limit = Math.max(0, dim * fit * zoom - viewport) / 2;
      return Math.min(limit, Math.max(-limit, n));
    };
    setOffset({
      x: clamp(start.left + event.clientX - start.x, naturalWidth, clientWidth),
      y: clamp(start.top + event.clientY - start.y, naturalHeight, clientHeight),
    });
  };
  return (
    <>
      <div className="viewer-photo" data-zoomed={zoom > 1}
        onPointerDown={e => {
          if (!e.isPrimary || e.button !== 0) return;
          if (!(e.target as Element).closest('button')) e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, left: offset.x, top: offset.y };
        }}
        onPointerMove={pan}
        onPointerCancel={() => { drag.current = null; }}
        onPointerUp={e => {
          const start = drag.current;
          drag.current = null;
          if (!start || zoom !== 1) return;
          const direction = swipeDirection(e.clientX - start.x, e.clientY - start.y);
          if (direction) select(active + direction);
        }}
        onDoubleClick={e => { if (!(e.target as Element).closest('button')) resize(zoom === 1 ? 2 : 1); }}>
        <img className="viewer-backdrop" src={scene.image} alt="" draggable={false} />
        <img ref={photo} className="viewer-original" src={scene.image} onError={() => failed(scene)} alt={scene.alt} draggable={false}
          style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${zoom})` }} />
        {zoom === 1 && link && (
          <div className="viewer-markers">
            <Hotspot link={link} title={scenes[link.to].title} select={select} />
          </div>
        )}
      </div>
      <div className="viewer-zoom">
        <Button variant="ghost" size="icon" aria-label="缩小" aria-disabled={zoom === 1} onClick={() => { if (zoom > 1) resize(zoom - .5); }}><Minus /></Button>
        <button type="button" aria-label="恢复原始大小" onClick={() => resize(1)}>{zoom * 100}%</button>
        <Button variant="ghost" size="icon" aria-label="放大" aria-disabled={zoom === 3} onClick={() => { if (zoom < 3) resize(zoom + .5); }}><Plus /></Button>
      </div>
    </>
  );
}

export default function SpaceTour({ banners }: { banners: BannerRow[] }) {
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set());
  const scenes = useMemo(() => getTourScenes(banners).filter(s => !broken.has(s.image)), [banners, broken]);
  const [current, setCurrent] = useState(scenes[0].image);
  const [previous, setPrevious] = useState<Scene>();
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const stage = useParallax(open);
  const gesture = useRef<{ x: number; y: number } | null>(null);
  const active = Math.max(0, scenes.findIndex(s => s.image === current));
  const scene = scenes[active];
  const link = scene.link;
  const failed = (item: Scene) => {
    // 只移除损坏的后台图片。实拍点的固定索引与链接保持不变。
    if (!item.link) setBroken(prev => prev.has(item.image) ? prev : new Set(prev).add(item.image));
  };
  const select = (next: number) => {
    setPlaying(false);
    const target = scenes[stepIndex(next, scenes.length, 0)];
    if (target !== scene) {
      setPrevious(scene);
      setCurrent(target.image);
    }
  };

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setPrevious(scene);
      setCurrent(scenes[stepIndex(active, scenes.length, 1)].image);
    }, HERO_AUTOPLAY_MS);
    return () => window.clearInterval(timer);
  }, [playing, scenes, scene, active]);

  const keys = (e: KeyboardEvent) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      select(active + (e.key === 'ArrowLeft' ? -1 : 1));
    }
  };
  const controls = <GalleryControls scenes={scenes} active={active} select={select}
    playing={playing} failed={failed} toggle={() => setPlaying(p => !p)} />;

  return (
    <Dialog open={open} onOpenChange={next => { setOpen(next); setPlaying(false); }}>
      <section className="space-tour" ref={stage} aria-label="集智社区空间导览" onKeyDown={keys}
        onPointerDown={e => {
          if (e.button || !e.isPrimary || (e.target as Element).closest('button,a,.tour-strip')) return;
          gesture.current = { x: e.clientX, y: e.clientY };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerCancel={() => { gesture.current = null; }}
        onPointerUp={e => {
          if (!gesture.current) return;
          const direction = swipeDirection(e.clientX - gesture.current.x, e.clientY - gesture.current.y);
          gesture.current = null;
          if (direction) select(active + direction);
        }}>
        <div className="tour-landscape">
          <div className="tour-pan">
            {previous && previous.image !== scene.image && !broken.has(previous.image) && (
              <img src={previous.image} alt="" aria-hidden="true" className="tour-frame"
                style={{ objectPosition: `${previous.focus}% center` }} draggable={false} />
            )}
            <img key={scene.image} src={scene.image} alt={scene.alt} aria-hidden="false"
              className="tour-frame" style={{ objectPosition: `${scene.focus}% center` }}
              onLoad={event => { event.currentTarget.dataset.ready = 'true'; }}
              onError={() => failed(scene)} onAnimationEnd={() => setPrevious(undefined)}
              fetchPriority="high" draggable={false} />
          </div>
        </div>
        <div className="tour-copy">
          <div className="tour-location"><MapPin aria-hidden="true" />北京 · 丰台<span />大健康 + AI</div>
          <h1>集智 <em>AI</em><br />OPC 社区</h1>
          <p>为一人公司和创业团队，连接空间、算力与订单。</p>
          <div className="tour-actions">
            <DialogTrigger asChild>
              <Button className="tour-start"><Box aria-hidden="true" />空间漫游</Button>
            </DialogTrigger>
            <Link href="/about">了解社区<ArrowUpRight aria-hidden="true" /></Link>
          </div>
        </div>
        {link && <Hotspot link={link} title={scenes[link.to].title} select={select} />}
        {controls}
      </section>
      <DialogContent className="space-viewer" showCloseButton={false} onKeyDown={keys}>
        <div className="viewer-heading">
          <div>
            <DialogTitle className="viewer-title">{scene.title}</DialogTitle>
            <DialogDescription className="viewer-help">左右切换照片，放大后可拖动查看细节</DialogDescription>
          </div>
          <DialogClose asChild><Button size="icon" variant="ghost" aria-label="退出漫游"><X /></Button></DialogClose>
        </div>
        <TourPhoto scenes={scenes} active={active} select={select} failed={failed} />
        {controls}
      </DialogContent>
    </Dialog>
  );
}

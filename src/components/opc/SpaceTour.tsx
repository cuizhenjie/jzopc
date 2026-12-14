'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Box, Crop, Maximize2, MapPin, Minus, Pause, Play, Plus, X } from 'lucide-react';
import { Button } from '@/components/admin/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/admin/ui/dialog';
import type { BannerRow } from '@/lib/opc/blocks-runtime';
import { HERO_AUTOPLAY_MS, stepIndex } from '@/lib/opc/hero-carousel';
import { HERO_SIZES, getTourScenes, moveCamera, neutralCamera, photoFrame, projectHotspot, swipeDirection, touchSpan, type Camera, type Point, type Scene, type Size } from '@/lib/opc/space-tour';
import './space-tour.css';

const pad = (n: number) => String(n).padStart(2, '0');

/** 缩略条与全屏模糊底图一律用小图；后台配图没有小图就回落原图。 */
const thumbOf = (item: Scene) => item.thumb ?? item.image;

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
      const progress = Math.min(1, scroll / rect.height);
      el.style.setProperty('--lift', -progress * 68 + 'px');
      el.style.setProperty('--copy-opacity', String(Math.max(.45, 1 - progress * .95)));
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
      for (const name of ['--pan-x', '--pan-y', '--push', '--lift', '--copy-opacity']) el.style.removeProperty(name);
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

function Hotspot({ link, title, enter, marker }: {
  marker?: ReturnType<typeof projectHotspot>;
  link: NonNullable<Scene['link']>; title: string; enter: (origin: Point) => void;
}) {
  return (
    <button className="tour-hotspot" data-reverse={marker?.reverse} type="button" onClick={event => {
        const button = event.currentTarget;
        const stage = button.closest('.space-tour, .viewer-photo')!;
        const base = (stage.querySelector('.tour-pan') ?? stage).getBoundingClientRect();
        const dot = button.querySelector('.tour-dot')!.getBoundingClientRect();
        enter({
          x: (dot.left + dot.width / 2 - base.left) / base.width * 100,
          y: (dot.top + dot.height / 2 - base.top) / base.height * 100,
        });
      }}
      style={{ '--x': marker ? marker.x + 'px' : link.x + '%', '--y': link.y + '%' } as CSSProperties}>
      <span className="tour-dot"><Plus aria-hidden="true" /></span>
      <span className="tour-destination">{title}<ArrowUpRight aria-hidden="true" /></span>
    </button>
  );
}

function GalleryControls({ scenes, active, select, move, playing, toggle, failed }: {
  scenes: Scene[]; active: number; select: (index: number) => void; move: Navigate;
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
      {playing && <span aria-hidden="true" className="tour-progress" />}
      <div className="tour-pager">
        <div className="tour-arrows">
          <Button size="icon" variant="ghost" aria-label="上一张" onClick={() => move(-1)}><ArrowLeft /></Button>
          <Button size="icon" variant="ghost" aria-label="下一张" onClick={() => move(1)}><ArrowRight /></Button>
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
            <img src={scene.link ? thumbOf(scene) : undefined} data-src={scene.link ? undefined : thumbOf(scene)}
              onError={() => failed(scene)} loading={i ? 'lazy' : 'eager'} alt="" draggable={false} />
          </button>
        ))}
      </div>
    </div>
  );
}

type Change = { previous: Scene; direction: number; origin?: Point };
type Navigate = (step: number, origin?: Point, automatic?: boolean) => void;

function motionStyle(change?: Change) {
  return {
    '--shift': change ? change.direction * 14 + 'px' : '0px',
    '--origin': change?.origin ? `${change.origin.x}% ${change.origin.y}%` : 'center',
  } as CSSProperties;
}

type Gesture = {
  camera: Camera;
  center: Point;
  distance?: number;
  swipe: boolean;
};

function TourPhoto({ scenes, active, move, change, stop }: {
  scenes: Scene[]; active: number; move: Navigate; change?: Change; stop: () => void;
}) {
  const scene = scenes[active];
  const [view, setView] = useState<Size>({ width: 0, height: 0 });
  const [full, setFull] = useState(false);
  const [camera, setCamera] = useState(neutralCamera);
  const [image, setImage] = useState(scene.image);
  const [ratio, setRatio] = useState(16 / 9);
  const [lastStyle, setLastStyle] = useState<CSSProperties>();
  const viewport = useRef<HTMLDivElement>(null);
  const fingers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | null>(null);
  const framed = !!scene.link && view.width < view.height;
  const frameFor = (item?: Scene) => !full && item?.link
    ? photoFrame(view, ratio, item.focus, item.link.x)
    : photoFrame(view, ratio);
  const frame = frameFor(scene);
  const { zoom } = camera;
  const photoStyle = (bounds: ReturnType<typeof photoFrame>) => ({
    width: bounds.width, height: bounds.height,
    transform: `translate3d(${bounds.x + camera.x}px, ${camera.y}px, 0) scale(${zoom})`,
  });
  // 旧图保留切换前的构图和放大位置，工具栏、热点保持原节点与焦点。
  if (image !== scene.image) {
    setLastStyle(photoStyle(frameFor(change?.previous)));
    setImage(scene.image);
    setCamera(neutralCamera);
    setRatio(16 / 9);
  }

  useEffect(() => {
    const el = viewport.current!;
    const measure = () => {
      setView({ width: el.clientWidth, height: el.clientHeight });
      setCamera(neutralCamera);
      fingers.current.clear();
      gesture.current = null;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    fingers.current.clear();
    gesture.current = null;
  }, [image]);

  const resize = (value: number, point = { x: 0, y: 0 }) => {
    stop();
    setCamera(moveCamera(view, frame, camera, point, point, value));
  };
  useEffect(() => {
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (!['+', '=', '-', '0'].includes(event.key)) return;
      event.preventDefault();
      resize(event.key === '0' ? 1 : zoom + (event.key === '-' ? -.5 : .5));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const position = (e: {clientX: number; clientY: number}) => ({
    x: e.clientX - view.width / 2, y: e.clientY - view.height / 2,
  });
  const start = (e: PointerEvent<HTMLDivElement>) => {
    const points = fingers.current;
    if (e.button !== 0 || points.size >= 2) return;
    stop();
    points.set(e.pointerId, position(e));
    const [a, b] = points.values();
    if (b) {
      for (const id of points.keys()) e.currentTarget.setPointerCapture(id);
      gesture.current = { ...touchSpan(a, b), camera, swipe: false };
    } else {
      if (!(e.target as Element).closest('button')) e.currentTarget.setPointerCapture(e.pointerId);
      gesture.current = { center: a, camera, swipe: zoom === 1 };
    }
  };
  const pan = (e: PointerEvent<HTMLDivElement>) => {
    const points = fingers.current;
    const initial = gesture.current;
    if (!initial || !points.has(e.pointerId)) return;
    points.set(e.pointerId, position(e));
    const [a, b] = points.values();
    if (b && initial.distance) {
      const span = touchSpan(a, b);
      setCamera(moveCamera(view, frame, initial.camera, initial.center, span.center,
        initial.camera.zoom * span.distance / initial.distance));
    } else if (initial.swipe) {
      if (swipeDirection(a.x - initial.center.x, a.y - initial.center.y)) e.currentTarget.setPointerCapture(e.pointerId);
    } else {
      setCamera(moveCamera(view, frame, initial.camera, initial.center, a, initial.camera.zoom));
    }
  };
  const end = (e: PointerEvent<HTMLDivElement>) => {
    const initial = gesture.current;
    if (!initial || !fingers.current.delete(e.pointerId)) return;
    const [remaining] = fingers.current.values();
    gesture.current = remaining ? { camera, center: remaining, swipe: false } : null;
    if (initial.swipe && e.type === 'pointerup') {
      const point = position(e);
      const direction = swipeDirection(point.x - initial.center.x, point.y - initial.center.y);
      if (direction) move(direction);
    }
  };
  return (
    <>
      <div className="viewer-photo" ref={viewport} data-zoomed={zoom > 1}
        style={motionStyle(change)} data-change={change && (change.origin ? 'enter' : 'slide')}
        onPointerDown={start} onPointerMove={pan} onPointerCancel={end} onPointerUp={end}
        onDoubleClick={e => { if (!(e.target as Element).closest('button')) resize(zoom === 1 ? 2 : 1, position(e)); }}>
        {change && (
          <div className="viewer-layer tour-outgoing" aria-hidden="true" key={'old-' + change.previous.image}>
            <img className="viewer-backdrop" src={thumbOf(change.previous)} alt="" draggable={false} />
            <img className="viewer-original" src={change.previous.image} alt="" style={lastStyle} draggable={false} />
          </div>
        )}
        <div className="viewer-layer tour-incoming" key={scene.image}>
          <img className="viewer-backdrop" src={thumbOf(scene)} alt="" draggable={false} />
          <img className="viewer-original" src={scene.image} alt={scene.alt} draggable={false}
            onLoad={e => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)} style={photoStyle(frame)} />
        </div>
        {zoom === 1 && scene.link && (
          <div className="viewer-markers" style={{ width: Math.min(view.width, frame.width), height: frame.height }}>
            <Hotspot link={scene.link} marker={projectHotspot(frame, view, scene.link.x)}
              title={scenes[scene.link.to].title} enter={p => move(scene.link!.to - active, p)} />
          </div>
        )}
      </div>
      {framed && (
        <button type="button" className="viewer-fit" aria-pressed={full}
          onClick={() => { resize(1); setFull(!full); }}>
          {full ? <Crop /> : <Maximize2 />}{full ? '焦点视图' : '查看全图'}
        </button>
      )}
      <div className="viewer-zoom">
        <Button variant="ghost" size="icon" aria-label="缩小" aria-disabled={zoom === 1} onClick={() => { if (zoom > 1) resize(zoom - .5); }}><Minus /></Button>
        <button type="button" aria-label="恢复原始大小" onClick={() => resize(1)}>{Math.round(zoom * 100)}%</button>
        <Button variant="ghost" size="icon" aria-label="放大" aria-disabled={zoom === 3} onClick={() => { if (zoom < 3) resize(zoom + .5); }}><Plus /></Button>
      </div>
    </>
  );
}

export default function SpaceTour({ banners }: { banners: BannerRow[] }) {
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set());
  const scenes = useMemo(() => getTourScenes(banners).filter(s => !broken.has(s.image)), [banners, broken]);
  const [current, setCurrent] = useState(scenes[0].image);
  const [change, setChange] = useState<Change>();
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [motion, setMotion] = useState(false);
  const stage = useParallax(open);
  const viewer = useRef<HTMLDivElement>(null);
  const gesture = useRef<Point | null>(null);
  const request = useRef(0);
  const pending = useRef<string | null>(null);
  const active = Math.max(0, scenes.findIndex(s => s.image === current));
  const scene = scenes[active];
  const link = scene.link;
  const failed = (item: Scene) => {
    // 只移除损坏的后台图片。实拍点的固定索引与链接保持不变。
    if (!item.link) setBroken(prev => prev.has(item.image) ? prev : new Set(prev).add(item.image));
  };
  const stop = () => {
    request.current++;
    pending.current = null;
    setPlaying(false);
  };

  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: no-preference)');
    const update = () => {
      const enabled = media.matches && !new URLSearchParams(location.search).has('noanim');
      setMotion(enabled);
      if (!enabled) setChange(undefined);
    };
    update();
    media.addEventListener('change', update);
    return () => {
      media.removeEventListener('change', update);
      request.current++;
    };
  }, []);
  useEffect(() => {
    if (!change) return;
    const done = window.setTimeout(() => setChange(undefined), 680);
    return () => clearTimeout(done);
  }, [change]);

  // 相对步进以最近一次请求为基准，缩略图和热点则始终指向确定的场景。
  const select = async (target: Scene, direction: number, origin?: Point, automatic = false) => {
    if (!automatic) stop();
    if (target === scene) return;
    const version = ++request.current;
    pending.current = target.image;
    const photo = new Image();
    // 与首屏同一套候选，避免切换瞬间换成另一档分辨率。
    if (target.srcSet) {
      photo.srcset = target.srcSet;
      photo.sizes = HERO_SIZES;
    }
    photo.src = target.image;
    try {
      await photo.decode();
    } catch {
      if (version !== request.current) return;
      pending.current = null;
      failed(target);
      if (target.link) setPlaying(false);
      return;
    }
    if (version !== request.current) return;
    pending.current = null;
    setChange(motion ? { previous: scene, direction, origin } : undefined);
    setCurrent(target.image);
  };
  const move: Navigate = (step, origin, automatic) => {
    const cursor = origin ? -1 : scenes.findIndex(item => item.image === pending.current);
    const target = scenes[stepIndex(cursor < 0 ? active : cursor, scenes.length, step)];
    void select(target, Math.sign(step), origin, automatic);
  };

  useEffect(() => {
    if (!playing) return;
    const el = open ? viewer.current : stage.current;
    let elapsed = 0;
    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      if (!document.hidden) elapsed += Math.max(0, now - last);
      last = now;
      if (motion) el?.style.setProperty('--elapsed', String(Math.min(1, elapsed / HERO_AUTOPLAY_MS)));
      if (elapsed >= HERO_AUTOPLAY_MS) move(1, undefined, true);
      else frame = requestAnimationFrame(tick);
    };
    const resume = () => { last = performance.now(); };
    document.addEventListener('visibilitychange', resume);
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', resume);
      el?.style.removeProperty('--elapsed');
    };
  }, [playing, open, scenes, active, motion]);

  const keys = (e: KeyboardEvent) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      move(e.key === 'ArrowLeft' ? -1 : 1);
    }
  };
  const controls = <GalleryControls scenes={scenes} active={active} move={move}
    select={i => void select(scenes[i], Math.sign(i - active))}
    playing={playing} failed={failed} toggle={() => { stop(); setPlaying(!playing); }} />;

  return (
    <Dialog open={open} onOpenChange={next => { stop(); setChange(undefined); setOpen(next); }}>
      <section className="space-tour" data-motion={motion} ref={stage} aria-label="集智社区空间导览" onKeyDown={keys}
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
          if (direction) move(direction);
        }}>
        <div className="tour-landscape">
          <div className="tour-pan" style={motionStyle(change)} data-change={!open && change ? (change.origin ? 'enter' : 'slide') : undefined}>
            {change && !open && (
              <img key={'old-' + change.previous.image} src={change.previous.image} srcSet={change.previous.srcSet} sizes={HERO_SIZES} alt="" aria-hidden="true"
                className="tour-frame tour-outgoing" style={{ objectPosition: `${change.previous.focus}% center` }} draggable={false} />
            )}
            <img key={scene.image} src={scene.image} srcSet={scene.srcSet} sizes={HERO_SIZES} alt={scene.alt} aria-hidden="false"
              className="tour-frame tour-incoming" style={{ objectPosition: `${scene.focus}% center` }}
              onError={() => failed(scene)} fetchPriority="high" draggable={false} />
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
        {link && <Hotspot link={link} title={scenes[link.to].title} enter={p => move(link.to - active, p)} />}
        {controls}
      </section>
      <DialogContent className="space-viewer" ref={viewer} data-motion={motion} showCloseButton={false} onKeyDown={keys}>
        <div className="viewer-heading">
          <div>
            <DialogTitle className="viewer-title">{scene.title}</DialogTitle>
            <DialogDescription className="viewer-help">
              <span>左右切换照片，放大后可拖动查看细节</span>
              <span>左右滑动切换，双指缩放</span>
            </DialogDescription>
          </div>
          <DialogClose asChild><Button size="icon" variant="ghost" aria-label="退出漫游"><X /></Button></DialogClose>
        </div>
        <TourPhoto scenes={scenes} active={active} move={move} change={change} stop={stop} />
        {controls}
      </DialogContent>
    </Dialog>
  );
}

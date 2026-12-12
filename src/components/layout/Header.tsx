'use client';

import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { navigationMatchesPath, publicNavigation } from '@/lib/site/navigation';

const navigation = publicNavigation.filter((item) => !item.cta);
const apply = publicNavigation.find((item) => item.cta)!;

const CHEVRON = (
  <svg className="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m6 9 6 6 6-6" />
  </svg>
);

/** 首页照片上使用透明顶栏，滚动后与内页共用实底导航。 */
export default function Header() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [solid, setSolid] = useState(false);
  const menu = useRef<HTMLUListElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      setSolid(window.scrollY > 12);
    };
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [pathname]);

  // 用一条共享的下划线跟随一级菜单。二级链接的焦点也归到所属一级项。
  useEffect(() => {
    const list = menu.current;
    if (!list) return;
    const active = list.querySelector<HTMLElement>('[aria-current="page"]');
    const position = (item: HTMLElement | null) => {
      list.toggleAttribute('data-indicator', !!item);
      if (!item) return;
      list.style.setProperty('--indicator-x', `${item.offsetLeft + 10}px`);
      list.style.setProperty('--indicator-w', `${Math.max(0, item.offsetWidth - 20)}px`);
    };
    const defaultItem = () => list.querySelector(':focus-visible')?.closest('li') ?? active?.parentElement ?? null;
    const sync = () => position(list.querySelector<HTMLElement>('li:hover') ?? defaultItem());
    const follow = (event: Event) => {
      if (event.target instanceof Element) position(event.target.closest('li') ?? defaultItem());
    };
    const reset = () => position(defaultItem());
    const observer = new ResizeObserver(sync);
    observer.observe(list);
    list.addEventListener('pointerover', follow);
    list.addEventListener('pointerleave', reset);
    list.addEventListener('focusin', follow);
    list.addEventListener('focusout', sync);
    sync();
    return () => {
      observer.disconnect();
      list.removeEventListener('pointerover', follow);
      list.removeEventListener('pointerleave', reset);
      list.removeEventListener('focusin', follow);
      list.removeEventListener('focusout', sync);
    };
  }, [pathname]);

  // 路由变化收起移动端抽屉
  useEffect(() => { setOpen(false); }, [pathname]);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1121px)');
    const close = () => { if (desktop.matches) setOpen(false); };
    desktop.addEventListener('change', close);
    return () => desktop.removeEventListener('change', close);
  }, []);

  // 菜单的链接在打开期间固定，Tab 和 Shift+Tab 在首尾之间循环。
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const links = drawer.current?.querySelectorAll<HTMLAnchorElement>('a[href]');
    const first = links?.[0];
    const last = links?.[links.length - 1];
    first?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        toggle.current?.focus();
        return;
      }
      if (event.key !== 'Tab' || !first || !last) return;
      const active = document.activeElement;
      if (!drawer.current?.contains(active) || active === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const floating = pathname === '/' && !solid && !open;
  const navClass = ['nav', floating ? 'nav--float' : '', solid ? 'is-solid' : ''].filter(Boolean).join(' ');

  return (
    <>
      <header className={navClass}>
        <div className="nav__in">
          <Link className="brand" href="/" aria-label="集智 AI OPC 社区 首页" onClick={() => setOpen(false)}>
            <img className="brand__mark" src="/opc/reference/img/logo-icon.png" alt="集智 AI OPC 社区" width={40} height={40} />
            <span className="brand__txt">
              <span className="brand__cn">集智 <span style={{ color: '#3D8BFF' }}>AI</span></span>
              <span className="brand__en">JIZHI · AI</span>
            </span>
          </Link>
          <nav aria-label="主导航">
            <ul ref={menu} className="menu" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {navigation.map((item) => {
                const active = navigationMatchesPath(pathname, item.href);
                return (
                  <li key={item.href}>
                    <Link className={`mlink${active ? ' is-active' : ''}`} href={item.href} aria-current={active ? 'page' : undefined}>
                      {item.label}
                      {!!item.children?.length && CHEVRON}
                    </Link>
                    {!!item.children?.length && (
                      <div className="drop">
                        {item.children.map((child) => (
                          <Link href={child.href} key={child.href}>{child.label}</Link>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </nav>
          <Link className="btn btn--primary btn--sm nav__cta" href={apply.href} onClick={() => setOpen(false)}>
            {apply.label}<ArrowUpRight aria-hidden="true" />
          </Link>
          <button
            ref={toggle}
            type="button"
            aria-controls="mnav"
            className={`burger${open ? ' on' : ''}`}
            aria-label={open ? '关闭菜单' : '打开菜单'}
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            <span />
          </button>
        </div>
      </header>

      <div className={`mnav${open ? ' on' : ''}`} ref={drawer} id="mnav" inert={!open}
        onClick={(event) => { if ((event.target as HTMLElement).closest('a')) setOpen(false); }}>
        {navigation.map((item) => (
          <div key={item.href}>
            <Link href={item.href}>{item.label}</Link>
            {item.children?.map((child) => (
              <Link className="sub" href={child.href} key={child.href}>{child.label}</Link>
            ))}
          </div>
        ))}
        <Link className="btn btn--primary" href={apply.href}>{apply.label}</Link>
      </div>
    </>
  );
}

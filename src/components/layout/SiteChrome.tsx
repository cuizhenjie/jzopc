'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp } from 'lucide-react';
import Header from './Header';
import Footer from './Footer';
import JsonLd from '@/components/ui/JsonLd';
import { publicChromeMode } from '@/lib/site/navigation';

/**
 * 公开站外壳。
 *
 * `.opc-site` 是**参考站样式的作用域根**：/opc/reference/main.css 的所有选择器
 * 都被编译期加了 `.opc-site` 前缀（见 scripts/build-opc-reference.mjs），
 * 因此后台（Tailwind）与运营区完全不受参考站全局重置影响。
 */
export default function SiteChrome({ children, legacyEntities }: { children: React.ReactNode; legacyEntities?: Record<string, unknown>[] }) {
  const pathname = usePathname();
  const mode = publicChromeMode(pathname);
  const independent = mode === 'independent';
  const site = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = site.current;
    if (!root) return;
    const noAnim = new URLSearchParams(window.location.search).has('noanim');
    // 首次打开时从已绘制的时间点衔接，脚本加载过晚就跳过，避免文字先出现再消失。
    const firstPaint = performance.getEntriesByName('first-contentful-paint')[0];
    const initial = !root.hasAttribute('data-opc-motion') && !root.hasAttribute('data-opc-noanim');
    const elapsed = initial && firstPaint ? performance.now() - firstPaint.startTime : 0;
    root.style.setProperty('--opc-entry-offset', `${-Math.max(0, Math.round(elapsed))}ms`);
    root.toggleAttribute('data-opc-noanim', noAnim);
    root.toggleAttribute('data-opc-motion', !noAnim);
  }, [pathname]);

  if (independent) {
    return <main id="main" className="opc-independent">{children}</main>;
  }

  return (
    <div ref={site} className="opc-site" data-route={pathname}>
      {legacyEntities ? <JsonLd data={legacyEntities} /> : null}
      <Header />
      <main id="main">{children}</main>
      <Footer />
      <BackToTop />
    </div>
  );
}

function BackToTop() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const sync = () => setVisible(window.scrollY > 700);
    sync();
    window.addEventListener('scroll', sync, { passive: true });
    return () => window.removeEventListener('scroll', sync);
  }, []);

  const scrollToTop = () => {
    const instant = new URLSearchParams(window.location.search).has('noanim')
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: instant ? 'instant' : 'smooth' });
  };

  return (
    <button className={`totop${visible ? ' on' : ''}`} type="button" aria-label="回到顶部"
      onClick={scrollToTop}>
      <ArrowUp aria-hidden="true" />
    </button>
  );
}

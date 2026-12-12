'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, Bot, FileText, MessageCircle, BriefcaseBusiness, UsersRound } from 'lucide-react';
import type { Service } from '@/lib/opc/service-showcase';
import './service-showcase.css';

const number = (index: number) => String(index + 1).padStart(2, '0');

function SceneAccent({ effect }: { effect: string }) {
  if (effect === 'agent') return (
    <span className="service-flow" aria-hidden="true">
      <FileText /><i /><Bot /><i /><MessageCircle />
    </span>
  );
  if (effect === 'market') return (
    <span className="service-flow service-match" aria-hidden="true">
      <BriefcaseBusiness /><i /><i /><UsersRound />
    </span>
  );
  if (effect === 'capital') return (
    <span className="service-growth" aria-hidden="true"><i /><i /><i /><i /><i /></span>
  );
  return null;
}

export default function ServiceShowcase({ items }: { items: Service[] }) {
  const [active, setActive] = useState(0);
  const [ready, setReady] = useState(false);
  const detailLink = useRef<HTMLAnchorElement>(null);
  useEffect(() => setReady(true), []);
  const current = items[active];

  return (
    <div className="eight service-showcase">
      <div className="service-visual" id="service-preview">
        {items.map((item, index) => (
          <img key={item.href} className="service-scene" src={item.image} alt=""
            loading="lazy" decoding="async" data-selected={index === active} data-scene={item.effect} />
        ))}
        <SceneAccent key={current.effect} effect={current.effect} />
        <span className="service-index" aria-hidden="true">
          {number(active)}<i><span style={{ transform: `scaleX(${(active + 1) / items.length})` }} /></i>{number(items.length - 1)}
        </span>
        <div className="service-copy" aria-live="polite" aria-atomic="true">
          <div key={current.href}>
            <h3>{current.title}</h3>
            {current.keywords.map(line => <p key={line}>{line}</p>)}
          </div>
          <a ref={detailLink} href={current.href} className="service-cta" aria-label={`查看${current.title}详情`}>
            查看详情 <ArrowRight size={19} aria-hidden="true" />
          </a>
        </div>
      </div>
      <ul className="service-list" aria-label="六大赋能">
        {items.map(({ href, title, benefit }, index) => {
          const label = (
            <>
              <span className="service-no" aria-hidden="true">{number(index)}</span>
              <span className="service-title">{title}</span>
              <span className="service-benefit">{benefit}</span>
            </>
          );
          return (
            <li key={href} className="service-row" data-selected={index === active}
              onPointerMove={event => {
                if (event.pointerType === 'mouse' && document.activeElement !== detailLink.current) setActive(index);
              }}
              onFocus={() => setActive(index)}>
              {ready ? (
                <button type="button" className="service-select" aria-controls="service-preview"
                  aria-pressed={index === active} onClick={() => setActive(index)}>
                  {label}
                </button>
              ) : (
                <a className="service-select" href={href}>{label}</a>
              )}
              <a className="service-link" href={href} aria-label={`前往${title}`}>
                <ArrowUpRight size={23} strokeWidth={1.7} aria-hidden="true" />
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

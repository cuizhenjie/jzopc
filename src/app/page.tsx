import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { replicaMetadata } from '@/components/opc/ReplicaPage';
import ReferenceInteractions from '@/components/opc/ReferenceInteractions';
import ServiceShowcase from '@/components/opc/ServiceShowcase';
import { splitServiceShowcase } from '@/lib/opc/service-showcase';
import SpaceTour from '@/components/opc/SpaceTour';
import { getRuntimeReplicaPage } from '@/lib/opc/blocks-runtime';

/**
 * 首页：五处实拍空间与后台发布的 Banner 共用一个导览。
 *   首屏下方统计     ← site_stats（后台「统计数字」模块）
 *   社区动态四卡     ← news_posts（最新 4 条）
 * 后台保存后 revalidatePath('/') 立即失效，另有 ISR 300s 兜底。
 */
export const revalidate = 300;

export const metadata: Metadata = replicaMetadata('/');

export default async function HomePage() {
  const page = await getRuntimeReplicaPage('/');
  if (!page) notFound();
  const services = splitServiceShowcase(page.html);
  return (
    <div className="opc-replica" data-opc-replica>
      {page.tourBanners && <SpaceTour banners={page.tourBanners} />}
      {services ? (
        <div id="opc-page-content" data-opc-page={page.path}>
          <div dangerouslySetInnerHTML={{ __html: services.before }} />
          <section className="sec" id="eight" aria-labelledby="services-title">
            <div className="wrap">
              <div className="shead">
                <span className="eyebrow">{services.eyebrow}</span>
                <h2 id="services-title">{services.title}</h2>
              </div>
              <ServiceShowcase items={services.items} />
            </div>
          </section>
          <div dangerouslySetInnerHTML={{ __html: services.after }} />
        </div>
      ) : (
        <div id="opc-page-content" data-opc-page={page.path} dangerouslySetInnerHTML={{ __html: page.html }} />
      )}
      <ReferenceInteractions route={page.path} />
    </div>
  );
}

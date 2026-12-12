import Link from 'next/link';
import { site } from '@/lib/site/config';

/** 参考站页脚：结构与 class 对齐参考站 DOM（.ft / .ft__top / .ft__links / .ft__ct）。 */
export default function Footer() {
  const year = new Date().getFullYear();
  return (
    <footer className="ft">
      <div className="wrap">
        <div className="ft__top">
          <div>
            <Link className="brand" href="/">
              <img className="brand__mark" src="/opc/reference/img/logo-icon.png" alt="集智 AI OPC 社区" width={40} height={40} />
              <span className="brand__txt">
                <span className="brand__cn">集智 <span style={{ color: '#3FE0F8' }}>AI</span></span>
                <span className="brand__en">JIZHI · AI</span>
              </span>
            </Link>
            <p className="ft__desc">
              集智 · 大健康+AI OPC 社区<br />
              健康管理 · AI 赋能 · 社区连接
            </p>
          </div>

          <div>
            <h5>平台</h5>
            <ul className="ft__links">
              <li><Link href="/health">大健康+AI</Link></li>
              <li><Link href="/empower">六大赋能</Link></li>
              <li><Link href="/market">供需发布</Link></li>
              <li><Link href="/growth">流量赋能</Link></li>
              <li><Link href="/academy">集智商学院</Link></li>
            </ul>
          </div>

          <div>
            <h5>了解我们</h5>
            <ul className="ft__links">
              <li><Link href="/about#intro">集智简介</Link></li>
              <li><Link href="/about#who">服务对象</Link></li>
              <li><Link href="/news">社区动态</Link></li>
            </ul>
          </div>

          <div>
            <h5>联系我们</h5>
            <ul className="ft__ct">
              <li>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z" />
                  <circle cx="12" cy="10" r="3" />
                </svg>
                <span>{site.address} · 首期 {site.area}</span>
              </li>
              {/* 对外电话：site.contact.phone 为空即整行不渲染（2026-12-10 撤下原 400 号码，新号到位后填配置即可恢复） */}
              {site.contact.phone && (
                <li>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.2 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.9.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />
                  </svg>
                  <span>{site.contact.phone}</span>
                </li>
              )}
              <li>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 2" />
                </svg>
                <span>周一至周五 9:30 – 18:00</span>
              </li>
              <li style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12 }}>
                {/* 企业微信客服二维码（2026-11-19）：白底图贴深色页脚，加白衬与圆角 */}
                <img
                  src="/images/wechat-work-qr.png"
                  alt="企业微信客服二维码"
                  width={72}
                  height={72}
                  style={{ display: 'block', width: 72, height: 72, borderRadius: 8, background: '#ffffff', padding: 4 }}
                />
                <span>
                  企业微信客服
                  <br />
                  <span style={{ opacity: 0.72, fontSize: 12.5 }}>扫码添加 · 咨询入驻</span>
                </span>
              </li>
            </ul>
          </div>
        </div>

        <div className="ft__bt">
          <span>© {year} {site.company}　保留所有权利</span>
          {/* 版心外侧放不下悬浮的回顶按钮时，给它留出点击空间。 */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 whitespace-nowrap max-[1312px]:pr-14">
            <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">
              {site.icp}
            </a>
            <a
              href={site.publicSecurityFiling.href}
              className="inline-flex items-center gap-1"
              target="_blank"
              rel="noopener noreferrer"
            >
              <img src="/images/mps-beian.png" width={18} height={20} alt="" />
              {site.publicSecurityFiling.label}
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}

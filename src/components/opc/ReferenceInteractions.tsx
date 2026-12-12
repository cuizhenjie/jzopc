'use client';

import { useEffect } from 'react';
import {
  LEAD_ENDPOINT,
  buildApplyLeadPayload,
  buildMarketLeadPayload,
  filterAgents,
  type MarketFormValues,
} from '@/lib/opc/form-payload';
import { formatAttachmentSize, leadAttachmentError } from '@/lib/lead/attachment';
import {
  LeadAttachmentAbortError,
  uploadLeadAttachment,
} from '@/lib/opc/lead-attachment-client';
import { countStat, entranceDelay } from '@/lib/opc/scroll-motion';
import { mountHeroCarousel } from '@/lib/opc/hero-carousel';

/**
 * 参考站客户端行为层（2026-11-10 全站复刻）。
 *
 * 页面主体是**烘焙快照**（dangerouslySetInnerHTML 注入），不是 React 管理的 DOM，
 * 因此这里按参考站的 vanilla 语义直接操作 DOM —— 与参考站行为一致，
 * 且不存在 hydration 不一致风险。
 *
 * 移植的行为：
 *   - 滚动进场（.rv → .vis，带 data-d 阶梯延迟）
 *   - 数字滚动（社区统计的数值文本）
 *   - 社区动态类目筛选（[data-news-filter]；卡片跳转交给原生链接）
 *   - 智能体目录：分类 chips + 关键词搜索 + 显示更多（#agentChips/#agentGrid/#agentCount/#agentMore）
 *   - 供需发布：需求/供给双 Tab + 表单校验 + 提交并提示成功/失败（#sdNeed/#sdGive/#sdOut 状态框）
 *   - 入驻意向表：校验 + 提交到后台线索接口（#joinForm/#joinOk）；
 *     「项目介绍资料」选填附件选文件即上传（#joinFileField），提交时只带上传票据
 *   - 首页首屏轮播：左右切换、底部步骤条、自动播放（.hero）
 *
 * 与参考站的差异（**刻意**）：
 *   1. 入驻表单与供需表单**直连后台**（POST /api/leads），不再只写 localStorage；
 *   2. 智能体目录数据由后台 agents 表渲染（见 blocks-runtime），此处只负责筛选交互。
 */

function isReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 快照预置 .vis。只给视口下方的内容加临时状态，首屏、锚点与无脚本阅读保持原样。 */
function mountEntrances(root: HTMLElement, noAnim: boolean) {
  const revealTargets = root.querySelectorAll<HTMLElement>('.rv');
  if (!('IntersectionObserver' in window) || noAnim || isReducedMotion()) {
    revealTargets.forEach((el) => el.classList.add('vis'));
    return;
  }

  const motion = new AbortController();
  const { signal } = motion;
  const targets = new Set<HTMLElement>();
  // 首页整组版面较高，抵消预备位置的 24px 下移，原位置触及视口即可开始。
  const options = root.querySelector('[data-opc-page="/"]')
    ? { threshold: 0, rootMargin: '0px 0px 24px 0px' }
    : { threshold: 0.12, rootMargin: '0px 0px -8% 0px' };
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const el = entry.target as HTMLElement;
      if (!entry.isIntersecting || !targets.has(el)) continue;
      io.unobserve(el);
      const delay = Number(el.getAttribute('data-d') ?? '0') * 70 || entranceDelay(el);
      el.style.transitionDelay = `${delay}ms`;
      el.dataset.opcEnter = 'running';
      if (el.matches('.hstat')) countStat(el, delay, signal);
    }
  }, options);

  const release = (el: HTMLElement) => {
    if (!targets.delete(el)) return;
    io.unobserve(el);
    delete el.dataset.opcEnter;
    el.style.removeProperty('transition-delay');
  };
  const finish = () => {
    io.disconnect();
    motion.abort();
    targets.forEach(release);
  };

  // 整组进场的服务区交互由自身负责。新闻图文分开，避免父子叠加位移。
  revealTargets.forEach((el) => {
    el.classList.add('vis');
    if (!el.matches('#eight .card, #eight .chain, .ncard, .rv .rv')) targets.add(el);
  });
  root.querySelectorAll<HTMLElement>([
    '.community-stats .hstat', '#health .shead', '#health .hlist li', '#health .hacts',
    '#eight .shead', '#eight .eight', '.ncard__ph', '.ncard__bd', '.cta__in > div',
  ].join(',')).forEach((el) => targets.add(el));

  // 分开读布局、写状态，避免长列表反复触发布局计算。
  targets.forEach((el) => {
    if (el.getBoundingClientRect().top < window.innerHeight || el.matches(':target, :target *, :focus-within')) {
      targets.delete(el);
    }
  });
  targets.forEach((el) => {
    el.dataset.opcEnter = 'ready';
    io.observe(el);
  });

  root.addEventListener('transitionend', (event) => {
    if (event.propertyName === 'translate' && event.target instanceof HTMLElement) release(event.target);
  }, { signal });
  const revealAt = (target: Element | null) => {
    if (!target) return;
    targets.forEach((el) => {
      if (el.contains(target) || target.contains(el)) release(el);
    });
  };
  root.addEventListener('focusin', (event) => {
    if (event.target instanceof Element) revealAt(event.target.closest('.ncard') ?? event.target);
  }, { signal });
  window.addEventListener('hashchange', () => revealAt(root.querySelector(':target')), { signal });
  window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', finish, { signal });
  return finish;
}

/**
 * 入驻意向表提交成功后的提示面板（2026-11-24）。
 *
 * 布局问题：表单提交后被 display:none 隐藏，左栏只剩提示框；而 .split 默认
 * align-items:center —— 左栏作为整列居中项，会被右栏「OPC 入驻要求 / 入驻权益 /
 * 空间地址」这摞长卡片顶到中下部，左上留出一大片空白。
 *
 * 这里改成顶部对齐（与「OPC 入驻要求」卡片顶部看齐）+ 面板等高 + 内容上下居中；
 * 文案全部用 textContent 写入（不拼 HTML），机构名 / 联系人只当纯文本。
 */
function showJoinSuccess(joinOk: HTMLElement, orgName: string, contact: string): void {
  joinOk.textContent = '';
  // 分两次 add：样式契约测试只认单参 classList 调用（防死规则的类名采集）
  joinOk.classList.add('on');
  joinOk.classList.add('okbox--done');

  const icon = document.createElement('span');
  icon.classList.add('okbox__ic');
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '✓';

  const title = document.createElement('b');
  title.classList.add('okbox__t');
  title.textContent = '入驻意向已提交';

  const detail = document.createElement('span');
  detail.classList.add('okbox__d');
  const who = contact || '您';
  detail.textContent = orgName
    ? `「${orgName}」我们将在 2 个工作日内与 ${who} 联系。`
    : `我们将在 2 个工作日内与 ${who} 联系。`;

  joinOk.append(icon, title, detail);
}

/**
 * 让提示面板与右栏「OPC 入驻要求」卡片顶部看齐、等高（内容因此上下居中）。
 *
 * 只在两栏并排时等高：≤1080px 两栏堆叠（见 main.css 的 .split 断点），
 * 此时提示面板在卡片上方，不该被撑成空壳。卡片高度会随字体加载变化，
 * 所以用 ResizeObserver 跟着重算；返回清理函数，由 effect 的 cleanup 回收。
 */
function alignJoinPanel(joinOk: HTMLElement): () => void {
  const split = joinOk.closest('.split');
  if (!split) return () => {};
  split.classList.add('join-done');
  const reqCard = split.querySelector<HTMLElement>('.jblk');
  if (!reqCard) return () => {};
  const sync = () => {
    const sideBySide = window.matchMedia('(min-width: 1081px)').matches;
    joinOk.style.minHeight = sideBySide
      ? `${Math.round(reqCard.getBoundingClientRect().height)}px`
      : '';
  };
  sync();
  const observer = new ResizeObserver(sync);
  observer.observe(reqCard);
  // 字体加载完卡片高度会变，再对齐一次
  document.fonts?.ready.then(sync).catch(() => {});
  return () => observer.disconnect();
}

export default function ReferenceInteractions({ route }: { route: string }) {
  useEffect(() => {
    const noAnim = /noanim/.test(window.location.search);
    // QA 钩子：?noanim 时关停首屏编排/轮播入场动画（见 extension.css 的 [data-opc-noanim]），
    // 让截图测试不受进行中的 animation 影响。用属性而非 class：opc-content 测试会校验
    // 扩展样式引用的每个类都存在于烘焙 DOM，运行时类会被判为死规则。
    const root = document.querySelector<HTMLElement>('[data-opc-replica]');
    if (noAnim) root?.setAttribute('data-opc-noanim', '');
    const cleanupEntrances = root && mountEntrances(root, noAnim);
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const behavior = () => noAnim || isReducedMotion() ? 'instant' : 'smooth';
    const focusError = (form: HTMLFormElement) => {
      const first = form.querySelector<HTMLElement>('.bad');
      first?.querySelector<HTMLElement>('input,select,textarea')?.focus({ preventScroll: true });
      first?.scrollIntoView({ behavior: behavior(), block: 'center' });
    };

    /* ---------- 社区动态：类目筛选（卡片头由原生链接跳转详情） ---------- */
    const filterButtons = Array.from(document.querySelectorAll<HTMLElement>('[data-news-filter]'));
    if (filterButtons.length) {
      filterButtons.forEach((button) => {
        button.addEventListener('click', () => {
          filterButtons.forEach((b) => b.classList.remove('on'));
          button.classList.add('on');
          const key = button.getAttribute('data-news-filter') ?? 'all';
          document.querySelectorAll<HTMLElement>('[data-news-cat]').forEach((el) => {
            const match = key === 'all' || el.getAttribute('data-news-cat') === key;
            el.style.display = match ? '' : 'none';
          });
        }, { signal });
      });
    }

    /* ---------- 智能体目录：分类 + 搜索 ---------- */
    const grid = document.getElementById('agentGrid');
    const chips = document.getElementById('agentChips');
    const countEl = document.getElementById('agentCount');
    const moreBtn = document.getElementById('agentMore');
    const searchInput = document.getElementById('agentSearch') as HTMLInputElement | null;
    if (grid) {
      const cards = Array.from(grid.querySelectorAll<HTMLElement>('.acard'));
      let current = 'all';
      let keyword = '';
      let limit = 36;

      const render = () => {
        // 筛选规则（分类同值比对 + 关键词命中）由纯函数实现，
        // 组件只负责把 DOM 卡片摊平成可比较的数据。
        const matched = filterAgents(
          cards.map((card) => ({
            card,
            text: card.textContent ?? '',
            search: card.getAttribute('data-opc-search') ?? '',
            categories: card.getAttribute('data-opc-categories') ?? '',
          })),
          current,
          keyword,
        ).map((entry) => entry.card);
        cards.forEach((card) => {
          card.style.display = 'none';
        });
        matched.slice(0, limit).forEach((card) => {
          card.style.display = '';
        });
        if (countEl) countEl.textContent = String(matched.length);
        if (moreBtn) {
          moreBtn.style.display = matched.length > limit ? '' : 'none';
          const label = moreBtn.querySelector('span');
          if (label) label.textContent = `显示更多（还有 ${Math.max(0, matched.length - limit)} 个）`;
        }
      };

      chips?.addEventListener('click', (event) => {
        const button = (event.target as HTMLElement).closest<HTMLElement>('.chip');
        if (!button) return;
        chips.querySelectorAll('.chip').forEach((b) => b.classList.remove('on'));
        button.classList.add('on');
        current = button.getAttribute('data-cat') ?? 'all';
        limit = 36;
        render();
      }, { signal });

      searchInput?.addEventListener('input', () => {
        keyword = searchInput.value.trim().toLowerCase();
        limit = 36;
        render();
      }, { signal });

      moreBtn?.addEventListener('click', () => {
        limit += 36;
        render();
      }, { signal });

      render();
    }

    /* ---------- 供需发布：双 Tab + 表单 + 提交状态 ---------- */
    const sdTabs = Array.from(document.querySelectorAll<HTMLElement>('.sdtabs__b'));
    const sdForms = {
      need: document.getElementById('sdNeed') as HTMLFormElement | null,
      give: document.getElementById('sdGive') as HTMLFormElement | null,
    };
    /** 提交结果状态框（okbox，成功 / 失败共用，文案由 JS 写入）。 */
    const sdOut = document.getElementById('sdOut');
    sdOut?.setAttribute('role', 'status');

    const picked = (form: HTMLFormElement, name: string): string[] =>
      Array.from(form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]:checked`)).map((i) => i.value);

    const valueOf = (form: HTMLFormElement, name: string): string => {
      const el = form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[name="${name}"]`);
      return el ? (el.value ?? '').trim() : '';
    };

    const markBad = (el: Element, bad: boolean): boolean => {
      const wrap = el.closest('.field');
      wrap?.classList.toggle('bad', bad);
      return !bad;
    };

    const validateSd = (form: HTMLFormElement, isNeed: boolean): boolean => {
      let ok = true;
      form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[required]').forEach((el) => {
        // select 的占位项「请选择」value 非空，普通空值检查拦不住——按未选处理
        const placeholderSelected = el instanceof HTMLSelectElement && el.value === '请选择';
        ok = markBad(el, placeholderSelected || !(el.value ?? '').trim()) && ok;
      });
      // 服务端按 11 位手机号校验（contactType=phone），这里提前拦截，避免提交后才报错
      const tel = form.querySelector<HTMLInputElement>('[name="tel"]');
      if (tel && tel.value.trim() && !/^1[3-9]\d{9}$/.test(tel.value.trim())) {
        ok = markBad(tel, true) && ok;
      }
      const detail = form.querySelector<HTMLTextAreaElement>(isNeed ? '[name="detail"]' : '[name="product"]');
      if (detail) ok = markBad(detail, (detail.value ?? '').trim().length < 20) && ok;
      const group = isNeed ? 'needtype' : 'givetype';
      const box = form.querySelector(`input[name="${group}"]`);
      if (box) ok = markBad(box, picked(form, group).length === 0) && ok;
      if (!isNeed) {
        const way = form.querySelector('input[name="giveway"]');
        if (way) ok = markBad(way, picked(form, 'giveway').length === 0) && ok;
      }
      return ok;
    };

    /** 把表单读成取值面（字段名与参考站 form 的 name 属性一致）。 */
    const sdValues = (form: HTMLFormElement, isNeed: boolean): MarketFormValues => ({
      org: valueOf(form, 'org'),
      oneline: valueOf(form, 'oneline'),
      contact: valueOf(form, 'contact'),
      tel: valueOf(form, 'tel'),
      needTypes: picked(form, 'needtype'),
      detail: valueOf(form, 'detail'),
      budget: valueOf(form, 'budget'),
      when: valueOf(form, 'when'),
      giveTypes: picked(form, 'givetype'),
      product: valueOf(form, 'product'),
      boundary: valueOf(form, 'boundary'),
      giveWays: picked(form, 'giveway'),
      price: valueOf(form, 'price'),
      scope: valueOf(form, 'scope'),
    });

    /** 点亮 / 熄灭提交状态框（textContent 写入，不拼 HTML）。 */
    const showSdStatus = (text: string, success = false) => {
      if (!sdOut) return;
      sdOut.dataset.result = success ? 'success' : 'error';
      sdOut.textContent = text;
      sdOut.classList.add('on');
      sdOut.scrollIntoView({ behavior: behavior(), block: 'center' });
    };
    const clearSdStatus = () => {
      sdOut?.classList.remove('on');
      if (sdOut) sdOut.textContent = '';
    };

    const selectSdTab = (kind: 'need' | 'give') => {
      sdTabs.forEach((other) => {
        const on = (other.getAttribute('data-sd') ?? '') === kind;
        other.classList.toggle('on', on);
        other.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      if (sdForms.need) sdForms.need.hidden = kind !== 'need';
      if (sdForms.give) sdForms.give.hidden = kind !== 'give';
      // 换 Tab 熄灭上一张表单留下的提交状态（.on 控制 okbox 显隐）
      clearSdStatus();
    };

    sdTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        selectSdTab(tab.getAttribute('data-sd') === 'give' ? 'give' : 'need');
      }, { signal });
    });

    /* ---------- 供需 Tab 与入口锚点同步（#publish-need / #publish-give） ----------
     * 首屏两个 CTA 由编译期拆成两个语义锚点（见 build-opc-reference.mjs），
     * 这里让 hash 决定初始 Tab：点「我要发布需求」直达需求表单。
     * 浏览器原生锚点滚动找不到这两个 id（区块仍是 #publish），不会抢跳转，
     * 滚动定位统一交给这里的 scrollIntoView。 */
    const SD_HASH_TABS: Record<string, 'need' | 'give'> = {
      '#publish-need': 'need',
      '#publish-give': 'give',
    };
    const applySdHash = () => {
      const kind = SD_HASH_TABS[window.location.hash];
      if (!kind) return;
      selectSdTab(kind);
      document.getElementById('publish')?.scrollIntoView({ behavior: behavior() });
    };
    applySdHash();
    window.addEventListener('hashchange', applySdHash);
    document
      .querySelectorAll<HTMLAnchorElement>('a[href="#publish-need"], a[href="#publish-give"]')
      .forEach((cta) => {
        cta.addEventListener('click', (event) => {
          event.preventDefault();
          window.history.pushState(null, '', cta.getAttribute('href'));
          applySdHash();
        }, { signal });
      });

    Object.entries(sdForms).forEach(([key, form]) => {
      if (!form) return;
      const isNeed = key === 'need';
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
        if (button?.disabled) return;
        if (!validateSd(form, isNeed)) {
          focusError(form);
          return;
        }
        const originalContent = Array.from(button?.childNodes ?? []);
        clearSdStatus();
        if (button) {
          button.disabled = true;
          button.textContent = '提交中…';
        }
        // 直连后台：供需发布进入线索池，由运营在后台跟进并上架。
        // 2026-11-11 起**只提示成功 / 失败**，不再回显「卡片已生成」文案卡。
        try {
          const response = await fetch(LEAD_ENDPOINT, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(buildMarketLeadPayload(isNeed ? 'need' : 'give', sdValues(form, isNeed))),
          });
          const result = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string };
          if (signal.aborted) return;
          if (!response.ok || !result.ok) throw new Error(result.message || '提交失败');
          showSdStatus('✓ 提交成功，已进入社区线索池，待运营审核上架后对接。', true);
        } catch (error) {
          if (signal.aborted) return;
          const reason = error instanceof Error ? error.message : '网络异常，请稍后重试';
          showSdStatus(`提交失败：${reason}。表单内容仍保留，可重试或直接联系社区对接人。`);
        } finally {
          if (button) {
            button.disabled = false;
            button.replaceChildren(...originalContent);
          }
        }
      }, { signal });
      form.querySelectorAll('input,select,textarea').forEach((el) => {
        el.addEventListener('input', () => {
          el.closest('.field')?.classList.remove('bad');
        }, { signal });
      });
    });

    /* ---------- 入驻意向表：校验 + 提交后台 ---------- */
    const joinForm = document.getElementById('joinForm') as HTMLFormElement | null;
    const joinOk = document.getElementById('joinOk');
    joinOk?.setAttribute('role', 'status');
    // 提交成功后提示面板要贴着右栏卡片走，尺寸观察器得在 effect 卸载时回收
    let disposeJoinPanel: (() => void) | null = null;
    if (joinForm) {
      const fieldOf = (el: Element): HTMLElement | null =>
        (el.closest('.field') as HTMLElement | null) ?? (el.closest('.checks') as HTMLElement | null);

      /* ---------- 项目介绍资料（选填附件）：选文件即上传，提交时只带票据 ----------
       * 字段是编译期注入的（build-opc-reference.mjs 的 appendJoinAttachmentField），
       * 状态全部用类表达（样式在 extension.css）：
       *   jfile--busy 上传中（显示进度条）· jfile--done 已上传 · bad 校验 / 上传失败。
       * 三条不变量（提交处理依赖）：
       *   attachmentToken  已上传成功的票据；没选 / 已移除 = ''
       *   attachmentBusy   正在上传 → 不许提交
       *   attachmentBroken 选了文件但没传成 → 不处理就不许提交（不能悄悄丢掉用户要附的资料） */
      const fileField = document.getElementById('joinFileField');
      const fileInput = document.getElementById('joinFileInput') as HTMLInputElement | null;
      const fileName = document.getElementById('joinFileName');
      const fileMsg = document.getElementById('joinFileMsg');
      const fileRemove = document.getElementById('joinFileRemove');
      const fileFill = fileField?.querySelector<HTMLElement>('.jfile__fill') ?? null;

      let attachmentToken = '';
      let attachmentBusy = false;
      let attachmentBroken = false;
      /** 每次选文件 / 移除递增；上一笔上传的迟到回调凭它作废 */
      let attachmentRun = 0;
      let attachmentAbort: AbortController | null = null;

      const setFileState = (state: 'idle' | 'busy' | 'done' | 'bad', text: string) => {
        fileField?.classList.toggle('jfile--busy', state === 'busy');
        fileField?.classList.toggle('jfile--done', state === 'done');
        fileField?.classList.toggle('bad', state === 'bad');
        if (fileMsg) fileMsg.textContent = text;
      };

      /** 清空附件：中止在传的那笔、丢弃票据、回到未选文件的样子 */
      const resetAttachment = () => {
        attachmentRun += 1;
        attachmentAbort?.abort();
        attachmentAbort = null;
        attachmentToken = '';
        attachmentBusy = false;
        attachmentBroken = false;
        if (fileInput) fileInput.value = '';
        if (fileName) fileName.textContent = '点击选择文件';
        if (fileFill) fileFill.style.width = '0%';
        setFileState('idle', '');
      };

      const startAttachmentUpload = async (file: File) => {
        if (fileName) fileName.textContent = file.name;

        // 预检（格式 / 大小）不过就不发请求：直接标红，必须换文件或移除后才能提交
        const problem = leadAttachmentError(file.name, file.size);
        if (problem) {
          attachmentRun += 1;
          attachmentAbort?.abort();
          attachmentAbort = null;
          attachmentToken = '';
          attachmentBusy = false;
          attachmentBroken = true;
          if (fileFill) fileFill.style.width = '0%';
          setFileState('bad', problem);
          return;
        }

        // 换了文件：上一笔还在传的作废
        attachmentAbort?.abort();
        const abort = new AbortController();
        attachmentAbort = abort;
        const run = ++attachmentRun;
        attachmentToken = '';
        attachmentBroken = false;
        attachmentBusy = true;
        if (fileFill) fileFill.style.width = '0%';
        setFileState('busy', `上传中：${file.name}`);

        try {
          const uploaded = await uploadLeadAttachment(file, {
            signal: abort.signal,
            onProgress: (ratio) => {
              if (run === attachmentRun && fileFill) fileFill.style.width = `${Math.round(ratio * 100)}%`;
            },
          });
          // 上传期间用户换了文件 / 点了移除：这一笔已作废
          if (run !== attachmentRun) return;
          attachmentToken = uploaded.token;
          attachmentBusy = false;
          if (fileFill) fileFill.style.width = '100%';
          if (fileName) fileName.textContent = uploaded.name;
          setFileState('done', `已上传：${uploaded.name}（${formatAttachmentSize(uploaded.size)}）`);
        } catch (error) {
          if (run !== attachmentRun || error instanceof LeadAttachmentAbortError) return;
          attachmentBusy = false;
          attachmentBroken = true;
          if (fileFill) fileFill.style.width = '0%';
          setFileState('bad', error instanceof Error ? error.message : '上传失败，请重试');
        }
      };

      if (fileInput) {
        fileInput.addEventListener('change', () => {
          const file = fileInput.files?.[0];
          if (file) void startAttachmentUpload(file);
        }, { signal });
      }
      fileRemove?.addEventListener('click', resetAttachment, { signal });
      signal.addEventListener('abort', () => {
        attachmentRun += 1;
        attachmentAbort?.abort();
      }, { once: true });

      joinForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (joinForm.querySelector('button[type=submit]:disabled')) return;
        joinOk?.classList.remove('on');
        let bad = false;
        joinForm.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[required]').forEach((field) => {
          const value = field instanceof HTMLInputElement && field.type === 'checkbox'
            ? field.checked
            : field.value.trim();
          const wrap = fieldOf(field);
          if (!value) {
            bad = true;
            wrap?.classList.add('bad');
          } else {
            wrap?.classList.remove('bad');
          }
        });
        const tel = joinForm.querySelector<HTMLInputElement>('[name="tel"]');
        if (tel && tel.value.trim() && !/^1[3-9]\d{9}$/.test(tel.value.trim())) {
          bad = true;
          fieldOf(tel)?.classList.add('bad');
        }
        if (bad) return focusError(joinForm);

        // 附件没就绪就不提交：还在传、或选了却没传成——提交出去等于悄悄丢掉用户要附的资料
        if (attachmentBusy) {
          setFileState('busy', '资料还在上传中，请等上传完成后再提交');
          fileField?.scrollIntoView({ behavior: behavior(), block: 'center' });
          return;
        }
        if (attachmentBroken) {
          fileField?.scrollIntoView({ behavior: behavior(), block: 'center' });
          return;
        }

        const needs = picked(joinForm, 'need');
        const payload = buildApplyLeadPayload({
          type: valueOf(joinForm, 'type'),
          size: valueOf(joinForm, 'size'),
          need: needs,
          team: valueOf(joinForm, 'team'),
          contact: valueOf(joinForm, 'contact'),
          tel: valueOf(joinForm, 'tel'),
          track: valueOf(joinForm, 'track'),
          intro: valueOf(joinForm, 'intro'),
          // 空串 = 没选附件；映射层不会把它放进载荷
          attachmentToken,
          agree: joinForm.querySelector<HTMLInputElement>('[name="agree"]')?.checked === true,
        });

        const button = joinForm.querySelector<HTMLButtonElement>('button[type="submit"], .btn--primary');
        if (button) {
          button.disabled = true;
          button.textContent = '提交中…';
        }
        try {
          const response = await fetch(LEAD_ENDPOINT, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const result = (await response.json().catch(() => ({}))) as {
            ok?: boolean;
            message?: string;
            errors?: { attachmentToken?: string };
          };
          if (signal.aborted) return;
          if (!response.ok || !result.ok) {
            // 票据失效（页面开太久 / 文件已被清理）：把用户带回上传字段重新处理，
            // 而不是只在结果框里报一句、让同一个失效票据反复提交
            const attachmentError = result.errors?.attachmentToken;
            if (attachmentError) {
              attachmentToken = '';
              attachmentBroken = true;
              setFileState('bad', attachmentError);
              fileField?.scrollIntoView({ behavior: behavior(), block: 'center' });
            }
            throw new Error(result.message || '提交失败');
          }
          joinForm.style.display = 'none';
          if (joinOk) {
            // 提示面板：与右栏「OPC 入驻要求」卡片看齐、内容上下居中
            showJoinSuccess(joinOk, payload.orgName, payload.name);
            disposeJoinPanel?.();
            disposeJoinPanel = alignJoinPanel(joinOk);
            joinOk.scrollIntoView({ behavior: behavior(), block: 'center' });
          }
        } catch (error) {
          if (signal.aborted) return;
          if (button) {
            button.disabled = false;
            button.textContent = '提交入驻意向';
          }
          if (joinOk) {
            joinOk.classList.add('on');
            joinOk.textContent = `提交失败：${error instanceof Error ? error.message : '请稍后重试'}，也可直接电话联系我们。`;
          }
        }
      }, { signal });

      joinForm.querySelectorAll('input,select,textarea').forEach((field) => {
        field.addEventListener('input', () => {
          fieldOf(field)?.classList.remove('bad');
        }, { signal });
      });
    }

    const cleanupHero = mountHeroCarousel(document);
    return () => {
      lifetime.abort();
      cleanupEntrances?.();
      if (noAnim) root?.removeAttribute('data-opc-noanim');
      window.removeEventListener('hashchange', applySdHash);
      disposeJoinPanel?.();
      cleanupHero();
    };
  }, [route]);

  return null;
}

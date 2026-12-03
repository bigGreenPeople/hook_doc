/**
 * assets/blog-widget.js
 * 通用无侵入博客组件：在任意现有单文件 HTML 专题底部引入一行即可自动获得：
 *  1) 右下角轻量悬浮工具栏（返回首页 / 实时阅读量 / 点赞 / 跳评论 / 复制链接）
 *  2) 页底自动注入：上一篇/下一篇导航 + 点赞互动栏 + Cloudflare D1 楼中楼评论区
 *  3) 零外部依赖、严格作用域 CSS，不破坏任何原文章样式与交互动画
 */
(function () {
  if (window.__BG_BLOG_WIDGET_LOADED__) return;
  window.__BG_BLOG_WIDGET_LOADED__ = true;

  // 被嵌入在 <iframe> 里（例如长文中内嵌动画）时，不注入套娃顶栏/评论区，也不重复统计阅读量
  if (window.self !== window.top) {
    document.documentElement.classList.add('bg-in-iframe');
    return;
  }

  const rawFile = (location.pathname.split('/').pop() || '').replace(/\.html$/i, '');
  const SLUG = /^[a-zA-Z0-9_-]{1,80}$/.test(rawFile) ? rawFile : 'home';
  if (SLUG === 'index' || SLUG === 'admin' || SLUG === 'home') return;

  const LS_AUTHOR = 'bg_cmt_author';
  const LS_EMAIL = 'bg_cmt_email';
  const LS_LIKED = 'bg_liked_' + SLUG;
  const SS_ADMIN = 'bg_admin_token';

  // Ensure unified blog-theme.css is loaded even if a page didn't statically link it
  if (!document.querySelector('link[href*="assets/blog-theme.css"]')) {
    const lnk = document.createElement('link');
    lnk.rel = 'stylesheet';
    lnk.href = 'assets/blog-theme.css';
    document.head.appendChild(lnk);
  }

  // Always enforce clean light theme (clear any legacy dark preference)
  document.documentElement.classList.remove('dark');
  try { localStorage.removeItem('bg_theme'); } catch {}

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderCommentText(raw) {
    // 安全渲染：先彻底 HTML 转义，再把反引号包裹内容转为 <code>，保留换行
    const safe = esc(raw);
    return safe
      .replace(/`([^`\n]{1,120})`/g, '<code>$1</code>')
      .replace(/\n/g, '<br>');
  }

  function formatTime(iso) {
    if (!iso) return '';
    const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
    if (Number.isNaN(d.getTime())) return iso;
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function avatarColor(seed) {
    const palette = ['#2563eb', '#0891b2', '#059669', '#d97706', '#e11d48', '#7c3aed', '#0d9488'];
    let h = 0;
    const s = String(seed || 'u');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return palette[h % palette.length];
  }

  // 1. Inject strictly scoped styles
  const style = document.createElement('style');
  style.textContent = `
    #bg-dock {
      position: fixed;
      right: 18px;
      bottom: 18px;
      z-index: 9990;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 10px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.9);
      backdrop-filter: blur(10px);
      border: 1px solid rgba(148, 163, 184, 0.25);
      box-shadow: 0 10px 28px rgba(15, 23, 42, 0.28);
      color: #f8fafc;
      font: 600 12.5px/1 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
    }
    #bg-dock a, #bg-dock button {
      appearance: none;
      border: 0;
      background: transparent;
      color: #e2e8f0;
      padding: 6px 9px;
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      text-decoration: none;
      cursor: pointer;
      font: inherit;
      transition: background 0.15s, color 0.15s;
    }
    #bg-dock a:hover, #bg-dock button:hover {
      background: rgba(255, 255, 255, 0.12);
      color: #fff;
    }
    #bg-dock .bg-dock-sep {
      width: 1px;
      height: 14px;
      background: rgba(148, 163, 184, 0.28);
    }
    #bg-dock .bg-dock-like.liked {
      color: #fb7185;
    }

    #bg-blog-footer {
      max-width: 960px;
      margin: 44px auto 84px;
      padding: 0 20px;
      font-family: system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif;
      color: #1e293b;
      line-height: 1.65;
    }
    #bg-blog-footer * { box-sizing: border-box; }
    #bg-blog-footer .bg-panel {
      background: #ffffff;
      border: 1px solid #dbe3ee;
      border-radius: 16px;
      padding: 24px 26px;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.06);
    }
    #bg-blog-footer .bg-pager {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 14px;
      margin-bottom: 22px;
    }
    #bg-blog-footer .bg-pg {
      display: block;
      padding: 14px 18px;
      background: #ffffff;
      border: 1px solid #dbe3ee;
      border-radius: 12px;
      text-decoration: none;
      color: #0f172a;
      transition: border-color 0.15s, transform 0.15s;
    }
    #bg-blog-footer .bg-pg:hover {
      border-color: #2563eb;
      transform: translateY(-1px);
    }
    #bg-blog-footer .bg-pg small {
      display: block;
      font-size: 12px;
      color: #64748b;
      margin-bottom: 4px;
    }
    #bg-blog-footer .bg-pg strong {
      display: block;
      font-size: 14.5px;
      color: #1d4ed8;
    }
    #bg-blog-footer .bg-pg.right { text-align: right; }

    #bg-blog-footer .bg-action-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
      padding-bottom: 18px;
      margin-bottom: 20px;
      border-bottom: 1px solid #e2e8f0;
    }
    #bg-blog-footer .bg-stat-pills {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      font: 600 13px "Cascadia Code", Consolas, monospace;
      color: #475569;
    }
    #bg-blog-footer .bg-pill {
      padding: 5px 11px;
      border-radius: 999px;
      background: #f1f5f9;
      border: 1px solid #e2e8f0;
    }
    #bg-blog-footer .bg-btns {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
    }
    #bg-blog-footer .bg-btn {
      padding: 8px 16px;
      border-radius: 999px;
      border: 1px solid #cbd5e1;
      background: #fff;
      color: #1e293b;
      font: 600 13.5px inherit;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: all 0.15s;
    }
    #bg-blog-footer .bg-btn:hover { border-color: #2563eb; color: #2563eb; }
    #bg-blog-footer .bg-btn.primary {
      background: #2563eb;
      border-color: #2563eb;
      color: #fff;
    }
    #bg-blog-footer .bg-btn.primary:hover { background: #1d4ed8; }
    #bg-blog-footer .bg-btn.liked {
      background: #fff1f2;
      border-color: #fda4af;
      color: #e11d48;
    }

    #bg-blog-footer h3.bg-cmt-title {
      margin: 0 0 14px;
      font-size: 18px;
      color: #0f172a;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    #bg-blog-footer .bg-notice {
      padding: 10px 14px;
      border-radius: 10px;
      background: #f8fafc;
      border: 1px dashed #cbd5e1;
      color: #475569;
      font-size: 13px;
      margin-bottom: 16px;
    }
    #bg-blog-footer .bg-form {
      display: grid;
      gap: 10px;
      margin-bottom: 22px;
    }
    #bg-blog-footer .bg-form-row {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
    #bg-blog-footer input[type="text"],
    #bg-blog-footer input[type="email"],
    #bg-blog-footer textarea {
      width: 100%;
      padding: 10px 12px;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      background: #f8fafc;
      color: #0f172a;
      font: 14px/1.6 inherit;
      outline: none;
      transition: border-color 0.15s, background 0.15s;
    }
    #bg-blog-footer input:focus, #bg-blog-footer textarea:focus {
      border-color: #2563eb;
      background: #fff;
    }
    #bg-blog-footer textarea { min-height: 92px; resize: vertical; }
    #bg-blog-footer .bg-reply-bar {
      display: none;
      align-items: center;
      justify-content: space-between;
      padding: 7px 12px;
      border-radius: 8px;
      background: #eff6ff;
      color: #1d4ed8;
      font-size: 13px;
    }
    #bg-blog-footer .bg-reply-bar.show { display: flex; }
    #bg-blog-footer .bg-form-foot {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
      font-size: 12.5px;
      color: #64748b;
    }
    #bg-blog-footer .bg-msg {
      font-size: 13px;
      font-weight: 600;
      min-height: 20px;
    }
    #bg-blog-footer .bg-msg.err { color: #dc2626; }
    #bg-blog-footer .bg-msg.ok { color: #059669; }

    #bg-blog-footer .bg-cmt-list { display: grid; gap: 12px; }
    #bg-blog-footer .bg-cmt-item {
      padding: 14px 16px;
      border-radius: 12px;
      border: 1px solid #e2e8f0;
      background: #fbfdff;
    }
    #bg-blog-footer .bg-cmt-item.is-reply {
      margin-left: 34px;
      background: #f8fafc;
      border-left: 3px solid #93c5fd;
    }
    #bg-blog-footer .bg-cmt-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 8px;
    }
    #bg-blog-footer .bg-cmt-user {
      display: flex;
      align-items: center;
      gap: 9px;
      flex-wrap: wrap;
    }
    #bg-blog-footer .bg-ava {
      width: 28px;
      height: 28px;
      border-radius: 50%;
      color: #fff;
      display: grid;
      place-items: center;
      font: 700 12px "Cascadia Code", monospace;
      flex-shrink: 0;
    }
    #bg-blog-footer .bg-badge {
      padding: 1px 7px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
    }
    #bg-blog-footer .bg-badge.admin { background: #fef3c7; color: #b45309; }
    #bg-blog-footer .bg-badge.pin { background: #dbeafe; color: #1d4ed8; }
    #bg-blog-footer .bg-cmt-time {
      font: 500 11.5px "Cascadia Code", monospace;
      color: #64748b;
    }
    #bg-blog-footer .bg-cmt-body {
      font-size: 14px;
      color: #1e293b;
      word-break: break-word;
    }
    #bg-blog-footer .bg-cmt-body code {
      padding: 1px 5px;
      border-radius: 4px;
      background: #e2e8f0;
      color: #0f172a;
      font: 0.9em "Cascadia Code", Consolas, monospace;
    }
    #bg-blog-footer .bg-reply-btn {
      border: 0;
      background: transparent;
      color: #2563eb;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      padding: 2px 6px;
    }
    @keyframes bg-sk-wave {
      0%   { background-position: 200% 0; }
      100% { background-position: -200% 0; }
    }
    #bg-blog-footer .bg-sk {
      display: block;
      height: 13px;
      border-radius: 6px;
      background: linear-gradient(90deg, #e8edf5 25%, #f4f7fb 50%, #e8edf5 75%);
      background-size: 200% 100%;
      animation: bg-sk-wave 1.35s ease-in-out infinite;
    }

    @media (max-width: 640px) {
      #bg-blog-footer .bg-pager,
      #bg-blog-footer .bg-form-row { grid-template-columns: 1fr; }
      #bg-blog-footer .bg-cmt-item.is-reply { margin-left: 16px; }
      #bg-dock { right: 10px; bottom: 10px; padding: 5px 8px; font-size: 12px; }
    }
  `;
  document.head.appendChild(style);

  // 2. Inject Unified Global Top Navigation Bar (matching Hugo Stack / Halo homepage)
  const nav = document.createElement('header');
  nav.id = 'bg-site-nav';
  nav.innerHTML = `
    <div class="bgn-in">
      <div class="bgn-left">
        <a class="bgn-brand" href="index.html" title="返回 bigGreenPeople 博客首页">
          <span class="bgn-ava">bG</span>
          <span>bigGreenPeople</span>
        </a>
        <span class="bgn-sep">/</span>
        <span class="bgn-crumb" id="bgn-crumb">Android Security Notes</span>
      </div>
      <div class="bgn-right">
        <a class="bgn-btn bgn-hide-sm" href="index.html">🏠 首页</a>
        <button type="button" class="bgn-btn" id="bgn-series-btn" aria-expanded="false">📚 专栏目录 ▾</button>
        <a class="bgn-btn bgn-hide-sm" href="#bg-blog-comments">💬 评论</a>
        <div class="bgn-menu" id="bgn-series-menu" role="menu"></div>
      </div>
    </div>
    <div id="bg-read-progress"></div>
  `;
  document.body.prepend(nav);

  // Series dropdown toggle
  const seriesBtn = document.getElementById('bgn-series-btn');
  const seriesMenu = document.getElementById('bgn-series-menu');
  seriesBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = seriesMenu.classList.toggle('open');
    seriesBtn.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', (e) => {
    if (!seriesMenu.contains(e.target) && e.target !== seriesBtn) {
      seriesMenu.classList.remove('open');
      seriesBtn.setAttribute('aria-expanded', 'false');
    }
  });

  // Reading progress bar
  const progBar = document.getElementById('bg-read-progress');
  let progTick = false;
  function updateProgress() {
    const doc = document.documentElement;
    const total = doc.scrollHeight - doc.clientHeight;
    const pct = total > 0 ? Math.min(100, Math.max(0, (window.scrollY / total) * 100)) : 0;
    progBar.style.width = pct.toFixed(1) + '%';
    progTick = false;
  }
  window.addEventListener('scroll', () => {
    if (progTick) return;
    progTick = true;
    requestAnimationFrame(updateProgress);
  }, { passive: true });
  updateProgress();

  // 3. Footer container (Prev/Next + Like/Share + Comments — silent PV tracking, no intrusive floating pill)
  const footer = document.createElement('section');
  footer.id = 'bg-blog-footer';
  footer.innerHTML = `
    <div class="bg-pager" id="bg-pager" style="display:none;"></div>
    <div class="bg-panel" id="bg-blog-comments">
      <div class="bg-action-bar">
        <div class="bg-btns">
          <button type="button" class="bg-btn" id="bg-like-btn">♥ 觉得有帮助</button>
          <button type="button" class="bg-btn" id="bg-share-btn">🔗 复制文章链接</button>
        </div>
        <div class="bg-btns">
          <a class="bg-btn" href="index.html">← 返回全部文章</a>
        </div>
      </div>

      <h3 class="bg-cmt-title">
        <span>💬 读者讨论与留言 <small id="bg-cmts-count" style="font-size:13px;font-weight:600;color:#64748b;"></small></span>
      </h3>
      <div class="bg-notice" id="bg-api-notice" style="display:none;"></div>

      <form class="bg-form" id="bg-cmt-form">
        <div class="bg-reply-bar" id="bg-reply-bar">
          <span id="bg-reply-label">正在回复</span>
          <button type="button" id="bg-reply-cancel" style="border:0;background:transparent;color:#1d4ed8;cursor:pointer;font-weight:700;">取消回复 ✕</button>
        </div>
        <div class="bg-form-row">
          <input type="text" id="bg-author" maxlength="32" placeholder="你的昵称 *（例如：@arm64_dev）" required>
          <input type="email" id="bg-email" maxlength="80" placeholder="邮箱（可选，仅用于生成头像色，不公开）">
        </div>
        <textarea id="bg-content" maxlength="1500" placeholder="写下你的问题、实测反馈或补充观点（支持反引号 \`代码\`）..." required></textarea>
        <div class="bg-form-foot">
          <span class="bg-msg" id="bg-form-msg">免登录即可留言，支持楼中楼回复</span>
          <button type="submit" class="bg-btn primary" id="bg-submit-btn">发表评论</button>
        </div>
      </form>

      <div class="bg-cmt-list" id="bg-cmt-list">
        <div class="bg-cmt-item"><div style="display:grid;gap:9px;"><span class="bg-sk" style="width:32%;"></span><span class="bg-sk" style="width:92%;"></span><span class="bg-sk" style="width:65%;"></span></div></div>
        <div class="bg-cmt-item"><div style="display:grid;gap:9px;"><span class="bg-sk" style="width:26%;"></span><span class="bg-sk" style="width:80%;"></span></div></div>
      </div>
    </div>
  `;
  document.body.appendChild(footer);

  // Restore saved nickname/email
  const authorIn = document.getElementById('bg-author');
  const emailIn = document.getElementById('bg-email');
  const contentIn = document.getElementById('bg-content');
  authorIn.value = localStorage.getItem(LS_AUTHOR) || '';
  emailIn.value = localStorage.getItem(LS_EMAIL) || '';

  let replyParentId = null;
  const replyBar = document.getElementById('bg-reply-bar');
  const replyLabel = document.getElementById('bg-reply-label');
  document.getElementById('bg-reply-cancel').addEventListener('click', () => {
    replyParentId = null;
    replyBar.classList.remove('show');
  });

  function markLikedUi(likes) {
    const btn = document.getElementById('bg-like-btn');
    btn.classList.add('liked');
    btn.textContent = likes > 0 ? `♥ 已点赞 (${likes})` : '♥ 已点赞';
  }
  if (localStorage.getItem(LS_LIKED) === '1') markLikedUi(0);

  // Share link
  document.getElementById('bg-share-btn').addEventListener('click', async () => {
    const btn = document.getElementById('bg-share-btn');
    try {
      await navigator.clipboard.writeText(location.href.split('#')[0]);
      btn.textContent = '✅ 已复制链接';
      setTimeout(() => (btn.textContent = '🔗 复制文章链接'), 2000);
    } catch {
      btn.textContent = '已选中地址栏';
    }
  });

  // Load Prev / Next + Series Switcher + Breadcrumb from assets/articles.json
  fetch('assets/articles.json')
    .then((r) => (r.ok ? r.json() : []))
    .then((list) => {
      if (!Array.isArray(list) || !list.length) return;
      const idx = list.findIndex((a) => a.slug === SLUG);
      if (idx !== -1) {
        const cur = list[idx];
        document.getElementById('bgn-crumb').textContent = cur.categoryLabel || cur.shortTitle || cur.title;
        const prev = idx > 0 ? list[idx - 1] : null;
        const next = idx < list.length - 1 ? list[idx + 1] : null;
        const pager = document.getElementById('bg-pager');
        if (prev || next) {
          pager.style.display = 'grid';
          pager.innerHTML = `
            ${prev ? `<a class="bg-pg" href="${esc(prev.href)}"><small>← 上一篇</small><strong>${esc(prev.shortTitle || prev.title)}</strong></a>` : '<div></div>'}
            ${next ? `<a class="bg-pg right" href="${esc(next.href)}"><small>下一篇 →</small><strong>${esc(next.shortTitle || next.title)}</strong></a>` : '<div></div>'}
          `;
        }
      }

      // Populate global series dropdown grouped by series
      const groups = [
        { key: 'frida', label: '⚡ FRIDA 17.27.5 专题' },
        { key: 'elf', label: '⚙ ELF & MINI LINKER 专题' },
        { key: 'xposed', label: '🧬 XPOSED v89 / ART 专题' },
      ];
      seriesMenu.innerHTML = groups
        .map((g) => {
          const items = list.filter((a) => a.category === g.key);
          if (!items.length) return '';
          return (
            `<div class="bgn-grp-title">${g.label}</div>` +
            items
              .map(
                (a) =>
                  `<a class="bgn-item ${a.slug === SLUG ? 'current' : ''}" href="${esc(a.href)}">${a.slug === SLUG ? '▸ ' : ''}${esc(a.shortTitle || a.title)}</a>`
              )
              .join('')
          );
        })
        .join('');
    })
    .catch(() => {});

  function showOfflineNotice(reason) {
    const el = document.getElementById('bg-api-notice');
    el.style.display = 'block';
    el.textContent = reason || '当前为离线静态预览模式，评论与点赞功能仅在正式站点生效。';
  }

  // Silently record article view + track active visible reading duration & max scroll depth for /admin.html
  let visitId = 0;
  let visibleStart = document.visibilityState === 'visible' ? Date.now() : 0;
  let accumulatedMs = 0;
  let maxScrollPct = 0;
  let lastSentSec = 0;

  function calcScrollPct() {
    const doc = document.documentElement;
    const total = doc.scrollHeight - doc.clientHeight;
    if (total <= 0) return 100;
    return Math.min(100, Math.max(0, Math.round((window.scrollY / total) * 100)));
  }

  function getActiveSeconds() {
    const extra = visibleStart > 0 ? Date.now() - visibleStart : 0;
    return Math.floor((accumulatedMs + extra) / 1000);
  }

  function flushVisitBeacon(force) {
    if (!visitId) return;
    maxScrollPct = Math.max(maxScrollPct, calcScrollPct());
    const sec = getActiveSeconds();
    if (!force && sec - lastSentSec < 5) return;
    if (sec <= 0 && maxScrollPct <= 0) return;
    lastSentSec = sec;
    const payload = JSON.stringify({
      action: 'ping',
      visit_id: visitId,
      duration_sec: sec,
      max_scroll: maxScrollPct,
    });
    if (navigator.sendBeacon) {
      navigator.sendBeacon('/api/views', new Blob([payload], { type: 'application/json' }));
    } else {
      fetch('/api/views', { method: 'POST', headers: { 'content-type': 'application/json' }, body: payload, keepalive: true }).catch(() => {});
    }
  }

  window.addEventListener('scroll', () => {
    const p = calcScrollPct();
    if (p > maxScrollPct) maxScrollPct = p;
  }, { passive: true });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (visibleStart > 0) {
        accumulatedMs += Date.now() - visibleStart;
        visibleStart = 0;
      }
      flushVisitBeacon(true);
    } else {
      visibleStart = Date.now();
    }
  });
  window.addEventListener('pagehide', () => flushVisitBeacon(true));
  setInterval(() => {
    if (document.visibilityState === 'visible') flushVisitBeacon(false);
  }, 25000);

  fetch('/api/views', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ slug: SLUG, referer: document.referrer || '' }),
  })
    .then(async (r) => {
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || !data.ok) return;
      visitId = Number(data.visit_id || 0);
      if (localStorage.getItem(LS_LIKED) === '1' && data.likes > 0) markLikedUi(data.likes);
    })
    .catch(() => {});

  // Like button handler
  document.getElementById('bg-like-btn').addEventListener('click', async () => {
    try {
      const r = await fetch('/api/likes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slug: SLUG }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || !data.ok) throw new Error(data?.error || '暂不可用');
      localStorage.setItem(LS_LIKED, '1');
      markLikedUi(data.likes || 1);
    } catch {
      showOfflineNotice('点赞功能仅在正式站点生效。');
    }
  });

  // Render comments list (top-level + replies grouped cleanly)
  function renderComments(comments) {
    const listEl = document.getElementById('bg-cmt-list');
    document.getElementById('bg-cmts-count').textContent = comments.length ? `(${comments.length})` : '';

    if (!comments.length) {
      listEl.innerHTML = '<div style="color:#64748b;font-size:13.5px;padding:8px 0;">还没有评论，来抢第一个沙发吧！</div>';
      return;
    }

    const byId = new Map(comments.map((c) => [c.id, c]));
    const roots = [];
    const childrenMap = new Map();
    for (const c of comments) {
      if (c.parent_id && byId.has(c.parent_id)) {
        if (!childrenMap.has(c.parent_id)) childrenMap.set(c.parent_id, []);
        childrenMap.get(c.parent_id).push(c);
      } else {
        roots.push(c);
      }
    }

    function cardHtml(c, isReply, replyToName) {
      const initial = (c.author || '?').trim().slice(0, 1).toUpperCase();
      const bg = avatarColor(c.email_hash || c.author);
      return `
        <div class="bg-cmt-item ${isReply ? 'is-reply' : ''}" data-cid="${c.id}">
          <div class="bg-cmt-head">
            <div class="bg-cmt-user">
              <span class="bg-ava" style="background:${bg};">${esc(initial)}</span>
              <strong>${esc(c.author)}</strong>
              ${c.is_admin ? '<span class="bg-badge admin">👑 博主</span>' : ''}
              ${c.is_pinned ? '<span class="bg-badge pin">📌 置顶</span>' : ''}
              ${replyToName ? `<span style="font-size:12px;color:#64748b;">回复 @${esc(replyToName)}</span>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="bg-cmt-time">#${c.id} · ${esc(formatTime(c.created_at))}</span>
              <button type="button" class="bg-reply-btn" data-reply-id="${c.id}" data-reply-author="${esc(c.author)}">回复</button>
            </div>
          </div>
          <div class="bg-cmt-body">${renderCommentText(c.content)}</div>
        </div>
      `;
    }

    const out = [];
    for (const r of roots) {
      out.push(cardHtml(r, false, ''));
      const replies = childrenMap.get(r.id) || [];
      for (const ch of replies) {
        out.push(cardHtml(ch, true, r.author));
      }
    }
    listEl.innerHTML = out.join('');

    listEl.querySelectorAll('.bg-reply-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        replyParentId = Number(btn.dataset.replyId);
        replyLabel.textContent = `正在回复 #${replyParentId} @${btn.dataset.replyAuthor}`;
        replyBar.classList.add('show');
        contentIn.focus();
      });
    });
  }

  async function loadComments() {
    try {
      const r = await fetch(`/api/comments?slug=${encodeURIComponent(SLUG)}`);
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || !data.ok) throw new Error(data?.error || '无后端');
      renderComments(data.comments || []);
    } catch {
      document.getElementById('bg-cmt-list').innerHTML =
        '<div style="color:#64748b;font-size:13.5px;padding:6px 0;">（静态预览环境未连接 D1 数据库；上线 Cloudflare Pages 后此处将实时展示评论）</div>';
    }
  }
  loadComments();

  // Submit comment
  document.getElementById('bg-cmt-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msgEl = document.getElementById('bg-form-msg');
    const submitBtn = document.getElementById('bg-submit-btn');
    const author = authorIn.value.trim();
    const email = emailIn.value.trim();
    const content = contentIn.value.trim();

    if (!author || content.length < 2) {
      msgEl.className = 'bg-msg err';
      msgEl.textContent = '请填写昵称且评论不少于 2 个字。';
      return;
    }

    submitBtn.disabled = true;
    msgEl.className = 'bg-msg';
    msgEl.textContent = '正在提交...';

    const headers = { 'content-type': 'application/json' };
    const savedAdminToken = sessionStorage.getItem(SS_ADMIN);
    if (savedAdminToken) headers['x-admin-token'] = savedAdminToken;

    try {
      const r = await fetch('/api/comments', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          slug: SLUG,
          author,
          email,
          content,
          parent_id: replyParentId,
        }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || !data.ok) {
        throw new Error(data?.error || '提交失败（请确认已部署至 Cloudflare Pages 并绑定 D1）');
      }
      localStorage.setItem(LS_AUTHOR, author);
      if (email) localStorage.setItem(LS_EMAIL, email);
      contentIn.value = '';
      replyParentId = null;
      replyBar.classList.remove('show');
      msgEl.className = 'bg-msg ok';
      msgEl.textContent = '✅ 评论发表成功！';
      loadComments();
    } catch (err) {
      msgEl.className = 'bg-msg err';
      msgEl.textContent = '❌ ' + (err.message || '发送失败');
    } finally {
      submitBtn.disabled = false;
    }
  });
})();

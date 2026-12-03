/**
 * assets/blog-widget.js
 * 通用无侵入全栈博客组件（支持中英文双语、/en/ 子目录兼容、专栏速切、阅读进度条、静默 PV/UV/时长统计、点赞与楼中楼评论）
 */
(function () {
  if (window.__BG_BLOG_WIDGET_LOADED__) return;
  window.__BG_BLOG_WIDGET_LOADED__ = true;

  // 被嵌入在 <iframe> 里时静默退出，不注入套娃顶栏与评论区
  if (window.self !== window.top) {
    document.documentElement.classList.add('bg-in-iframe');
    return;
  }

  const IS_EN_PAGE = /\/en\//.test(location.pathname);
  const BASE = IS_EN_PAGE ? '../' : '';
  const rawFile = (location.pathname.split('/').pop() || '').replace(/\.html$/i, '');
  const SLUG = /^[a-zA-Z0-9_-]{1,80}$/.test(rawFile) ? rawFile : 'home';
  if (SLUG === 'index' || SLUG === 'admin' || SLUG === 'home') return;

  const LS_AUTHOR = 'bg_cmt_author';
  const LS_EMAIL = 'bg_cmt_email';
  const LS_LIKED = 'bg_liked_' + SLUG;
  const LS_LANG = 'bg_lang';
  const SS_ADMIN = 'bg_admin_token';

  function detectLang() {
    if (IS_EN_PAGE) return 'en';
    try {
      const saved = localStorage.getItem(LS_LANG);
      if (saved === 'en' || saved === 'zh') return saved;
    } catch {}
    const nav = String(navigator.language || 'zh').toLowerCase();
    return nav.startsWith('zh') ? 'zh' : 'en';
  }

  let LANG = detectLang();
  const isEn = () => LANG === 'en';

  const TXT = {
    zh: {
      home: '🏠 首页',
      series: '📚 专栏目录 ▾',
      comments: '💬 评论',
      langSwitch: '🌐 EN',
      langTip: 'Switch to English',
      prev: '← 上一篇',
      next: '下一篇 →',
      helpful: '♥ 觉得有帮助',
      liked: '♥ 已点赞',
      copyLink: '🔗 复制文章链接',
      copied: '✅ 已复制链接',
      backAll: '← 返回全部文章',
      cmtTitle: '💬 读者讨论与留言',
      replying: '正在回复',
      cancelReply: '取消回复 ✕',
      phName: '你的昵称 *（例如：@arm64_dev）',
      phEmail: '邮箱（可选，仅用于生成头像色，不公开）',
      phContent: '写下你的问题、实测反馈或补充观点（支持反引号 `代码`）...',
      formHint: '免登录即可留言，支持楼中楼回复',
      submit: '发表评论',
      submitting: '正在提交...',
      emptyCmts: '还没有评论，来抢第一个沙发吧！',
      offlineCmts: '（静态预览环境未连接 D1 数据库；正式站点将实时展示评论）',
      offlineLike: '点赞功能仅在正式站点生效。',
      adminBadge: '👑 博主',
      pinBadge: '📌 置顶',
      replyBtn: '回复',
      replyTo: '回复 @',
      errShort: '请填写昵称且评论不少于 2 个字。',
      okSent: '✅ 评论发表成功！',
      grpFrida: '⚡ FRIDA 17.27.5 专题',
      grpElf: '⚙ ELF & MINI LINKER 专题',
      grpXposed: '🧬 XPOSED v89 / ART 专题',
      enBanner: '本篇英文正文正在陆续精翻中（当前可阅读完整中文版，或点右上角专栏目录查看英文版专题）。',
    },
    en: {
      home: '🏠 Home',
      series: '📚 Series ▾',
      comments: '💬 Comments',
      langSwitch: '🌐 中文',
      langTip: '切换到中文',
      prev: '← Previous',
      next: 'Next →',
      helpful: '♥ Helpful',
      liked: '♥ Liked',
      copyLink: '🔗 Copy Link',
      copied: '✅ Link Copied',
      backAll: '← All Posts',
      cmtTitle: '💬 Discussion & Comments',
      replying: 'Replying to',
      cancelReply: 'Cancel ✕',
      phName: 'Your nickname * (e.g. @arm64_dev)',
      phEmail: 'Email (optional, only for avatar color, kept private)',
      phContent: 'Share your question, device test feedback, or notes (supports inline `code`)...',
      formHint: 'No login required · Nested replies supported',
      submit: 'Post Comment',
      submitting: 'Posting...',
      emptyCmts: 'No comments yet — be the first to start the discussion!',
      offlineCmts: '(Static preview mode: comments are live on Cloudflare Pages + D1)',
      offlineLike: 'Likes are available on the live site.',
      adminBadge: '👑 Author',
      pinBadge: '📌 Pinned',
      replyBtn: 'Reply',
      replyTo: 'replied to @',
      errShort: 'Please enter a nickname and at least 2 characters.',
      okSent: '✅ Comment posted!',
      grpFrida: '⚡ FRIDA 17.27.5 SERIES',
      grpElf: '⚙ ELF & MINI LINKER SERIES',
      grpXposed: '🧬 XPOSED v89 / ART SERIES',
      enBanner: 'English full-text translation for this guide is coming soon — navigation & comments are in English.',
    },
  };
  const T = (k) => (TXT[LANG] && TXT[LANG][k]) || TXT.zh[k] || k;

  // Ensure unified blog-theme.css is loaded
  if (!document.querySelector('link[href*="assets/blog-theme.css"]')) {
    const lnk = document.createElement('link');
    lnk.rel = 'stylesheet';
    lnk.href = BASE + 'assets/blog-theme.css';
    document.head.appendChild(lnk);
  }

  // Enforce clean light theme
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
    return esc(raw)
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

  // 1. Inject strictly scoped footer styles
  const style = document.createElement('style');
  style.textContent = `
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
    #bg-blog-footer .bg-pg:hover { border-color: #2563eb; transform: translateY(-1px); }
    #bg-blog-footer .bg-pg small { display: block; font-size: 12px; color: #64748b; margin-bottom: 4px; }
    #bg-blog-footer .bg-pg strong { display: block; font-size: 14.5px; color: #1d4ed8; }
    #bg-blog-footer .bg-pg.right { text-align: right; }

    #bg-blog-footer .bg-action-bar {
      display: flex; align-items: center; justify-content: space-between;
      flex-wrap: wrap; gap: 12px;
      padding-bottom: 18px; margin-bottom: 20px;
      border-bottom: 1px solid #e2e8f0;
    }
    #bg-blog-footer .bg-btns { display: flex; gap: 10px; flex-wrap: wrap; }
    #bg-blog-footer .bg-btn {
      padding: 8px 16px; border-radius: 999px;
      border: 1px solid #cbd5e1; background: #fff; color: #1e293b;
      font: 600 13.5px inherit; cursor: pointer;
      display: inline-flex; align-items: center; gap: 6px;
      text-decoration: none; transition: all 0.15s;
    }
    #bg-blog-footer .bg-btn:hover { border-color: #2563eb; color: #2563eb; }
    #bg-blog-footer .bg-btn.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
    #bg-blog-footer .bg-btn.primary:hover { background: #1d4ed8; color: #fff; }
    #bg-blog-footer .bg-btn.liked { background: #fff1f2; border-color: #fda4af; color: #e11d48; }

    #bg-blog-footer h3.bg-cmt-title {
      margin: 0 0 14px; font-size: 18px; color: #0f172a;
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
    }
    #bg-blog-footer .bg-notice {
      padding: 10px 14px; border-radius: 10px;
      background: #f8fafc; border: 1px dashed #cbd5e1;
      color: #475569; font-size: 13px; margin-bottom: 16px;
    }
    #bg-blog-footer .bg-form { display: grid; gap: 10px; margin-bottom: 22px; }
    #bg-blog-footer .bg-form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    #bg-blog-footer input[type="text"],
    #bg-blog-footer input[type="email"],
    #bg-blog-footer textarea {
      width: 100%; padding: 10px 12px;
      border: 1px solid #cbd5e1; border-radius: 10px;
      background: #f8fafc; color: #0f172a; font: 14px/1.6 inherit; outline: none;
    }
    #bg-blog-footer input:focus, #bg-blog-footer textarea:focus { border-color: #2563eb; background: #fff; }
    #bg-blog-footer textarea { min-height: 92px; resize: vertical; }
    #bg-blog-footer .bg-reply-bar {
      display: none; align-items: center; justify-content: space-between;
      padding: 7px 12px; border-radius: 8px;
      background: #eff6ff; color: #1d4ed8; font-size: 13px;
    }
    #bg-blog-footer .bg-reply-bar.show { display: flex; }
    #bg-blog-footer .bg-form-foot {
      display: flex; justify-content: space-between; align-items: center;
      flex-wrap: wrap; gap: 10px; font-size: 12.5px; color: #64748b;
    }
    #bg-blog-footer .bg-msg { font-size: 13px; font-weight: 600; min-height: 20px; }
    #bg-blog-footer .bg-msg.err { color: #dc2626; }
    #bg-blog-footer .bg-msg.ok { color: #059669; }

    #bg-blog-footer .bg-cmt-list { display: grid; gap: 12px; }
    #bg-blog-footer .bg-cmt-item {
      padding: 14px 16px; border-radius: 12px;
      border: 1px solid #e2e8f0; background: #fbfdff;
    }
    #bg-blog-footer .bg-cmt-item.is-reply {
      margin-left: 34px; background: #f8fafc; border-left: 3px solid #93c5fd;
    }
    #bg-blog-footer .bg-cmt-head {
      display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px;
    }
    #bg-blog-footer .bg-cmt-user { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }
    #bg-blog-footer .bg-ava {
      width: 28px; height: 28px; border-radius: 50%; color: #fff;
      display: grid; place-items: center; font: 700 12px "Cascadia Code", monospace; flex-shrink: 0;
    }
    #bg-blog-footer .bg-badge { padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 700; }
    #bg-blog-footer .bg-badge.admin { background: #fef3c7; color: #b45309; }
    #bg-blog-footer .bg-badge.pin { background: #dbeafe; color: #1d4ed8; }
    #bg-blog-footer .bg-cmt-time { font: 500 11.5px "Cascadia Code", monospace; color: #64748b; }
    #bg-blog-footer .bg-cmt-body { font-size: 14px; color: #1e293b; word-break: break-word; }
    #bg-blog-footer .bg-cmt-body code {
      padding: 1px 5px; border-radius: 4px; background: #e2e8f0; color: #0f172a;
      font: 0.9em "Cascadia Code", Consolas, monospace;
    }
    #bg-blog-footer .bg-reply-btn {
      border: 0; background: transparent; color: #2563eb; font-size: 12px; font-weight: 600; cursor: pointer; padding: 2px 6px;
    }
    @keyframes bg-sk-wave {
      0% { background-position: 200% 0; }
      100% { background-position: -200% 0; }
    }
    #bg-blog-footer .bg-sk {
      display: block; height: 13px; border-radius: 6px;
      background: linear-gradient(90deg, #e8edf5 25%, #f4f7fb 50%, #e8edf5 75%);
      background-size: 200% 100%; animation: bg-sk-wave 1.35s ease-in-out infinite;
    }
    @media (max-width: 640px) {
      #bg-blog-footer .bg-pager, #bg-blog-footer .bg-form-row { grid-template-columns: 1fr; }
      #bg-blog-footer .bg-cmt-item.is-reply { margin-left: 16px; }
    }
  `;
  document.head.appendChild(style);

  // 2. Inject Unified Global Top Navigation Bar
  const nav = document.createElement('header');
  nav.id = 'bg-site-nav';
  nav.innerHTML = `
    <div class="bgn-in">
      <div class="bgn-left">
        <a class="bgn-brand" href="${BASE}index.html" title="bigGreenPeople">
          <span class="bgn-ava">bG</span>
          <span>bigGreenPeople</span>
        </a>
        <span class="bgn-sep">/</span>
        <span class="bgn-crumb" id="bgn-crumb">Android Security Notes</span>
      </div>
      <div class="bgn-right">
        <a class="bgn-btn bgn-hide-sm" id="bgn-home-link" href="${BASE}index.html"></a>
        <button type="button" class="bgn-btn" id="bgn-series-btn" aria-expanded="false"></button>
        <a class="bgn-btn bgn-hide-sm" id="bgn-cmt-link" href="#bg-blog-comments"></a>
        <button type="button" class="bgn-btn" id="bgn-lang-btn"></button>
        <div class="bgn-menu" id="bgn-series-menu" role="menu"></div>
      </div>
    </div>
    <div id="bg-read-progress"></div>
  `;
  document.body.prepend(nav);

  // 3. Inject Footer Container
  const footer = document.createElement('section');
  footer.id = 'bg-blog-footer';
  footer.innerHTML = `
    <div class="bg-pager" id="bg-pager" style="display:none;"></div>
    <div class="bg-panel" id="bg-blog-comments">
      <div class="bg-action-bar">
        <div class="bg-btns">
          <button type="button" class="bg-btn" id="bg-like-btn"></button>
          <button type="button" class="bg-btn" id="bg-share-btn"></button>
        </div>
        <div class="bg-btns">
          <a class="bg-btn" id="bg-back-all" href="${BASE}index.html"></a>
        </div>
      </div>

      <h3 class="bg-cmt-title">
        <span><span id="bg-cmt-heading"></span> <small id="bg-cmts-count" style="font-size:13px;font-weight:600;color:#64748b;"></small></span>
      </h3>
      <div class="bg-notice" id="bg-api-notice" style="display:none;"></div>

      <form class="bg-form" id="bg-cmt-form">
        <div class="bg-reply-bar" id="bg-reply-bar">
          <span id="bg-reply-label"></span>
          <button type="button" id="bg-reply-cancel" style="border:0;background:transparent;color:#1d4ed8;cursor:pointer;font-weight:700;"></button>
        </div>
        <div class="bg-form-row">
          <input type="text" id="bg-author" maxlength="32" required>
          <input type="email" id="bg-email" maxlength="80">
        </div>
        <textarea id="bg-content" maxlength="1500" required></textarea>
        <div class="bg-form-foot">
          <span class="bg-msg" id="bg-form-msg"></span>
          <button type="submit" class="bg-btn primary" id="bg-submit-btn"></button>
        </div>
      </form>

      <div class="bg-cmt-list" id="bg-cmt-list">
        <div class="bg-cmt-item"><div style="display:grid;gap:9px;"><span class="bg-sk" style="width:32%;"></span><span class="bg-sk" style="width:92%;"></span><span class="bg-sk" style="width:65%;"></span></div></div>
        <div class="bg-cmt-item"><div style="display:grid;gap:9px;"><span class="bg-sk" style="width:26%;"></span><span class="bg-sk" style="width:80%;"></span></div></div>
      </div>
    </div>
  `;
  document.body.appendChild(footer);

  const authorIn = document.getElementById('bg-author');
  const emailIn = document.getElementById('bg-email');
  const contentIn = document.getElementById('bg-content');
  authorIn.value = localStorage.getItem(LS_AUTHOR) || '';
  emailIn.value = localStorage.getItem(LS_EMAIL) || '';

  let catalogList = [];
  let cachedComments = null;
  let cachedLikes = 0;
  let replyParentId = null;

  const seriesBtn = document.getElementById('bgn-series-btn');
  const seriesMenu = document.getElementById('bgn-series-menu');
  const langBtn = document.getElementById('bgn-lang-btn');
  const replyBar = document.getElementById('bg-reply-bar');
  const replyLabel = document.getElementById('bg-reply-label');

  function artTitle(a) {
    return (isEn() && a.shortTitle_en) ? a.shortTitle_en : (a.shortTitle || a.title);
  }
  function artHref(a) {
    const rel = (isEn() && a.href_en) ? a.href_en : a.href;
    return BASE + rel;
  }

  function markLikedUi(likes) {
    const btn = document.getElementById('bg-like-btn');
    btn.classList.add('liked');
    btn.textContent = likes > 0 ? `${T('liked')} (${likes})` : T('liked');
  }

  function applyTexts() {
    document.getElementById('bgn-home-link').textContent = T('home');
    seriesBtn.textContent = T('series');
    document.getElementById('bgn-cmt-link').textContent = T('comments');
    langBtn.textContent = T('langSwitch');
    langBtn.title = T('langTip');

    const likeBtn = document.getElementById('bg-like-btn');
    if (localStorage.getItem(LS_LIKED) === '1') markLikedUi(cachedLikes);
    else likeBtn.textContent = T('helpful');

    document.getElementById('bg-share-btn').textContent = T('copyLink');
    document.getElementById('bg-back-all').textContent = T('backAll');
    document.getElementById('bg-cmt-heading').textContent = T('cmtTitle');
    document.getElementById('bg-reply-cancel').textContent = T('cancelReply');
    authorIn.placeholder = T('phName');
    emailIn.placeholder = T('phEmail');
    contentIn.placeholder = T('phContent');
    const msgEl = document.getElementById('bg-form-msg');
    if (!msgEl.classList.contains('err') && !msgEl.classList.contains('ok')) {
      msgEl.textContent = T('formHint');
    }
    document.getElementById('bg-submit-btn').textContent = T('submit');

    renderCatalogUi();
    if (cachedComments !== null) renderComments(cachedComments);
  }

  function renderCatalogUi() {
    if (!catalogList.length) return;
    const idx = catalogList.findIndex((a) => a.slug === SLUG);
    if (idx !== -1) {
      const cur = catalogList[idx];
      document.getElementById('bgn-crumb').textContent =
        (isEn() && cur.categoryLabel_en) ? cur.categoryLabel_en : (cur.categoryLabel || cur.shortTitle);

      const prev = idx > 0 ? catalogList[idx - 1] : null;
      const next = idx < catalogList.length - 1 ? catalogList[idx + 1] : null;
      const pager = document.getElementById('bg-pager');
      if (prev || next) {
        pager.style.display = 'grid';
        pager.innerHTML = `
          ${prev ? `<a class="bg-pg" href="${esc(artHref(prev))}"><small>${esc(T('prev'))}</small><strong>${esc(artTitle(prev))}</strong></a>` : '<div></div>'}
          ${next ? `<a class="bg-pg right" href="${esc(artHref(next))}"><small>${esc(T('next'))}</small><strong>${esc(artTitle(next))}</strong></a>` : '<div></div>'}
        `;
      }
    }

    const groups = [
      { key: 'frida', label: T('grpFrida') },
      { key: 'elf', label: T('grpElf') },
      { key: 'xposed', label: T('grpXposed') },
    ];
    seriesMenu.innerHTML = groups
      .map((g) => {
        const items = catalogList.filter((a) => a.category === g.key);
        if (!items.length) return '';
        return (
          `<div class="bgn-grp-title">${esc(g.label)}</div>` +
          items
            .map((a) => {
              const langBadge = isEn() ? (a.href_en ? ' <span style="font-size:10.5px;color:#059669;">[EN]</span>' : ' <span style="font-size:10.5px;color:#94a3b8;">[ZH]</span>') : '';
              return `<a class="bgn-item ${a.slug === SLUG ? 'current' : ''}" href="${esc(artHref(a))}">${a.slug === SLUG ? '▸ ' : ''}${esc(artTitle(a))}${langBadge}</a>`;
            })
            .join('')
        );
      })
      .join('');
  }

  // Language switcher: seamlessly jump between /slug.html and /en/slug.html when available!
  langBtn.addEventListener('click', () => {
    const nextLang = isEn() ? 'zh' : 'en';
    try { localStorage.setItem(LS_LANG, nextLang); } catch {}
    const cur = catalogList.find((a) => a.slug === SLUG);
    if (nextLang === 'en' && !IS_EN_PAGE && cur && cur.href_en) {
      location.href = BASE + cur.href_en + location.hash;
      return;
    }
    if (nextLang === 'zh' && IS_EN_PAGE && cur && cur.href) {
      location.href = BASE + cur.href + location.hash;
      return;
    }
    LANG = nextLang;
    applyTexts();
  });

  // Series dropdown toggle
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

  document.getElementById('bg-reply-cancel').addEventListener('click', () => {
    replyParentId = null;
    replyBar.classList.remove('show');
  });

  document.getElementById('bg-share-btn').addEventListener('click', async () => {
    const btn = document.getElementById('bg-share-btn');
    try {
      await navigator.clipboard.writeText(location.href.split('#')[0]);
      btn.textContent = T('copied');
      setTimeout(() => (btn.textContent = T('copyLink')), 2000);
    } catch {}
  });

  function showOfflineNotice(reason) {
    const el = document.getElementById('bg-api-notice');
    el.style.display = 'block';
    el.textContent = reason || T('offlineCmts');
  }

  // Load article catalog
  fetch(BASE + 'assets/articles.json')
    .then((r) => (r.ok ? r.json() : []))
    .then((list) => {
      if (Array.isArray(list)) {
        catalogList = list;
        renderCatalogUi();
      }
    })
    .catch(() => {});

  // Silent visitor analytics + active reading duration & scroll depth beacon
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
    const payload = JSON.stringify({ action: 'ping', visit_id: visitId, duration_sec: sec, max_scroll: maxScrollPct });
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
      if (visibleStart > 0) { accumulatedMs += Date.now() - visibleStart; visibleStart = 0; }
      flushVisitBeacon(true);
    } else {
      visibleStart = Date.now();
    }
  });
  window.addEventListener('pagehide', () => flushVisitBeacon(true));
  setInterval(() => { if (document.visibilityState === 'visible') flushVisitBeacon(false); }, 25000);

  fetch('/api/views', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ slug: SLUG, referer: document.referrer || '' }),
  })
    .then(async (r) => {
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || !data.ok) return;
      visitId = Number(data.visit_id || 0);
      cachedLikes = Number(data.likes || 0);
      if (localStorage.getItem(LS_LIKED) === '1' && cachedLikes > 0) markLikedUi(cachedLikes);
    })
    .catch(() => {});

  // Like button
  document.getElementById('bg-like-btn').addEventListener('click', async () => {
    try {
      const r = await fetch('/api/likes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slug: SLUG }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || !data.ok) throw new Error(data?.error || 'err');
      cachedLikes = Number(data.likes || 1);
      localStorage.setItem(LS_LIKED, '1');
      markLikedUi(cachedLikes);
    } catch {
      showOfflineNotice(T('offlineLike'));
    }
  });

  function renderComments(comments) {
    cachedComments = comments;
    const listEl = document.getElementById('bg-cmt-list');
    document.getElementById('bg-cmts-count').textContent = comments.length ? `(${comments.length})` : '';
    if (!comments.length) {
      listEl.innerHTML = `<div style="color:#64748b;font-size:13.5px;padding:8px 0;">${esc(T('emptyCmts'))}</div>`;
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
              ${c.is_admin ? `<span class="bg-badge admin">${esc(T('adminBadge'))}</span>` : ''}
              ${c.is_pinned ? `<span class="bg-badge pin">${esc(T('pinBadge'))}</span>` : ''}
              ${replyToName ? `<span style="font-size:12px;color:#64748b;">${esc(T('replyTo'))}${esc(replyToName)}</span>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="bg-cmt-time">#${c.id} · ${esc(formatTime(c.created_at))}</span>
              <button type="button" class="bg-reply-btn" data-reply-id="${c.id}" data-reply-author="${esc(c.author)}">${esc(T('replyBtn'))}</button>
            </div>
          </div>
          <div class="bg-cmt-body">${renderCommentText(c.content)}</div>
        </div>
      `;
    }

    const out = [];
    for (const r of roots) {
      out.push(cardHtml(r, false, ''));
      for (const ch of childrenMap.get(r.id) || []) out.push(cardHtml(ch, true, r.author));
    }
    listEl.innerHTML = out.join('');

    listEl.querySelectorAll('.bg-reply-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        replyParentId = Number(btn.dataset.replyId);
        replyLabel.textContent = `${T('replying')} #${replyParentId} @${btn.dataset.replyAuthor}`;
        replyBar.classList.add('show');
        contentIn.focus();
      });
    });
  }

  async function loadComments() {
    try {
      const r = await fetch(`/api/comments?slug=${encodeURIComponent(SLUG)}`);
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || !data.ok) throw new Error('offline');
      renderComments(data.comments || []);
    } catch {
      document.getElementById('bg-cmt-list').innerHTML =
        `<div style="color:#64748b;font-size:13.5px;padding:6px 0;">${esc(T('offlineCmts'))}</div>`;
    }
  }

  document.getElementById('bg-cmt-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msgEl = document.getElementById('bg-form-msg');
    const submitBtn = document.getElementById('bg-submit-btn');
    const author = authorIn.value.trim();
    const email = emailIn.value.trim();
    const content = contentIn.value.trim();

    if (!author || content.length < 2) {
      msgEl.className = 'bg-msg err';
      msgEl.textContent = T('errShort');
      return;
    }

    submitBtn.disabled = true;
    msgEl.className = 'bg-msg';
    msgEl.textContent = T('submitting');

    const headers = { 'content-type': 'application/json' };
    const savedAdminToken = sessionStorage.getItem(SS_ADMIN);
    if (savedAdminToken) headers['x-admin-token'] = savedAdminToken;

    try {
      const r = await fetch('/api/comments', {
        method: 'POST',
        headers,
        body: JSON.stringify({ slug: SLUG, author, email, content, parent_id: replyParentId }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || !data.ok) throw new Error(data?.error || 'Error');
      localStorage.setItem(LS_AUTHOR, author);
      if (email) localStorage.setItem(LS_EMAIL, email);
      contentIn.value = '';
      replyParentId = null;
      replyBar.classList.remove('show');
      msgEl.className = 'bg-msg ok';
      msgEl.textContent = T('okSent');
      loadComments();
    } catch (err) {
      msgEl.className = 'bg-msg err';
      msgEl.textContent = '❌ ' + (err.message || 'Failed');
    } finally {
      submitBtn.disabled = false;
    }
  });

  applyTexts();
  loadComments();
})();

/**
 * assets/i18n.js
 * 全站轻量化中英双语引擎（自动识别浏览器语言 + 手动一键切换 + 持久化记忆）
 */
(function (global) {
  const LS_LANG = 'bg_lang';

  function detectLang() {
    try {
      const urlLang = new URLSearchParams(location.search).get('lang');
      if (urlLang === 'en' || urlLang === 'zh') {
        localStorage.setItem(LS_LANG, urlLang);
        return urlLang;
      }
      // 若当前直接访问 /en/ 目录下的英文专题，优先视为 en
      if (/\/en\//.test(location.pathname)) {
        return 'en';
      }
      const saved = localStorage.getItem(LS_LANG);
      if (saved === 'en' || saved === 'zh') return saved;
    } catch {}
    const nav = String(navigator.language || navigator.userLanguage || 'zh').toLowerCase();
    return nav.startsWith('zh') ? 'zh' : 'en';
  }

  function setLang(lang) {
    const clean = lang === 'en' ? 'en' : 'zh';
    try { localStorage.setItem(LS_LANG, clean); } catch {}
    document.documentElement.lang = clean === 'en' ? 'en' : 'zh-CN';
    return clean;
  }

  function getArticleField(art, field, lang) {
    if (!art) return '';
    if (lang === 'en' && art[field + '_en']) return art[field + '_en'];
    return art[field] || '';
  }

  function getArticleHref(art, lang, basePrefix) {
    if (!art) return '/';
    const rel = lang === 'en' && art.href_en ? art.href_en : art.href;
    if (basePrefix !== undefined && basePrefix !== null && basePrefix !== '') {
      return basePrefix + rel;
    }
    return '/' + String(rel || '').replace(/^\/+/, '');
  }

  global.BG_I18N = {
    LS_LANG,
    detectLang,
    setLang,
    getArticleField,
    getArticleHref,
  };
})(window);

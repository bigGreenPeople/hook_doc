/**
 * functions/_shared.js
 * Cloudflare Pages Functions 共用工具模块（零外部依赖，纯标准 Web API）
 */

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

export function errorResponse(message, status = 400) {
  return jsonResponse({ ok: false, error: message }, status);
}

export function ensureDb(env) {
  if (!env || !env.DB) {
    return errorResponse(
      'D1 数据库尚未绑定：请在 Cloudflare Pages -> Settings -> Bindings 添加变量名为 DB 的 D1 数据库。',
      503
    );
  }
  return null;
}

export function sanitizeSlug(raw) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/\.html$/i, '').replace(/^\/+/, '');
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(cleaned)) return '';
  return cleaned;
}

export function clampText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

export async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(String(input || ''));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function getClientIp(request) {
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

export async function getClientIpHash(request) {
  const ip = getClientIp(request);
  const hex = await sha256Hex('hook_doc_salt_v1:' + ip);
  return hex.slice(0, 16);
}

/**
 * 从 Cloudflare 边缘节点 request.cf 自动提取访客归属地与运营商（零外部 API）
 */
export function getVisitorGeo(request) {
  const cf = request.cf || {};
  const parts = [cf.country, cf.region, cf.city].filter(Boolean);
  // 去重（如 Singapore · Singapore）
  const uniq = [...new Set(parts)];
  return {
    geo: uniq.join(' · ').slice(0, 80) || '未知地区',
    isp: String(cf.asOrganization || '').slice(0, 80),
  };
}

/**
 * 轻量解析访客操作系统与浏览器
 */
export function parseDevice(uaRaw) {
  const ua = String(uaRaw || '');
  if (!ua) return 'Unknown';
  if (/bot|spider|crawl|curl|wget|python|headless/i.test(ua)) {
    return 'Bot / CLI';
  }
  let os = 'Other';
  if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/MicroMessenger/i.test(ua)) browser = 'WeChat';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari';

  return `${os} · ${browser}`;
}

let _visitTableReady = false;

/**
 * 自动确保 visit_logs 表存在（升级老库时免手动执行 SQL）
 */
export async function ensureVisitLogsTable(env) {
  if (_visitTableReady) return;
  await env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS visit_logs (' +
      'id INTEGER PRIMARY KEY AUTOINCREMENT, ' +
      'slug TEXT NOT NULL, ' +
      "ip TEXT NOT NULL DEFAULT '', " +
      "geo TEXT NOT NULL DEFAULT '', " +
      "isp TEXT NOT NULL DEFAULT '', " +
      "device TEXT NOT NULL DEFAULT '', " +
      "referer TEXT NOT NULL DEFAULT '', " +
      'duration_sec INTEGER NOT NULL DEFAULT 0, ' +
      'max_scroll INTEGER NOT NULL DEFAULT 0, ' +
      "created_at TEXT NOT NULL DEFAULT (datetime('now')), " +
      "updated_at TEXT NOT NULL DEFAULT (datetime('now'))" +
    ')'
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_visits_created ON visit_logs (created_at DESC)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_visits_slug_ip ON visit_logs (slug, ip)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_visits_ip ON visit_logs (ip)').run();
  _visitTableReady = true;
}

/**
 * 轻量防刷冷却检查（基于 D1 rate_hits 表）
 * @returns {Promise<boolean>} true 表示允许执行并已刷新冷却时间；false 表示仍在冷却期
 */
export async function allowWithCooldown(env, hitKey, cooldownSeconds) {
  const nowSec = Math.floor(Date.now() / 1000);
  try {
    const row = await env.DB.prepare('SELECT last_ts FROM rate_hits WHERE hit_key = ?')
      .bind(hitKey)
      .first();
    if (row && nowSec - Number(row.last_ts) < cooldownSeconds) {
      return false;
    }
    await env.DB.prepare(
      'INSERT INTO rate_hits (hit_key, last_ts) VALUES (?, ?) ' +
        'ON CONFLICT(hit_key) DO UPDATE SET last_ts = excluded.last_ts'
    )
      .bind(hitKey, nowSec)
      .run();
    return true;
  } catch {
    // 若未建 rate_hits 表，降级放行以免影响主流程
    return true;
  }
}

export function extractAdminToken(request) {
  const auth = request.headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return (request.headers.get('x-admin-token') || '').trim();
}

export function isValidAdmin(request, env) {
  const expected = env && typeof env.ADMIN_TOKEN === 'string' ? env.ADMIN_TOKEN.trim() : '';
  if (!expected) return false;
  const provided = extractAdminToken(request);
  if (!provided || provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  }
  return diff === 0;
}

export async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

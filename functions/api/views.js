/**
 * functions/api/views.js
 * GET  /api/views?slug=xxx -> 查询单篇阅读量与点赞数
 * POST /api/views
 *   1) { slug, referer? } -> 记录访客入站明细 (IP/归属地/设备/来源) + 10分钟去重计 PV，返回 visit_id
 *   2) { action: 'ping', visit_id, duration_sec, max_scroll } -> sendBeacon 上报有效阅读时长与最大滚动进度
 */
import {
  ensureDb,
  ensureVisitLogsTable,
  sanitizeSlug,
  clampText,
  getClientIp,
  getClientIpHash,
  getVisitorGeo,
  parseDevice,
  allowWithCooldown,
  readJsonBody,
  jsonResponse,
  errorResponse,
} from '../_shared.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const dbErr = ensureDb(env);
  if (dbErr) return dbErr;

  const url = new URL(request.url);
  const slug = sanitizeSlug(url.searchParams.get('slug') || '');
  if (!slug) return errorResponse('无效的文章标识 slug', 400);

  try {
    const row = await env.DB.prepare('SELECT views, likes FROM article_stats WHERE slug = ?')
      .bind(slug)
      .first();
    return jsonResponse({
      ok: true,
      slug,
      views: Number(row?.views || 0),
      likes: Number(row?.likes || 0),
    });
  } catch (err) {
    return errorResponse('读取阅读量失败: ' + (err?.message || String(err)), 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const dbErr = ensureDb(env);
  if (dbErr) return dbErr;

  const body = await readJsonBody(request);
  if (!body) return errorResponse('请求体必须是有效 JSON', 400);

  try {
    await ensureVisitLogsTable(env);
    const ip = getClientIp(request);

    // 模式 B：前端 sendBeacon 上报停留时长与滚动深度
    if (body.action === 'ping') {
      const visitId = Number(body.visit_id);
      if (!Number.isInteger(visitId) || visitId <= 0) {
        return errorResponse('无效的 visit_id', 400);
      }
      const durationSec = Math.max(0, Math.min(7200, Math.round(Number(body.duration_sec) || 0)));
      const maxScroll = Math.max(0, Math.min(100, Math.round(Number(body.max_scroll) || 0)));

      await env.DB.prepare(
        "UPDATE visit_logs SET duration_sec = MAX(duration_sec, ?), max_scroll = MAX(max_scroll, ?), updated_at = datetime('now') " +
          'WHERE id = ? AND ip = ?'
      )
        .bind(durationSec, maxScroll, visitId, ip)
        .run();

      return jsonResponse({ ok: true, visit_id: visitId, duration_sec: durationSec, max_scroll: maxScroll });
    }

    // 模式 A：页面打开入站记录
    const slug = sanitizeSlug(body.slug || '');
    if (!slug) return errorResponse('无效的文章标识 slug', 400);

    const ipHash = await getClientIpHash(request);
    const shouldCount = await allowWithCooldown(env, `view:${slug}:${ipHash}`, 600);

    // 仅文章页计入 article_stats（首页 index 记入 visit_logs 以便追踪 UV 与来源）
    if (slug !== 'index') {
      if (shouldCount) {
        await env.DB.prepare(
          "INSERT INTO article_stats (slug, views, likes, updated_at) VALUES (?, 1, 0, datetime('now')) " +
            "ON CONFLICT(slug) DO UPDATE SET views = views + 1, updated_at = datetime('now')"
        )
          .bind(slug)
          .run();
      } else {
        await env.DB.prepare(
          "INSERT OR IGNORE INTO article_stats (slug, views, likes, updated_at) VALUES (?, 0, 0, datetime('now'))"
        )
          .bind(slug)
          .run();
      }
    }

    // 写入访客明细日志（IP / 归属地 / 运营商 / 设备 / 来源）
    const { geo, isp } = getVisitorGeo(request);
    const device = parseDevice(request.headers.get('user-agent'));
    let referer = clampText(body.referer || request.headers.get('referer') || '', 200);
    // 简化站内来源显示
    try {
      if (referer) {
        const u = new URL(referer);
        const reqHost = new URL(request.url).host;
        referer = u.host === reqHost ? '站内: ' + (u.pathname || '/') : u.host + u.pathname.slice(0, 40);
      }
    } catch {
      // 保留原始文本
    }

    const ins = await env.DB.prepare(
      'INSERT INTO visit_logs (slug, ip, geo, isp, device, referer) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(slug, ip, geo, isp, device, referer)
      .run();

    const visitId = Number(ins.meta?.last_row_id || 0);
    const row =
      slug !== 'index'
        ? await env.DB.prepare('SELECT views, likes FROM article_stats WHERE slug = ?').bind(slug).first()
        : null;

    return jsonResponse({
      ok: true,
      slug,
      counted: shouldCount,
      visit_id: visitId,
      views: Number(row?.views || 0),
      likes: Number(row?.likes || 0),
    });
  } catch (err) {
    return errorResponse('更新阅读量失败: ' + (err?.message || String(err)), 500);
  }
}

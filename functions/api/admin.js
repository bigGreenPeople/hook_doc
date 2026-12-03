/**
 * functions/api/admin.js
 * 后台管理统一入口（受环境变量 ADMIN_TOKEN 保护）
 * GET  /api/admin -> 验证口令并返回全站 PV/UV/时长总览、各篇数据、访客日志、全量评论、随笔与站点配置
 * POST /api/admin -> 执行管理操作：
 *   - delete_comment  { id }
 *   - toggle_pin      { id }
 *   - reply_comment   { slug, parent_id, content, author? }
 *   - create_note     { tag?, content }
 *   - delete_note     { id }
 *   - clear_visits    {}
 *   - update_settings { notice, bio, friends }
 */
import {
  ensureDb,
  ensureVisitLogsTable,
  isValidAdmin,
  sanitizeSlug,
  clampText,
  readJsonBody,
  jsonResponse,
  errorResponse,
} from '../_shared.js';

function requireAdmin(request, env) {
  if (!env || !env.ADMIN_TOKEN) {
    return errorResponse(
      '服务端尚未配置 ADMIN_TOKEN 环境变量：请在 Cloudflare Pages -> Settings -> Variables and Secrets 中添加 ADMIN_TOKEN。',
      503
    );
  }
  if (!isValidAdmin(request, env)) {
    return errorResponse('管理员口令错误或未登录', 401);
  }
  return null;
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const dbErr = ensureDb(env);
  if (dbErr) return dbErr;
  const authErr = requireAdmin(request, env);
  if (authErr) return authErr;

  try {
    await ensureVisitLogsTable(env);

    const [
      statsRes,
      commentsRes,
      notesRes,
      settingsRes,
      uvSummaryRow,
      todaySummaryRow,
      perSlugUvRes,
      recentVisitsRes,
    ] = await Promise.all([
      env.DB.prepare('SELECT slug, views, likes, updated_at FROM article_stats ORDER BY views DESC').all(),
      env.DB.prepare(
        'SELECT id, slug, parent_id, author, content, is_admin, is_pinned, created_at FROM comments ORDER BY id DESC LIMIT 200'
      ).all(),
      env.DB.prepare('SELECT id, tag, content, created_at FROM notes ORDER BY id DESC LIMIT 100').all(),
      env.DB.prepare('SELECT key, value FROM site_settings').all(),
      env.DB.prepare(
        'SELECT COUNT(*) AS total_visits, COUNT(DISTINCT ip) AS total_uv, ' +
          'COALESCE(ROUND(AVG(CASE WHEN duration_sec > 0 THEN duration_sec END)), 0) AS avg_sec ' +
          'FROM visit_logs'
      ).first(),
      env.DB.prepare(
        "SELECT COUNT(*) AS today_pv, COUNT(DISTINCT ip) AS today_uv FROM visit_logs WHERE date(created_at) = date('now')"
      ).first(),
      env.DB.prepare(
        'SELECT slug, COUNT(DISTINCT ip) AS uv, COUNT(*) AS visits, ' +
          'COALESCE(ROUND(AVG(CASE WHEN duration_sec > 0 THEN duration_sec END)), 0) AS avg_sec ' +
          'FROM visit_logs GROUP BY slug'
      ).all(),
      env.DB.prepare(
        'SELECT id, slug, ip, geo, isp, device, referer, duration_sec, max_scroll, created_at ' +
          'FROM visit_logs ORDER BY id DESC LIMIT 150'
      ).all(),
    ]);

    const settings = {};
    for (const row of settingsRes.results || []) {
      settings[row.key] = row.value;
    }

    const uvBySlug = {};
    for (const row of perSlugUvRes.results || []) {
      uvBySlug[row.slug] = {
        uv: Number(row.uv || 0),
        visits: Number(row.visits || 0),
        avgDuration: Number(row.avg_sec || 0),
      };
    }

    return jsonResponse({
      ok: true,
      overview: {
        totalUv: Number(uvSummaryRow?.total_uv || 0),
        totalVisits: Number(uvSummaryRow?.total_visits || 0),
        avgDuration: Number(uvSummaryRow?.avg_sec || 0),
        todayPv: Number(todaySummaryRow?.today_pv || 0),
        todayUv: Number(todaySummaryRow?.today_uv || 0),
      },
      uvBySlug,
      visits: recentVisitsRes.results || [],
      articleStats: statsRes.results || [],
      comments: commentsRes.results || [],
      notes: notesRes.results || [],
      settings: {
        notice: settings.notice || '',
        bio: settings.bio || '',
        friends: settings.friends || '[]',
      },
    });
  } catch (err) {
    return errorResponse('加载后台数据失败: ' + (err?.message || String(err)), 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const dbErr = ensureDb(env);
  if (dbErr) return dbErr;
  const authErr = requireAdmin(request, env);
  if (authErr) return authErr;

  const body = await readJsonBody(request);
  if (!body || typeof body.action !== 'string') {
    return errorResponse('缺少 action 参数', 400);
  }

  try {
    await ensureVisitLogsTable(env);

    switch (body.action) {
      case 'delete_comment': {
        const id = Number(body.id);
        if (!Number.isInteger(id) || id <= 0) return errorResponse('无效评论 ID', 400);
        await env.DB.prepare('DELETE FROM comments WHERE id = ? OR parent_id = ?').bind(id, id).run();
        return jsonResponse({ ok: true, deletedId: id });
      }

      case 'toggle_pin': {
        const id = Number(body.id);
        if (!Number.isInteger(id) || id <= 0) return errorResponse('无效评论 ID', 400);
        await env.DB.prepare(
          'UPDATE comments SET is_pinned = CASE WHEN is_pinned = 1 THEN 0 ELSE 1 END WHERE id = ?'
        )
          .bind(id)
          .run();
        return jsonResponse({ ok: true, id });
      }

      case 'reply_comment': {
        const slug = sanitizeSlug(body.slug || '');
        const parentId = Number(body.parent_id);
        const author = clampText(body.author || 'bigGreenPeople', 32) || 'bigGreenPeople';
        const content = clampText(body.content || '', 1500);
        if (!slug || !Number.isInteger(parentId) || content.length < 1) {
          return errorResponse('回复参数不完整', 400);
        }
        await env.DB.prepare(
          'INSERT INTO comments (slug, parent_id, author, content, is_admin) VALUES (?, ?, ?, ?, 1)'
        )
          .bind(slug, parentId, author, content)
          .run();
        return jsonResponse({ ok: true }, 201);
      }

      case 'create_note': {
        const tag = clampText(body.tag || '随笔', 20) || '随笔';
        const content = clampText(body.content || '', 1200);
        if (content.length < 1) return errorResponse('随笔内容不能为空', 400);
        const ins = await env.DB.prepare('INSERT INTO notes (tag, content) VALUES (?, ?)')
          .bind(tag, content)
          .run();
        return jsonResponse({ ok: true, id: ins.meta?.last_row_id }, 201);
      }

      case 'delete_note': {
        const id = Number(body.id);
        if (!Number.isInteger(id) || id <= 0) return errorResponse('无效随笔 ID', 400);
        await env.DB.prepare('DELETE FROM notes WHERE id = ?').bind(id).run();
        return jsonResponse({ ok: true, deletedId: id });
      }

      case 'clear_visits': {
        await env.DB.prepare('DELETE FROM visit_logs').run();
        return jsonResponse({ ok: true });
      }

      case 'update_settings': {
        const notice = clampText(body.notice || '', 500);
        const bio = clampText(body.bio || '', 300);
        let friendsStr = '[]';
        if (typeof body.friends === 'string') {
          const parsed = JSON.parse(body.friends);
          if (!Array.isArray(parsed)) return errorResponse('友链必须是 JSON 数组', 400);
          friendsStr = JSON.stringify(parsed);
        } else if (Array.isArray(body.friends)) {
          friendsStr = JSON.stringify(body.friends);
        }
        const pairs = [
          ['notice', notice],
          ['bio', bio],
          ['friends', friendsStr],
        ];
        for (const [k, v] of pairs) {
          await env.DB.prepare(
            "INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, datetime('now')) " +
              "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')"
          )
            .bind(k, v)
            .run();
        }
        return jsonResponse({ ok: true });
      }

      default:
        return errorResponse('未知操作: ' + body.action, 400);
    }
  } catch (err) {
    return errorResponse('执行管理操作失败: ' + (err?.message || String(err)), 500);
  }
}

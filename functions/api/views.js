/**
 * functions/api/views.js
 * GET  /api/views?slug=xxx -> 查询单篇阅读量与点赞数
 * POST /api/views { slug } -> 阅读量 +1（同 IP 10 分钟去重防刷）并返回最新数据
 */
import {
  ensureDb,
  sanitizeSlug,
  getClientIpHash,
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
  const slug = sanitizeSlug(body?.slug || '');
  if (!slug) return errorResponse('无效的文章标识 slug', 400);

  try {
    const ipHash = await getClientIpHash(request);
    const shouldCount = await allowWithCooldown(env, `view:${slug}:${ipHash}`, 600);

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

    const row = await env.DB.prepare('SELECT views, likes FROM article_stats WHERE slug = ?')
      .bind(slug)
      .first();

    return jsonResponse({
      ok: true,
      slug,
      counted: shouldCount,
      views: Number(row?.views || 0),
      likes: Number(row?.likes || 0),
    });
  } catch (err) {
    return errorResponse('更新阅读量失败: ' + (err?.message || String(err)), 500);
  }
}

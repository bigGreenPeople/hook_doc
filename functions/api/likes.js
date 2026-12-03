/**
 * functions/api/likes.js
 * POST /api/likes { slug } -> 为文章点赞 +1（同 IP 60 秒防连刷）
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

export async function onRequestPost(context) {
  const { request, env } = context;
  const dbErr = ensureDb(env);
  if (dbErr) return dbErr;

  const body = await readJsonBody(request);
  const slug = sanitizeSlug(body?.slug || '');
  if (!slug) return errorResponse('无效的文章标识 slug', 400);

  try {
    const ipHash = await getClientIpHash(request);
    const allowed = await allowWithCooldown(env, `like:${slug}:${ipHash}`, 60);
    if (!allowed) {
      const cur = await env.DB.prepare('SELECT views, likes FROM article_stats WHERE slug = ?')
        .bind(slug)
        .first();
      return jsonResponse({
        ok: true,
        alreadyLiked: true,
        slug,
        views: Number(cur?.views || 0),
        likes: Number(cur?.likes || 0),
      });
    }

    await env.DB.prepare(
      "INSERT INTO article_stats (slug, views, likes, updated_at) VALUES (?, 0, 1, datetime('now')) " +
        "ON CONFLICT(slug) DO UPDATE SET likes = likes + 1, updated_at = datetime('now')"
    )
      .bind(slug)
      .run();

    const row = await env.DB.prepare('SELECT views, likes FROM article_stats WHERE slug = ?')
      .bind(slug)
      .first();

    return jsonResponse({
      ok: true,
      alreadyLiked: false,
      slug,
      views: Number(row?.views || 0),
      likes: Number(row?.likes || 0),
    });
  } catch (err) {
    return errorResponse('点赞失败: ' + (err?.message || String(err)), 500);
  }
}

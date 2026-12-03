/**
 * functions/api/stats.js
 * GET /api/stats -> 返回全站总阅读、总点赞、总评论、各篇文章数据、热门排行、最新评论及站点公告/友链
 */
import { ensureDb, jsonResponse, errorResponse } from '../_shared.js';

export async function onRequestGet(context) {
  const { env } = context;
  const dbErr = ensureDb(env);
  if (dbErr) return dbErr;

  try {
    const [statsRes, cmtCountsRes, latestCmtsRes, settingsRes, notesCountRow] = await Promise.all([
      env.DB.prepare('SELECT slug, views, likes FROM article_stats ORDER BY views DESC').all(),
      env.DB.prepare('SELECT slug, COUNT(*) AS cnt FROM comments GROUP BY slug').all(),
      env.DB.prepare(
        'SELECT id, slug, author, content, is_admin, created_at FROM comments ORDER BY id DESC LIMIT 8'
      ).all(),
      env.DB.prepare('SELECT key, value FROM site_settings').all(),
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM notes').first(),
    ]);

    const articles = {};
    let totalViews = 0;
    let totalLikes = 0;
    let totalComments = 0;

    for (const row of statsRes.results || []) {
      const views = Number(row.views || 0);
      const likes = Number(row.likes || 0);
      totalViews += views;
      totalLikes += likes;
      articles[row.slug] = { views, likes, comments: 0 };
    }

    for (const row of cmtCountsRes.results || []) {
      const cnt = Number(row.cnt || 0);
      totalComments += cnt;
      if (!articles[row.slug]) {
        articles[row.slug] = { views: 0, likes: 0, comments: cnt };
      } else {
        articles[row.slug].comments = cnt;
      }
    }

    const topArticles = Object.entries(articles)
      .map(([slug, v]) => ({ slug, ...v }))
      .sort((a, b) => b.views - a.views)
      .slice(0, 6);

    const settingsMap = {};
    for (const row of settingsRes.results || []) {
      settingsMap[row.key] = row.value;
    }

    let friends = [];
    try {
      friends = JSON.parse(settingsMap.friends || '[]');
      if (!Array.isArray(friends)) friends = [];
    } catch {
      friends = [];
    }

    return jsonResponse({
      ok: true,
      totalViews,
      totalLikes,
      totalComments,
      totalNotes: Number(notesCountRow?.cnt || 0),
      articles,
      topArticles,
      latestComments: latestCmtsRes.results || [],
      settings: {
        notice: settingsMap.notice || '',
        bio: settingsMap.bio || '',
        friends,
      },
    });
  } catch (err) {
    return errorResponse('查询站点统计失败: ' + (err?.message || String(err)), 500);
  }
}

/**
 * functions/api/comments.js
 * GET  /api/comments?slug=xxx -> 获取该文章全部评论（置顶优先，按时间升序）
 * POST /api/comments          -> 发表评论或楼中楼回复（支持携带 X-Admin-Token 亮起博主徽章）
 */
import {
  ensureDb,
  sanitizeSlug,
  clampText,
  sha256Hex,
  getClientIpHash,
  allowWithCooldown,
  isValidAdmin,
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
    const res = await env.DB.prepare(
      'SELECT id, slug, parent_id, author, email_hash, content, is_admin, is_pinned, created_at ' +
        'FROM comments WHERE slug = ? ORDER BY is_pinned DESC, id ASC LIMIT 300'
    )
      .bind(slug)
      .all();

    return jsonResponse({
      ok: true,
      slug,
      comments: res.results || [],
    });
  } catch (err) {
    return errorResponse('读取评论失败: ' + (err?.message || String(err)), 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const dbErr = ensureDb(env);
  if (dbErr) return dbErr;

  const body = await readJsonBody(request);
  if (!body) return errorResponse('请求体必须是有效 JSON', 400);

  const slug = sanitizeSlug(body.slug || '');
  const author = clampText(body.author || '', 32);
  const email = clampText(body.email || '', 80);
  const content = clampText(body.content || '', 1500);
  const parentId =
    body.parent_id !== undefined && body.parent_id !== null && Number.isInteger(Number(body.parent_id))
      ? Number(body.parent_id)
      : null;

  if (!slug) return errorResponse('无效的文章标识 slug', 400);
  if (author.length < 1) return errorResponse('请填写昵称', 400);
  if (content.length < 2) return errorResponse('评论内容至少需要 2 个字', 400);

  try {
    const admin = isValidAdmin(request, env);
    const ipHash = await getClientIpHash(request);

    if (!admin) {
      const allowed = await allowWithCooldown(env, `cmt:${ipHash}`, 15);
      if (!allowed) {
        return errorResponse('发言太快啦，请 15 秒后再试', 429);
      }
    }

    if (parentId !== null) {
      const parentRow = await env.DB.prepare('SELECT id FROM comments WHERE id = ? AND slug = ?')
        .bind(parentId, slug)
        .first();
      if (!parentRow) return errorResponse('要回复的评论不存在', 404);
    }

    const emailHash = email ? (await sha256Hex(email.toLowerCase())).slice(0, 12) : '';

    const insert = await env.DB.prepare(
      'INSERT INTO comments (slug, parent_id, author, email_hash, content, is_admin, ip_hash) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
      .bind(slug, parentId, author, emailHash, content, admin ? 1 : 0, ipHash)
      .run();

    const newId = insert.meta?.last_row_id;
    const created = await env.DB.prepare(
      'SELECT id, slug, parent_id, author, email_hash, content, is_admin, is_pinned, created_at FROM comments WHERE id = ?'
    )
      .bind(newId)
      .first();

    return jsonResponse({ ok: true, comment: created }, 201);
  } catch (err) {
    return errorResponse('发表评论失败: ' + (err?.message || String(err)), 500);
  }
}

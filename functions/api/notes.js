/**
 * functions/api/notes.js
 * GET /api/notes -> 获取全部随笔 / 调试动态（按时间倒序）
 */
import { ensureDb, jsonResponse, errorResponse } from '../_shared.js';

export async function onRequestGet(context) {
  const { env } = context;
  const dbErr = ensureDb(env);
  if (dbErr) return dbErr;

  try {
    const res = await env.DB.prepare(
      'SELECT id, tag, content, created_at FROM notes ORDER BY id DESC LIMIT 100'
    ).all();

    return jsonResponse({
      ok: true,
      notes: res.results || [],
    });
  } catch (err) {
    return errorResponse('读取随笔失败: ' + (err?.message || String(err)), 500);
  }
}

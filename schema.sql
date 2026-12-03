-- =====================================================================
-- Cloudflare D1 (SQLite) Schema for bigGreenPeople · Android Security Notes
-- 在 Cloudflare Dashboard -> D1 -> Console 中完整粘贴并执行一次即可
-- =====================================================================

-- 1. 文章阅读量与点赞统计表
CREATE TABLE IF NOT EXISTS article_stats (
  slug        TEXT PRIMARY KEY,
  views       INTEGER NOT NULL DEFAULT 0,
  likes       INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. 文章评论表（支持楼中楼回复、博主认证徽章、置顶）
CREATE TABLE IF NOT EXISTS comments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  slug        TEXT NOT NULL,
  parent_id   INTEGER DEFAULT NULL,
  author      TEXT NOT NULL,
  email_hash  TEXT DEFAULT '',
  content     TEXT NOT NULL,
  is_admin    INTEGER NOT NULL DEFAULT 0,
  is_pinned   INTEGER NOT NULL DEFAULT 0,
  ip_hash     TEXT DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_comments_slug_created ON comments (slug, is_pinned DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_comments_created ON comments (created_at DESC);

-- 3. 随笔 / 动态短笔记表（在 /admin.html 随时发布）
CREATE TABLE IF NOT EXISTS notes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tag         TEXT NOT NULL DEFAULT '随笔',
  content     TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notes_created ON notes (created_at DESC);

-- 4. 站点动态配置表（公告、简介、友链 JSON，后台随时修改）
CREATE TABLE IF NOT EXISTS site_settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 5. 轻量防刷冷却表（按 IP 哈希 + 动作去重，不存储任何原始 IP）
CREATE TABLE IF NOT EXISTS rate_hits (
  hit_key     TEXT PRIMARY KEY,
  last_ts     INTEGER NOT NULL
);

-- 6. 访客访问日志表（仅在受 ADMIN_TOKEN 保护的 /admin.html 后台可见，用于统计 UV、IP、地区、设备、停留时长与阅读深度）
CREATE TABLE IF NOT EXISTS visit_logs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  slug         TEXT NOT NULL,
  ip           TEXT NOT NULL DEFAULT '',
  geo          TEXT NOT NULL DEFAULT '',
  isp          TEXT NOT NULL DEFAULT '',
  device       TEXT NOT NULL DEFAULT '',
  referer      TEXT NOT NULL DEFAULT '',
  duration_sec INTEGER NOT NULL DEFAULT 0,
  max_scroll   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_visits_created ON visit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_visits_slug_ip ON visit_logs (slug, ip);
CREATE INDEX IF NOT EXISTS idx_visits_ip ON visit_logs (ip);

-- 初始化默认站点配置（幂等写入，不覆盖已有修改）
INSERT OR IGNORE INTO site_settings (key, value) VALUES
  ('notice', '欢迎来到 Android Security Notes！mini_linker v1.1.0 已发布 ARM64 预编译版，欢迎在文章底部留言，或邮件联系：1243596620@qq.com'),
  ('bio', '专注 Android 底层逆向、Frida / Xposed 源码拆解、ELF 动态链接与 ARM64 运行时安全研究。'),
  ('friends', '[{"name":"mini_linker 开源仓库","url":"https://github.com/bigGreenPeople/mini_linker","desc":"300 行纯 C 手写 Android ARM64 微型 Linker（含 v1.1.0 Release）"},{"name":"hook_doc 文档源码库","url":"https://github.com/bigGreenPeople/hook_doc","desc":"本站全部交互式专题 HTML 与 Cloudflare D1 全栈源码"}]');

-- 初始化第一条欢迎动态
INSERT INTO notes (tag, content)
SELECT '公告', '博客正式升级为 Cloudflare Pages + Functions + D1 动态架构，全站支持实时阅读统计、点赞与楼中楼评论！'
WHERE NOT EXISTS (SELECT 1 FROM notes LIMIT 1);

# Cloudflare Pages + Functions + D1 部署指南（约 3 分钟上线）

本仓库已内置完整的 **Hugo Stack / Halo 风格三栏前台**、**`/admin.html` 后台管理系统**、**扁平化后端 API（`functions/api/*`）** 与 **D1 数据库表结构（`schema.sql`）**，零构建依赖，按下面 4 步即可在 Cloudflare 免费上线。

---

## 第 1 步：创建 D1 数据库并执行建表 SQL

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)；
2. 左侧菜单点击 **Storage & Databases** → **D1 SQL Database** → **Create**；
3. Database name 填写 **`blog-db`**（区域默认即可）→ 点击 **Create**；
4. 进入刚创建的 `blog-db`，切到 **Console** 标签页；
5. 打开本仓库的 [`schema.sql`](./schema.sql)，全选复制粘贴进 Console，点击 **Execute**（执行成功后会建好 `article_stats`、`comments`、`notes`、`site_settings`、`rate_hits` 5 张表并写入默认公告）。

---

## 第 2 步：连接 GitHub 仓库部署 Cloudflare Pages

1. 左侧菜单点击 **Workers & Pages** → **Create** → 切换到 **Pages** 标签 → **Connect to Git**；
2. 选择你的 GitHub 仓库：**`bigGreenPeople/hook_doc`** → 点击 **Begin setup**；
3. 构建配置（**零构建，极简**）：
   - **Project name**：`hook-doc`（或任意名字）
   - **Production branch**：`main`
   - **Framework preset**：`None`
   - **Build command**：留空
   - **Build output directory**：`/`（或留空，保持根目录）
4. 点击 **Save and Deploy**，等待约 20 秒首次部署完成。

---

## 第 3 步：绑定 D1 数据库 + 设置后台管理员口令（关键！）

1. 进入刚建好的 Pages 项目 → 点击顶部 **Settings** → 左侧 **Bindings**；
2. 点击 **Add** → 选择 **D1 database**：
   - **Variable name**：严格填 **`DB`**（全大写！）
   - **D1 database**：选择第 1 步建好的 **`blog-db`**
   - 点击 **Save**；
3. 同一页（或 **Variables and Secrets**）点击 **Add** → 选择 **Secret**（加密变量）：
   - **Variable name**：严格填 **`ADMIN_TOKEN`**
   - **Value**：设置一个你自己记得住的强口令（用于登录 `/admin.html` 管理评论、发布随笔与改公告）
   - 点击 **Save**；
4. 切回顶部 **Deployments** → 找到最新一次部署右侧的 `...` → 点击 **Retry deployment**，让刚才绑定的 `DB` 与 `ADMIN_TOKEN` 立即生效！

---

## 第 4 步：（强烈推荐）绑定自己的域名，国内直连更稳

> Cloudflare 默认赠送的 `*.pages.dev` 域名在国内经常打不开；绑定一个自己的域名（几十元/年，无需 ICP 备案）后，国内通常可直接 HTTPS 访问。

1. 如果域名已托管在 Cloudflare DNS：进入 Pages 项目 → **Custom domains** → **Set up a custom domain** → 输入你的域名（例如 `blog.yourdomain.com`）→ 自动添加 CNAME 并签发免费 HTTPS 证书，1 分钟生效！
2. 上线后检查 3 个页面：
   - 博客首页：`https://你的域名/`（右侧应显示 `● D1 LIVE`）
   - 任意文章页：`https://你的域名/android-mini-linker.html`（页底应显示实时阅读数、点赞与评论区）
   - 后台管理：`https://你的域名/admin.html`（用你设置的 `ADMIN_TOKEN` 登录）

---

## 日常新增文章怎么操作？

1. 把新写的单文件 HTML 放进仓库根目录，并在末尾 `</body>` 前加上一行：
   ```html
   <script src="assets/blog-widget.js" defer></script>
   ```
2. 在 [`assets/articles.json`](./assets/articles.json) 顶部追加一条元数据（标题、分类、标签、简介、日期）；
3. `git push origin main` → Cloudflare 自动 15 秒部署上线！

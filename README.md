# 欧阳的收藏夹 · 免密码版

一个从 WebDAV 同步书签、通过静态页面浏览的收藏夹，提供**极光版**与**极简陈列**双界面。v3.2.0 新增我的项目、模型排行和极简版深色模式。

## 界面版本

- **极光版（`index.html`）**：深色 WebGL 极光背景、粒子爆发入场、3D 卡片微倾与三档动效控制。初次访问默认进入极光版。
- **极简陈列（`minimal.html`）**提供近期精选、画廊和列表视图、QuickLook 详情与自定义内容筛选。配色默认跟随系统，点击顶栏的「深色」或「浅色」后单独记住选择。旧版的画廊和列表偏好自动迁移到 `ouyang-minimal-view`，`ouyang-minimal-mode` 用于配色。
- **自动记住选择**：任一版本内一键切换后自动写入本地偏好（`localStorage['ouyang-theme']`），下次访问首页直接进入上次使用的版本，且在首屏渲染前完成跳转避免闪屏。
- 排序、内容筛选规则由两个版本实时共享。

## 我的项目与模型排行

- 在 `data/projects.json` 中维护分组和项目。每项填写 `repo`、`name`、`desc`、`github` 和 `cnbUrl`，无镜像时将 `cnbUrl` 设为 `null`。可选的 `online` 用于站内链接，省略 `icon` 时使用文件夹图标。
- 项目页打开时读取 GitHub 公开仓库的 `pushed_at`。网络不通或接口限流时，项目和链接仍可用。
- 模型排行直接嵌入[原榜单](https://adolfsu.github.io/model-rankings-pages/)，由原站更新数据。

## 从坚果云同步

1. 将本地修改推送到你自己的 GitHub 仓库。
2. 在仓库 Settings → Secrets and variables → Actions 配置或保留：
   - `WEBDAV_URL`：原有 WebDAV 地址。
   - `WEBDAV_USER`：WebDAV 用户名。
   - `WEBDAV_PASS`：WebDAV 密码或应用密码。
3. 在 Actions → Sync bookmarks from WebDAV → Run workflow 手动运行同步。
4. 同步成功后，确认 GitHub Pages 已部署最新提交，再打开页面。

不再使用 `BOOKMARK_PASSWORD`，可删除原有同名 Secret。WebDAV 路径沿用原版：`HamHomeSync/bookmarks/meta.json` 和 `HamHomeSync/categories.json`。

同步脚本会自动过滤已软删除（`isDeleted: true`）的书签并裁剪前端不使用的内部同步字段，再合并写入 `data/bookmarks.json`；保留数据结构校验、无变化不提交、空书签拒绝写入、书签数量骤减与分类清空保护；确认大量删除时可在运行 workflow 时勾选 `force`。

**本版本书签以明文保存，公开仓库或公开站点上的书签可被直接读取。** WebDAV 凭据仍只存放在 GitHub Secrets 中。

## 本地运行

在项目目录运行 `python -m http.server 8000`，再访问 `http://localhost:8000`。请通过 HTTP 服务打开页面，以便加载 JavaScript 模块和 JSON。

## 测试

运行同步脚本单元测试：

```bash
python -m unittest discover -s .github/scripts -p "test_*.py" -v
```

## 文件

- `index.html`、`css/base.css`、`css/gate.css`、`css/main.css`、`css/cards.css`、`js/app.js`、`js/aurora.js`、`js/fx.js`：极光版。
- `minimal.html`、`css/minimal.css`、`js/minimal-mode.js`、`js/minimal.js`、`js/vault.js`：极简陈列版。
- `projects.html`、`js/projects.js`、`data/projects.json`：我的项目。
- `rankings.html`：模型排行。两页共用 `css/pages.css`。
- `js/prefer.js`、`js/nomodule.js`：首屏偏好路由与旧浏览器降级。
- `data/bookmarks.json`：页面使用的书签、分类和更新时间。
- `.github/scripts/sync_data.py`：合并、清洗与校验脚本。
- `.github/scripts/test_sync_data.py`：同步脚本单元测试。
- `.github/workflows/sync.yml`：手动 WebDAV 同步工作流。

数据结构：

```json
{"bookmarks": [], "categories": [], "updatedAt": ""}
```

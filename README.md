# 欧阳的收藏夹 · 免密码版

一个从 WebDAV 同步书签、通过静态页面浏览的收藏夹。

## 启动画面

`index.html` 保留原极光背景、光球、渐变标题、入场动画、按钮扫光、粒子爆发与淡出过渡。原密码框改为同样布局的欢迎栏，点击“进入收藏夹”加载数据。每次打开都会显示启动画面，无需密码。经典版 `classic.html` 同样无需密码。

支持原有搜索、分类、标签、内容筛选、排序、详情及动效档位。排序和筛选设置仍由两个版本共享。

## 从坚果云同步

1. 将本地修改上传到你自己的 GitHub 仓库。
2. 在仓库 Settings → Secrets and variables → Actions 配置或保留：
   - `WEBDAV_URL`：原有 WebDAV 地址。
   - `WEBDAV_USER`：WebDAV 用户名。
   - `WEBDAV_PASS`：WebDAV 密码或应用密码。
3. 在 Actions → Sync bookmarks from WebDAV → Run workflow 手动运行同步。
4. 同步成功后，确认 GitHub Pages 已部署最新提交，再打开页面。

不再使用 `BOOKMARK_PASSWORD`，可删除原有同名 Secret。WebDAV 路径沿用原版：`HamHomeSync/bookmarks/meta.json` 和 `HamHomeSync/categories.json`。

同步脚本将书签、分类合并为 `data/bookmarks.json`，前端直接读取。保留数据结构校验、无变化不提交、空书签拒绝写入、数量骤减保护；确认大量删除时可在运行 workflow 时勾选 `force`。

仓库当前的 `data/bookmarks.json` 是空的初始文件，首次同步后填入真实书签。`data/encrypted.json` 是原仓库遗留密文，已不再使用，保留以便备份。

**本版本书签以明文保存，公开仓库或公开站点上的书签可被直接读取。** WebDAV 凭据仍只存放在 GitHub Secrets 中。

## 本地运行

在项目目录运行 `python -m http.server 8000`，再访问 `http://localhost:8000`。请通过 HTTP 服务打开页面，以便加载 JavaScript 模块和 JSON。

## 文件

- `index.html`、`css/`、`js/`：极光版。
- `classic.html`：经典版。
- `data/bookmarks.json`：页面使用的书签、分类和更新时间。
- `.github/scripts/sync_data.py`：合并与校验。
- `.github/workflows/sync.yml`：手动 WebDAV 同步。

数据结构：

```json
{"bookmarks": [], "categories": [], "updatedAt": ""}
```

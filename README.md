# 欧阳的小站 · OUYANG

[收藏夹](https://ouyang.loc.cc/) · [极简陈列](https://ouyang.loc.cc/minimal) · [我的项目](https://ouyang.loc.cc/projects) · [模型排行](https://ouyang.loc.cc/rankings)

**v4.0.0** 把收藏夹、项目下载和 AI 模型排行放进同一个静态站。首页仍是收藏夹。榜单由本站生成和托管，搜索、对比与费用试算都在浏览器中完成。

## 浏览与分享

- [极光版](index.html)提供书签搜索、分类、标签、详情和三档动效。启动页也能直达另外三个入口。
- [极简陈列](minimal.html)提供近期精选、画廊、列表和内容筛选。深浅色默认跟随系统。两个版本共享排序和筛选，首页沿用上次选择的界面。既有 `ouyang-theme`、`ouyang-minimal-mode`、`ouyang-minimal-view` 和 `rankings-theme` 键继续生效，旧版画廊偏好自动迁移。禁止存储时仍可在当前页面操作。
- [我的项目](projects.html)展示开源仓库、CNB 镜像、三个 Windows 软件和两个 Edge 扩展。仓库最近更新日期来自公开的 `pushed_at`。内置模型排行只链接站内页面。
- [全部榜单](rankings.html#all)按六组展示 34 个场景。按 `/` 跨榜查找模型、机构或任务，空格分隔条件。单榜每页 20 条，可按机构和样本筛选、排序，选择 2 至 4 项同榜比较。切榜清空对比项。
- [综合对话](rankings.html#daily)和 [API 价格](rankings.html#prices)可直接打开。分享链接保留地址参数、场景、筛选、页码和估算用量，打开时读取当时的最新快照。浏览器限制剪贴板时可手动复制。请勿在分享条件中填写敏感信息。

## 数据来源与许可

排行组件沿用 [AI 模型场景排行榜原项目](https://github.com/adolfsu/model-rankings-pages) v1.1.0，快照格式为 2。前端、脚本、测试和数据已迁入本仓库。查看 [生成脚本](scripts/update_leaderboards.py) 和 [站内快照](assets/rankings/data/leaderboards.js)。

| 来源 | 处理方式 | 阅读建议 |
| --- | --- | --- |
| [Arena 公开数据集](https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset) | 同一修订版各分区的最新发布日，保留原名次、样本数及可用置信区间。文字与视觉主榜采用风格控制。 | 同一机构的同名条目独立展示。偏好分与代理指数分别解读。分数接近时结合区间和样本量判断。 |
| Arena 代理成本 | 按单任务美元成本中位数升序排列，仅计正值。 | 成本受任务构成影响，应同时核对任务表现。 |
| Arena 许可标签 | 筛选 MIT、Apache 2.0 和 Apache-2.0，沿用综合对话总榜名次。 | 使用前需核对发布方授权与权重获取条件。 |
| [OpenRouter 模型目录](https://openrouter.ai/api/v1/models) | 按基础输入单价升序，同价并列。选取输入与输出均收费、无按次费、无变体后缀的文本输出型号，排除聚合路由。 | [计费字段](https://openrouter.ai/docs/guides/overview/models)按美元折算至每百万 Token。试算基于输入与输出用量，不含额外费用、缓存优惠和阶梯价。 |

Arena 数据采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 许可。本站进行了分类、筛选、排序、舍入和格式转换。各榜可直接查看对应数据集版本及分区。Arena 的发布日期满 21 天、价格的 UTC 采集日满 3 天时页面显示提醒。页面还提供 [SWE-bench](https://www.swebench.com/)、[SuperCLUE](https://www.superclueai.com/static/classification10.html) 和 [Artificial Analysis](https://artificialanalysis.ai/leaderboards/models/) 的独立评测链接。

## 下载维护

在 [项目清单](data/projects.json) 中维护分组、仓库、镜像、站内入口和可选下载配置。没有独立仓库或镜像时相应链接设为 `null`。

- `release` 对应卖点文案库、拾光、Agent 启动器。按 `asset` 文件名匹配 GitHub 最新正式版的 EXE，将 `{version}` 替换为不含 v 的版本号。每个项目在浏览器中缓存一小时。更新日志指向对应版本。请求超时或限流时使用 `fallback` 中核验过的版本和字节数，并提供「最新发布」链接。若正式版不存在或附件名称变化，仅显示发布页入口。
- `extension` 对应推广投放利润看板、电商运营扩展。本站提供 `downloads/<repo>-v<version>.zip`。前者取源码的 `extension/` 内容，保留程序引用的接入说明，后者取仓库根目录的运行文件。解压后直接在含 `manifest.json` 的目录加载。看板本机 Agent 服务单独配置。
- 更换插件时从指定公开提交重新打包，排除开发工具、本机数据、配置和密钥。复核解压内容，实测加载后同步更新 `version`、`bytes`、`sha256` 和 `commit`。部署后重新下载并核对 SHA-256。网站不会自动跟随插件仓库的提交。

## 刷新与部署

主分支根目录是整站发布源。Cloudflare Pages 服务主域名，GitHub Pages 保留分支式发布。页面资源使用相对路径，支持项目子目录。主域名兼容 `/rankings.html` 和 `/rankings`。不要只部署榜单子目录。

| 工作流 | 北京时间 | 唯一写入文件 |
| --- | --- | --- |
| [刷新模型排行](.github/workflows/rankings.yml) | 每天 10:23 | `assets/rankings/data/leaderboards.js` |
| [同步收藏夹](.github/workflows/sync.yml) | 每天 10:52 | `data/bookmarks.json` |

两项任务都可在 Actions 中手动运行，限定默认分支。各任务串行处理同类请求，提交前检查暂存清单并获取最新主线。另一任务先提交时自动合并最新基线并有限重试。同一文件已由上游更新时中止，重新生成后再发布。没有数据变化就跳过提交。任务只推送数据，复用已有整站部署，不额外触发部署工作流。本站任务会比对主域名文件与生成结果的 SHA-256，未同步时报告失败。

- 榜单任务使用 Python 3.12 和 [锁定依赖](requirements.txt)。所有 Arena 分区来自同一修订版，核心数据缺失时保留已发布的快照。OpenRouter 暂时不可用时保留核心榜单并显示提示，不混用旧价格。`generatedAt` 为已发布快照的生成时间，单纯检查时间变化不重写。
- 书签任务从 GitHub Actions Secrets 读取 `WEBDAV_URL`、`WEBDAV_USER`、`WEBDAV_PASS`，只读获取坚果云的 `HamHomeSync/bookmarks/meta.json` 和 `HamHomeSync/categories.json`。同步会过滤软删除记录，裁剪内部字段，检查结构并拒绝空书签。若数量骤减或分类清空，先核对源端，只有确认有意删除时才手动勾选 `force`。

## 隐私与公开范围

**书签以明文保存。任何人都可以读取公开仓库和站点上的书签及历史版本。** 内容筛选和欢迎页不提供访问控制。仅同步可公开的数据。访客的界面偏好保存在本地。页面可能向图标提供方和 GitHub 请求公开资源。

根目录发布时请将所有跟踪文件视作公开内容，包括文档、测试和工作流。凭据只放在平台 Secrets 中。不要提交原始同步文件、私有配置、日志、截图、备份或本机路径。分享封面仅使用站名和图形。

## 验证

使用 Python 3.12 与 Node.js，在隔离环境执行。浏览器回归使用虚构书签、隔离上下文和白名单资源，无需启动目录服务器。

```sh
python -m pip install -r requirements.txt
python -m unittest discover -s .github/scripts -p "test_*.py" -v
python -m unittest discover -s tests -v
node --check assets/rankings/app.js
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node tests/browser.cjs
```

可用 `CHROMIUM` 指定浏览器路径。部署后运行 `node tests/browser.cjs --live`，复查主域名实际加载的页面与快照，书签仍使用虚构数据。需要手动从公开源生成快照时单独运行以下命令。

```sh
python scripts/update_leaderboards.py assets/rankings/data/leaderboards.js
```

## 更新记录

- **v4.0.0** 更名为欧阳的小站。统一站点图标和分享预览，原生整合模型排行与独立刷新，保留书签入口、偏好和项目下载。
- **v3.3.0** 增加三个 Windows 软件与两个 Edge 插件下载。
- **v3.2.0** 增加我的项目、模型排行和极简深色模式。
- **v3.1.0** 引入免密码双界面、极简陈列与共享数据引擎。
- **v2.4.0** 增加标签规则和内容筛选。
- **v2.2.0** 升级动效与总开关。
- **v2.1.0** 增加排序、搜索高亮、来源标识与标签去噪。
- **v2.0.0** 重做视觉、书签详情与抽屉筛选。

排行组件独立记版。v1.0 提供 14 个场景的前十名与每日刷新，v1.1.0 扩展到六组 34 榜，保留原场景链接，加入完整检索、比较、价格试算、主题和来源提示，快照升级为格式 2。

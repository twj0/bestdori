# Bestdori 随机图床

使用 Cloudflare Workers 代理 Bestdori 的日服卡面，随机返回图片本身。
图片来自已逐一验证的公开资源路径清单，无需 R2、KV 或数据库绑定。

线上地址：<https://bestdori-random-images.de5net.workers.dev/random>。
2026-12-27 已完成发布，用户已确认可访问。

## 图片清单

| 项目 | 数量 |
| --- | ---: |
| 可访问的特训前卡面 | 2,178 张 |
| 可访问的特训后卡面 | 1,712 张 |
| 全部图片 | 3,890 张 |
| 前后都可访问的资源 | 1,600 对 |

从卡牌清单和 Asset Explorer 的日服资源目录合并出 2,450 个候选目录，
验证 PNG 文件头，剔除返回首页 HTML 的路径。验证日期为 2026-12-27。
图片数量按独立资源路径统计，公开清单以外的目录不在统计范围内。

## 接口

| 路径 | 用途 |
| --- | --- |
| `/`、`/random` | 随机访问全部图片 |
| `/normal` | 随机特训前卡面 |
| `/after` | 随机特训后卡面 |
| `/random.json?type=all` | 随机图片的本域名固定 URL；类型支持 all、normal、after |
| `/pair` | 随机一对卡面的固定 URL，返回 JSON |
| `/images/res004083/normal.png` | 指定资源的特训前卡面 |
| `/images/res004083/after.png` | 指定资源的特训后卡面 |
| `/stats` | 图片数量、清单版本与验证时间 |

随机请求独立抽样，允许重复。随机结果不缓存，具体图片默认缓存一天。
上游必须返回有效 PNG，HTML 和错误响应不会当作图片缓存。
这是一层代理与缓存，首次访问或缓存过期后仍依赖 Bestdori。

## 开发与部署

需要 Node.js 22.19 或更新版本：

```powershell
cd worker
npm ci
npm test
npm run dev
```

本地访问 `http://localhost:8787/random`。发布到自己的 Cloudflare 账号：

```powershell
npx wrangler login
npm run deploy
```

生成内嵌完整图片清单的单文件部署包：

```powershell
npm run dry-run
```

输出为 `worker/dist/index.js`，也可粘贴到 Cloudflare Worker 的代码编辑器
部署。在 Worker 的 Settings → Domains & Routes 添加 Custom Domain，
或按 [Worker 说明](worker/README.md) 配置 `wrangler.jsonc`。

## 文件

| 位置 | 内容 |
| --- | --- |
| [worker/](worker/) | Worker 源码、生成清单、测试与部署配置 |
| [worker/VALIDATION.md](worker/VALIDATION.md) | 自动化测试、本地真实图片代理及发布记录 |
| [data/bestdori/](data/bestdori/) | 特训后 URL、公开接口快照及验证结果 |
| [data/bestdori/normal/](data/bestdori/normal/) | 特训前 URL 和验证结果 |
| [data/bestdori/comparison/](data/bestdori/comparison/) | 配对清单与差异统计 |
| [scripts/check_bestdori_images.py](scripts/check_bestdori_images.py) | Python 标准库图片路径检查程序 |
| [scripts/compare_bestdori_cards.py](scripts/compare_bestdori_cards.py) | 特训前后资源配对程序 |

更新图片验证清单后，在 `worker/` 执行 `npm run generate`，测试并重新部署。
凭据、本地证书信任库、依赖目录、缓存、预检临时结果和构建产物不纳入版本管理。

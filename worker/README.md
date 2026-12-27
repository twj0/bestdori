# Bestdori 随机图片 Worker

已发布地址：<https://bestdori-random-images.de5net.workers.dev>。
直接打开 <https://bestdori-random-images.de5net.workers.dev/random> 即可随机访问图片。

2026-12-27 已完成 Cloudflare 发布。本机网络访问 workers.dev 时出现
DNS 异常和 TLS 连接重置，线上 HTTP 验证尚未完成；自定义域名绑定后
可继续验证。部署版本和当前验证状态分别见 `deployment.json`、`VALIDATION.md`。


Cloudflare Workers 从已验证的 Bestdori 日服卡面清单随机选图，返回图片
本身，可直接用在浏览器、Markdown 和 HTML 的 `<img>` 中。
无需 R2、KV 或数据库绑定。

清单包含 2,178 张特训前图片、1,712 张特训后图片，共 3,890 张。
其中 1,600 个资源目录前后图片都可访问。源数据检查日期为 2026-12-27。

## 接口

以自定义域名 `img.example.com` 为例：

| 地址 | 返回 |
| --- | --- |
| `https://img.example.com/` | 随机图片，包含所有 3,890 张 |
| `/random` | 与根路径相同 |
| `/normal` | 随机特训前图片 |
| `/after` | 随机特训后图片 |
| `/random?type=normal` | 指定特训前分类；另支持 `after`、`all` |
| `/random.json?type=all` | 随机图片的 ID、类型、本域名固定图片 URL |
| `/pair` | 随机一对特训前后固定图片 URL，返回 JSON |
| `/images/res004083/normal.png` | 固定图片，可缓存 |
| `/images/res004083/after.png` | 同一资源的特训后图片 |
| `/stats` | 清单数量、版本、原始验证时间 |

最简单的引用方式：

```html
<img src="https://img.example.com/random" alt="随机卡面">
```

每次 HTTP 请求独立随机抽样，所有图片等概率，允许重复。
若前端需要反复刷新同一个 `<img>`，给地址附加变化的参数以触发新请求：

```js
image.src = `https://img.example.com/random?t=${Date.now()}`;
```

## 缓存和代理

随机图片和 JSON 接口返回 `Cache-Control: no-store` 与
`Cloudflare-CDN-Cache-Control: no-store`，避免随机结果被浏览器或 CDN
固定下来。具体图片通过 Workers Cache API 缓存，默认一天；固定图片
接口也允许浏览器缓存。随机和固定接口共用同一张图片的边缘缓存。
缓存键包含清单版本，清单更新后使用新缓存空间。

只允许访问清单中的资源名和图片类型，上游固定为 Bestdori 的公开图片
路径，不接受任意代理 URL，不转发访问者的 Cookie 或 Authorization。
上游图片读取后验证 PNG 文件头，HTML、错误状态和超过 12 MiB 的响应
不会作为图片缓存。随机请求遇到上游失效，最多尝试三张不同图片；
固定图片失效时返回 502，不替换成其他图片。

这是一层代理加缓存，不是图片的永久备份。首次访问或缓存过期后仍需
访问 Bestdori；Cache API 的缓存位于当前数据中心，不保证一直保留。
当前完整图片传输已在实际代理路径中验证 PNG 文件头，但程序不验证 PNG CRC。

2026-12-27 已通过 11 项自动化测试，以及 workerd 本地运行时中的完整
图片代理、随机接口和缓存命中检查，详细记录见 `VALIDATION.md`。

## 本地运行与测试

Node.js 22.19 或更新版本；项目目录执行：

```powershell
cd D:\github\2026\bestdori\worker
npm ci
npm test
npm run dry-run
npm run dev
```

本地默认地址为 `http://localhost:8787`。

`npm test` 覆盖随机选择、缓存共用、HTML 回退、上游失败、超时、固定图片
不替换、清单白名单、JSON 接口、HEAD 和 CORS。`npm run dry-run`
生成可部署的独立 Worker 模块 `dist/index.js`，不发布到 Cloudflare。

启动本地服务后，在另一个终端执行 `npm run smoke`，进行真实 HTTP 图片
代理检查。部署后使用 `npm run smoke -- https://自己的域名` 检查线上接口。

## 部署与自定义域名

先登录自己的 Cloudflare 账号，再发布：

```powershell
npx wrangler login
npm run deploy
```

成功后 Wrangler 会输出实际的 `workers.dev` 地址，可以立即访问其根路径
测试随机图片。

绑定自定义域名有两种方式：

1. Cloudflare 控制台进入这个 Worker 的 **Settings → Domains & Routes →
   Add → Custom Domain**，填写自己的域名，例如 `img.example.com`。
2. 在 `wrangler.jsonc` 添加以下配置，然后重新执行 `npm run deploy`：

```json
"routes": [
  { "pattern": "img.example.com", "custom_domain": true }
]
```

域名需已添加到同一个 Cloudflare 账号，并使用 Cloudflare 的权威 DNS。
Cloudflare 自动配置相应 DNS 和 HTTPS 证书。

也可不使用本机登录：在 Cloudflare 控制台新建 Worker，把
`dist/index.js` 的完整内容粘贴到代码编辑器，保存部署后添加 Custom Domain。
该文件已经内嵌完整图片清单，不需要另外上传 JSON 或配置存储绑定。

## 更新清单

工作区的 `data/bestdori/normal/accessible_urls.json` 和
`data/bestdori/accessible_urls.json` 是图片清单来源。
更新验证结果后执行 `npm run generate`，随后测试和部署。
`src/catalogue.generated.js` 为自动生成文件，不需要手动编辑。

可选环境变量：`CACHE_TTL_SECONDS` 默认为 `86400`，范围 60 至 2592000；
`UPSTREAM_TIMEOUT_MS` 默认为 `10000`，范围 1000 至 30000。
配置文件已经给出默认值，控制台部署也可直接使用代码内的默认值。

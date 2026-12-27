# 验证记录

2026-12-27 完成：

- `npm test`：11 项测试通过，涵盖随机选择、缓存、上游回退、重定向、
  超时、固定资源、JSON、HEAD、CORS 和清单计数。
- `npm run dry-run`：成功构建独立 Worker 模块，已内嵌完整图片清单。
- `node scripts/smoke-test.mjs http://127.0.0.1:8787`：Cloudflare 本地
  workerd 运行时中的真实 HTTP 检查通过，包括 JSON、配对、图片回源和缓存。

本地真实代理检查结束时间为 UTC `2026-12-27T14:09:02.729Z`。
已完整读取以下图片响应并验证 PNG 文件头与 Content-Length：

| 请求 | 返回图片 | 字节数 | 缓存 |
| --- | --- | ---: | --- |
| `/images/res004083/normal.png` | `res004083` 特训前 | 599,754 | MISS |
| `/images/res004083/normal.png?ignored=1` | 同一张图片 | 599,754 | HIT |
| `/images/res004083/after.png` | `res004083` 特训后 | 891,775 | MISS |
| `/normal` | `res031042` 特训前 | 586,997 | MISS |
| `/after` | `res014022` 特训后 | 661,448 | MISS |

图片请求均返回 HTTP 200 和 `image/png`。固定图片允许缓存，随机图片
返回 no-store。未知资源请求返回 404。`/stats` 返回全部 3,890 张图片的
统计，随机 JSON 和配对 URL 都指向当前域名。

首次运行时发现 Cloudflare 默认不接受 `redirect: "error"`，已改为
`redirect: "manual"`，遇到 3xx 拒绝该响应，不跟随重定向。
上述自动测试和真实请求验证均针对修正后的代码。

2026-12-27 用户重新授权后，`npm run deploy` 成功发布到：
<https://bestdori-random-images.de5net.workers.dev>。
Cloudflare 返回版本 ID `54165d94-0636-47ce-a51a-f53ad4ca65b3`，
启动时间 4 ms，上传大小 48.93 KiB，gzip 9.90 KiB。

线上 HTTP 检查暂未完成。本机系统 DNS 将 workers.dev 解析到无关地址，
Node.js 请求连接超时。Cloudflare 与 Google 的 DNS-over-HTTPS 均返回
`104.21.60.5` 和 `172.67.186.164`；使用这两个实际地址发起 HTTPS 请求、
保持原域名 SNI 与证书验证时，连接仍被重置，因此没有获得线上 HTTP 响应。
此结果不证明 Worker 图片接口失败，但也不能宣称线上接口已验证通过。

2026-12-27 用户反馈线上访问成功。此反馈与上述本机自动化 HTTP 检查
结果分别记录：用户已确认可访问，本机受网络影响仍未完成线上自动化检查。

待绑定自定义域名后，可运行 `npm run smoke -- https://自己的域名`，
继续检查真实域名的随机图片和缓存。发布信息见 `deployment.json`。

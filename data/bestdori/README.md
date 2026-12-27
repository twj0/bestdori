# Bestdori 日服训练后卡面可访问性检查

2026-12-27 北京时间 21:29:55 至 21:35:41 实测结果：

| 项目 | 数量 |
| --- | ---: |
| 合并去重后的候选目录 | 2,450 |
| 已确认可访问的 PNG 图片 | 1,712 |
| 图片不可用，返回首页 HTML | 738 |
| 暂时无法判定 | 0 |

可访问链接见 `accessible_urls.txt` 或 `accessible_urls.json`。
用户提供的 `res022027_rip`、`res017005_rip` 都在可访问清单中。
1,711 张图片的尺寸为 1334 × 1002，`res032048_rip` 为 1334 × 992。
所有可访问图片的响应头声明大小合计 1,116,457,357 字节（约 1.04 GiB），
本次仅验证文件头，未下载完整图片集。

已核对 CSV、TXT、JSON 的链接一致且无重复；2,450 个候选均有最终记录。
支持并发、限速、重试和中断后继续的脚本位于
`scripts/check_bestdori_images.py`。

补充的特训前卡面检查保存在 `normal/`，特训前后配对结果及说明保存在
`comparison/`。这些补充结果复用相同候选目录和原始清单快照。

固定检查以下路径，仅改变资源目录名称：

```text
https://bestdori.com/assets/jp/characters/resourceset/{resourceSetName}_rip/card_after_training.png
```

候选目录来自网站的两份公开接口，合并去重后逐一发起网络请求：

- 卡牌清单：<https://bestdori.com/api/cards/all.5.json>
- 日服资源目录：<https://bestdori.com/api/explorer/jp/assets/_info.json>

资源名称直接取自清单，保留非纯数字名称，不假设编号连续。
资源目录接口只列出资源包目录，不保证某个目录一定包含训练后卡面。
因此清单里的每个候选图片 URL 都需要另外验证。

## 结果文件

| 文件 | 内容 |
| --- | --- |
| `accessible_urls.txt` | 每行一个已验证可访问的 PNG URL |
| `accessible_urls.json` | 相同 URL 的 JSON 数组 |
| `accessible.csv` | 可访问图片的尺寸、文件大小、卡牌 ID、来源、检查时间 |
| `unavailable.csv` | 返回 404、410 或 Bestdori 首页 HTML 的 URL |
| `unresolved.csv` | 重试后仍无法确定的请求，不能视作不存在 |
| `results.csv` | 全部候选的最终验证结果 |
| `candidates.csv` | 合并去重后的完整候选清单 |
| `summary.json` | 数量、HTTP 状态、尺寸分布、清单 SHA-256、时间等摘要 |
| `checks.jsonl` | 逐条写入的原始检查记录，支持中断后继续 |
| `cards_all.5.json` | 卡牌清单原始快照 |
| `assets_jp_info.json` | 日服资源目录原始快照 |

## 判定方法与边界

请求 `Range: bytes=0-511`，最多读取每个响应的前 512 字节。
`accessible` 要求响应为 HTTP 200 或 206，实际内容具有正确的 PNG
签名、IHDR 标识和正数宽高；206 响应还需包含从字节 0 开始的有效
Content-Range。文件大小取自 Content-Range 总长度，或完整响应的
Content-Length。

不存在的图片可能返回 HTTP 200/206 及网站首页 HTML。因此 HTTP 成功
状态不能单独证明图片存在。程序识别首页 HTML 中的 Bestdori 站点标记，
将其归为图片不可用，并保留具体原因。其他异常响应、403、429、网络故障
重试后仍不成功的，保留为 `unresolved`。

这项检查确认的是访问时 PNG 文件头可读取，不验证完整图片的 CRC 或
文件尾是否完整。公开清单之外的隐藏目录不在候选范围；结果也不代表
网站上所有类型的图片。时间字段使用 UTC，换算北京时间需加 8 小时。

## 复现

脚本只使用 Python 3 标准库。项目根目录执行：

```powershell
python scripts/check_bestdori_images.py --catalogue data/bestdori/cards_all.5.json --asset-index data/bestdori/assets_jp_info.json --workers 16 --rate 8
```

默认复用已有 `checks.jsonl`，不重复检查已经完成的 URL。
再次检查暂无法判定的条目时，增加 `--retry-unresolved`。
若要重新检查所有 URL，使用新的 `--output` 目录，避免覆盖原始记录。

本机 Python 构建缺少默认 CA 证书路径，实际运行额外使用：

```powershell
--ca-file data/bestdori/trusted_roots.pem
```

该 PEM 文件由本机 Windows 受信任根证书库的公开证书生成。
TLS 证书和主机名验证保持开启。正常安装、具有可用信任库的 Python
不需要这个参数。并发数与每秒请求上限分别由 `--workers`、`--rate` 控制。

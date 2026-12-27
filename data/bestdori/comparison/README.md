# 特训前与特训后卡面配对

2026-12-27 实测同一批 2,450 个资源目录，结果如下：

| 项目 | 数量 |
| --- | ---: |
| 特训前图片可访问 | 2,178 |
| 特训后图片可访问 | 1,712 |
| 特训前后都可访问 | 1,600 对 |
| 仅特训前图片可访问 | 578 |
| 仅特训后图片可访问 | 112 |
| 两个图片路径都不可用 | 160 |
| 暂时无法判定 | 0 |
| 两类图片合计 | 3,890 张 |

仅特训前可访问的 578 个目录，对应 40 个 1 星资源和 538 个 2 星资源。
仅特训后可访问的 112 个目录，对应 89 个 4 星资源和 23 个 5 星资源。
后一类不能用低稀有度没有特训版本来解释，只能确认网站上这两个路径的
实际可访问状态不同，具体缺失原因未确认。

`res004083` 的两个版本都可访问，特训前后尺寸均为 1334 × 1002。
特训前检查时间为北京时间 21:40:42 至 21:45:50，特训后为
21:29:55 至 21:35:41。已验证两份候选目录完全一致、URL 无重复、
成对列表与各自可访问清单一致，以及汇总计数之间的关系。

按相同的 `resource_set` 对照两组已经实际验证的日服图片路径：

```text
https://bestdori.com/assets/jp/characters/resourceset/{resource_set}_rip/card_normal.png
https://bestdori.com/assets/jp/characters/resourceset/{resource_set}_rip/card_after_training.png
```

两组使用相同的 2,450 个候选目录，来自同一份卡牌清单和日服资源目录快照。
数量按独立资源目录计数，不按卡牌 ID 计数；同一资源目录可能对应多个 ID。

## 文件说明

| 文件 | 内容 |
| --- | --- |
| `summary.json` | 图片总数、成对数量、按稀有度分组的差异、检查时间 |
| `pairs.csv` | 全部目录的特训前/后 URL、可访问状态及配对类别 |
| `both.csv` | 特训前后都可访问的目录 |
| `normal_only.csv` | 只有特训前图片可访问 |
| `after_only.csv` | 只有特训后图片可访问 |
| `neither.csv` | 两个图片路径都不可用 |
| `unresolved.csv` | 至少一个路径暂时无法判定 |
| `paired_urls.json` | 成对图片的 JSON 列表，每项含资源名及两个 URL |
| `all_accessible_urls.txt` | 所有已确认可访问的特训前后 URL，每行一个 |

特训前的单独清单保存在 `../normal/accessible_urls.txt`，详细验证记录为
`../normal/results.csv`；特训后的单独清单为 `../accessible_urls.txt`，
详细验证记录为 `../results.csv`。

## 解释与边界

游戏中的特训关系与网站实际提供的 PNG 文件是不同的证据来源。
卡牌清单包含低稀有度卡牌，不能假定每张卡都有特训后版本。
即便某个目录有可访问的特训后图片，也需要实际检查其 `card_normal.png`。
例如 `res001012`、`res001054` 的特训后路径返回 PNG，而特训前路径
返回首页 HTML；额外取消 Range、使用完整 GET 请求，仍返回 HTML。
因此这些差异描述当前图片路径的可访问性，不能直接解释为游戏缺少某张卡。

可访问要求 HTTP 200/206 且实际内容通过 PNG 签名、IHDR、正数尺寸检查。
HTTP 200/206 搭配首页 HTML 的回退响应计为图片不可用；网络异常等结果
另列为无法判定。此次验证到 PNG 文件头，不检查完整文件 CRC。
公开索引中未列出的目录不在这次统计中，所有时间字段使用 UTC。

## 复现

项目根目录执行，使用 Python 3 标准库：

```powershell
python scripts/check_bestdori_images.py --filename card_normal.png --catalogue data/bestdori/cards_all.5.json --asset-index data/bestdori/assets_jp_info.json --workers 16 --rate 8
python scripts/compare_bestdori_cards.py
```

本机 Python 缺少默认 CA 路径时，第一条命令增加
`--ca-file data/bestdori/trusted_roots.pem`，使用 Windows 已信任的公开根
证书，并保持 TLS 证书和主机名验证开启。

检查程序会继续已有日志中的未完成条目。重新核查所有特训前图片时可指定
新的 `--output` 目录，然后通过比较脚本的 `--normal` 参数传入新记录。

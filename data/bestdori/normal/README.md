# Bestdori 日服特训前卡面

固定路径为：

```text
https://bestdori.com/assets/jp/characters/resourceset/{resource_set}_rip/card_normal.png
```

2026-12-27 北京时间 21:40:42 至 21:45:50，逐一验证同一批 2,450 个目录：

- 可访问 PNG：2,178 张。
- 返回首页 HTML、图片不可用：272 个。
- 暂时无法判定：0 个。

`accessible_urls.txt` 每行一个可访问 URL，`accessible_urls.json` 为相同
链接的 JSON 数组。详细记录见 `results.csv`，摘要及公开清单来源见
`summary.json`。两份清单已核对一致，链接无重复。

2,174 张图片尺寸为 1334 × 1002，3 张为 1331 × 1000，1 张为
1332 × 979。响应头声明的图片大小合计 986,444,076 字节。

本次检查 HTTP Range 响应的前 512 字节，要求有效 PNG 签名、IHDR 和
正数尺寸，未下载完整图片集。候选来源与特训后检查相同；两类图片的
配对结果、数量差异及复现命令见 `../comparison/README.md`。

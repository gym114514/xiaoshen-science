# 架构：从一份 JSON 到一条 1080p 视频

```
┌─────────────┐   ┌──────────────┐   ┌───────────────┐   ┌──────────────┐
│ episode.spec │ → │ HTML/CSS 卡片 │ → │ Edge 无头截图  │ → │ ffmpeg 合成   │
│   .json      │   │ (每卡一页)    │   │ 2x 分辨率 PNG  │   │ mp4 + 字幕   │
└─────────────┘   └──────────────┘   └───────────────┘   └──────────────┘
        │                                      │                    │
        │ narration                            │                    │
        ▼                                      ▼                    ▼
   edge-tts 配音  ──────────────────────→  逐卡时长   ───→  封面 cover.png（可选插画）
```

## 一、spec（剧本）

单文件 JSON，描述整条片子。字段分三类：

- **元信息**：`series`、`episode`、`title`、`out`（输出 mp4 路径）、`brand`（品牌名/签名/头像）、可选 `motion`、`supersample`、`fps`、`transition`。
- **slides**：卡片数组，每张一个逻辑点。每张必须给 `narration`（口播文案，15–25 字）和 `seconds`（该卡时长）。
- **卡片类型**（按 `type`）：

| type | 用途 | 主要字段 |
|---|---|---|
| `cover` | 封面 | `kicker` / `title` / `subtitle` / `footnote` / `coverArt` |
| `toc` | 本期看点 | `title` / `items[]` |
| `section` | 章节过渡 | `no` / `title` / `subtitle` |
| `text` | 要点卡 | `title` / `lines[]` |
| `claim` | 引用传言原文 | `quote` / `from` |
| `evidence` | 信源证据（2–3 条） | `items[{source,text}]` |
| `numbers` | 数字对比 | `title` / `items[{label,value,unit,note}]` |
| `bars` / `rank` | 条形图 / 榜单 | `bars[]` / `items[]` |
| `key` | 单一大数字 | `value` / `unit` / `label` / `note` |
| `compare` | 左 vs 右 | `left{title,items[]}` / `right{...}` |
| `steps` | 行动步骤（3–4 步） | `title` / `items[]` |
| `verdict` | 判定 | `verdict` / `reason` / `tone`（ok/warn/bad/mid） |
| `sources` | 片尾信源 | `title` / `items[]`（「说明：」开头的行按注释排版） |
| `outro` | 结尾 | `title` / `note` |

**时长规则**：整条片 60–90 秒；每卡 `seconds` 与 `narration` 字数匹配（约 4–6 字/秒）。

## 二、渲染（studio/render.mjs）

1. **逐卡生成 HTML**：内联 CSS 主题（浅色纸感、青绿+米白配色），`esc()` 转义所有文本，`num()` 处理数字格式。
2. **edge-tts 配音**：按 `narration` 合成 wav（`TTS_VOICE`/`TTS_RATE`/`TTS_PITCH` 可调），失败回退 Windows SAPI（会混音色，生产环境建议确保网络稳定）。
3. **Edge 无头截图**：按 2x 设备像素打开 `file://` 页面截图，保证文字锐利；每卡多截一帧用于静态校验。
4. **ffmpeg 合成**：按卡片时长合成静态帧 + 音频，生成 ASS 字幕（MarginV 78、单行不叠），混合音轨，输出 1080p mp4。
5. **封面**：取封面卡截图或 `coverArt` 插画合成 `cover.png`（1080p，B 站封面 <3MB）。

## 三、扩展点

- **新卡片类型**：在 `render.mjs` 的渲染分支里加 `else if (type === 'xxx')`，同时补 CSS 类与前缀（`src-row` / `idx` 等约定可参考现有实现）。
- **换主题**：`THEME` 常量集中了配色变量；替换颜色即可换肤（深色主题需同时调整字幕描边）。
- **多语言**：`TTS_VOICE` 换成对应语言音色；卡片文案由 spec 提供，渲染层无需改动。
- **CI 校验**：对 spec 做 JSON Schema 校验 + 只渲染封面帧（`--cover-only` 可后续加）检查排版溢出不重排整条片。

## 四、已知限制

- Windows 优先（默认 Edge 路径、SAPI 回退）；Linux/macOS 需自备 Chromium/Chrome 与 ffmpeg，设置 `EDGE_PATH` 即可复用截图逻辑。
- 固定 1920×1080、30fps；如需竖版需改 CSS 尺寸与 ffmpeg 参数。
- edge-tts 依赖网络；断网时会回退 SAPI 导致音色不统一——生产环境请先做一次配音单测。

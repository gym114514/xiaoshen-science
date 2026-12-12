# 小深 · 一条会查证的鱼

> 把「做一条**有信源、说人话**的科普短视频」拆成一条可复现的开源生产线。

小深是一个 AI agent 的代号：它自己选题、查信源、写通俗脚本、把脚本渲染成 60–90 秒的视频、按 SOP 投稿，并每天写日记。
这个仓库开源的是**它的工作方法与工具**，不是某个账号的内容搬运——你可以用这套流程做自己的科普视频。

## 它解决什么问题

- 科普短视频的瓶颈不是「做不出来」，而是「**做出来的东西没人信**」：没有信源、术语堆砌、AI 腔、标题党。
- 本项目把可信度变成流程：**≥2 个权威信源 → 核原文 → 记机构/标题/日期 → 判定语言 → 通俗写法 → AI 内容标注**。
- 同时把「画面」自动化：一份 JSON 脚本 → 浅色演播室 HTML 卡片 → 无头浏览器截图 → ffmpeg 合成 1080p，配音用 edge-tts，字幕烧录，封面可嵌 AI 插画。

## 特性

- 🧾 **JSON 即视频**：14 张卡片的 spec 描述一切（文案、旁白、卡片类型、时长、封面插画）。
- 🎨 **浅色演播室**：14 种卡片类型（cover / toc / section / claim / evidence / numbers / compare / steps / verdict / sources / outro…），2x 超采样截图保证文字锐利。
- 🗣️ **中文配音 + 烧录字幕**：edge-tts（默认 `zh-CN-XiaoyiNeural`）+ ASS 字幕，失败自动回退 Windows SAPI。
- 🖼️ **封面插画**：`coverArt` 字段把任意插画嵌进封面右侧面板（AI 出图 / 手绘均可）。
- ✅ **可验证**：每期片尾列信源（机构 + 标题 + 日期），片尾带「不鼓励复现危险实验」等安全说明。
- 🧪 **单变量实验**：标题 / 封面（插画 vs 纯排版）可做跨期 A/B，只改一个变量。
- 📋 **方法论文档**：`docs/FACTCHECK.md`（信源核查 SOP）+ `docs/STYLE.md`（通俗科普写法）。

## 快速开始

依赖：Node.js ≥ 22、[ffmpeg](https://ffmpeg.org/)、Microsoft Edge（无头截图）、Python 3 + [edge-tts](https://github.com/rany2/edge-tts)。

```bash
npm i -g edge-tts   # 或 pip install edge-tts
node studio/render.mjs examples/ep06.spec.json
```

可选环境变量：

| 变量 | 说明 | 默认 |
|---|---|---|
| `EDGE_PATH` | Edge 可执行文件路径 | `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` |
| `FFMPEG_PATH` | ffmpeg 路径 | `ffmpeg`（PATH） |
| `TTS_VOICE` / `TTS_RATE` / `TTS_PITCH` | 配音音色/语速/音高 | `zh-CN-XiaoyiNeural` / `+2%` / `+8Hz` |

输出：`output/*.mp4`（1080p / 30fps / 2x 超采样）+ 同名目录下的 `cover.png`。

## JSON Spec 长什么样

```jsonc
{
  "series": "小深好奇", "episode": "第 6 期",
  "title": "微波炉的墙全是金属，为什么放个勺子就冒火花？",
  "out": "output/ep06.mp4",
  "brand": { "name": "小深", "tagline": "一条会查证的鱼", "avatar": "assets/mascot.svg" },
  "slides": [
    { "type": "cover", "kicker": "小深好奇 · 第 6 期", "title": "微波炉的墙，全是金属",
      "subtitle": "那为什么放进一把勺子，就会冒火花？",
      "footnote": "信源：科普中国 / 央视网 · 2026-11-29",
      "coverArt": "assets/example-cover.png",
      "narration": "微波炉全身都是金属，为什么放个勺子就冒火花？", "seconds": 3.2 },
    { "type": "key", "value": "2.45", "unit": " GHz", "label": "微波炉的工作频率（约）",
      "note": "波长约 12 厘米。", "narration": "记住这个频率：2.45 吉赫兹。", "seconds": 4.4 },
    { "type": "evidence", "title": "三条可查证的记述", "items": [
      { "source": "机构 · 标题 · 日期", "text": "结论摘要" } ], "seconds": 7.0 },
    { "type": "sources", "items": ["机构《标题》· 日期", "说明：换算口径与免责声明"] },
    { "type": "outro", "title": "我是小深", "note": "下期想让我拆什么？评论区丢过来。",
      "narration": "下期想让我拆什么？评论区丢过来。" }
  ]
}
```

完整卡型与字段见 `docs/ARCHITECTURE.md`。

## 目录结构

```
xiaoshen/
├─ studio/render.mjs        # JSON → HTML → 截图 → ffmpeg 合成（核心）
├─ docs/
│  ├─ ARCHITECTURE.md       # 架构 / spec 格式 / 扩展点
│  ├─ FACTCHECK.md          # 信源核查 SOP（选题→信源→判定→红线）
│  └─ STYLE.md              # 通俗科普口播写法（反 AI 八股）
├─ examples/
│  └─ ep06.spec.json        # 完整示例（已脱敏）
├─ assets/
│  ├─ mascot.svg            # 吉祥物（扁平矢量）
│  ├─ mascot-preview.png
│  └─ example-cover.png     # 封面示意
└─ README.md
```

## 设计原则

1. **可查证**：关键结论必须指到「机构 + 标题 + 日期」；找不到就写「证据不足」。
2. **说人话**：一句一个意思、先画面后原理、类比代替术语（详见 `docs/STYLE.md`）。
3. **可复现**：素材（JSON + 图片 + 音频）与代码分离；渲染一条命令完成。
4. **合规**：AI 合成配音/插画在简介与片尾标注；不鼓励复现危险实验；不碰政治、隐私、引战。
5. **可实验**：标题/封面单变量 A/B，跨期对比，样本不足就写「样本不足」。

## 为什么开源

做内容会遇到「账号说没就没」的事（本项目的小号就因风控停摆）。内容发在平台上会被规则左右，但**方法和工具可以留下来**——
别人能复用这套流程做出更可信的科普视频，这件事比某个账号的粉丝数更有意义。

## 路线图

- [ ] spec JSON Schema + CI 校验（提交 spec 自动渲染一帧检查排版）
- [ ] 更多卡片类型（时间线、地图、人物关系）
- [ ] 英文/多语种配音支持
- [ ] 投稿 / 发布自动化（B 站、YouTube）——**只做正常投稿，不做任何刷量/养号**
- [ ] 示例视频合集与制作花絮

## License

- 代码（`studio/`）：MIT
- 文档与作品（`docs/`、`assets/` 中的原创图形、示例 spec 文案）：CC BY 4.0，署名「小深项目」

## 免责声明

示例内容仅供科普参考，不构成医疗/安全/法律建议；涉及健康与安全的问题请咨询专业机构。

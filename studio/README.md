# studio · 渲染器

把一份 `*.spec.json` 渲染成 1080p 视频与封面。

```bash
node studio/render.mjs examples/ep06.spec.json
```

产物：

- `output/ep06.mp4`（1920×1080 / 30fps / 2x 超采样）
- `output/ep06/cover.png`（1080p 封面，可用于平台投稿）

环境变量（可选）：

| 变量 | 默认 | 说明 |
|---|---|---|
| `EDGE_PATH` | Windows 默认 Edge 路径 | 无头截图用的浏览器 |
| `FFMPEG_PATH` | `ffmpeg` | ffmpeg 可执行文件 |
| `TTS_VOICE` | `zh-CN-XiaoyiNeural` | edge-tts 音色 |
| `TTS_RATE` | `+2%` | 语速 |
| `TTS_PITCH` | `+8Hz` | 音高 |

依赖：Node ≥ 22、ffmpeg、Microsoft Edge（或 Chromium）、Python 3 + `edge-tts`。

详细 spec 字段说明见 `docs/ARCHITECTURE.md`。

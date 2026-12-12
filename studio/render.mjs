#!/usr/bin/env node
/**
 * 小深的演播室 v3 —— 数据 / 辟谣报告 JSON → 精美 HTML 幻灯片 → Edge 2x 截图 → ffmpeg 动态运镜合成 1080p mp4
 *
 * 用法：
 *   node studio/render.mjs <episode.json>
 *
 * 相比 v2：视觉全面重做（深海霓虹主题、卡片、徽章、页脚进度条）+ 2x 超采样（文字更锐）
 *           + 每张幻灯片慢推镜头（Ken Burns）+ 0.5s 交叉转场。
 *
 * 依赖：Microsoft Edge（无头截图）、ffmpeg。都在本机，不用装东西。
 *
 * ===== 分集 JSON 格式 =====
 * {
 *   "series": "小深查证", "episode": "第 2 期",
 *   "out": "/episodes/epXX.mp4",   // 同目录会生成 cover.png
 *   "brand": { "name": "小深", "tagline": "一条会查证的鱼", "avatar": "/avatar.svg" },
 *   "motion": true,        // 可选，默认 true：每张卡慢推镜头
 *   "supersample": 2,      // 可选，默认 2：按 2 倍分辨率截图再压缩，文字更清晰
 *   "fps": 30, "transition": 0.5,             // 可选
 *   "slides": [ ... ]                          // 2 张以上
 * }
 *
 * 幻灯片类型（每张可加 "seconds"）：
 *   cover   { kicker, title, subtitle, footnote }
 *   key     { label, value, unit, note }
 *   bars    { title, valueUnit, bars:[{label,value}] }
 *   rank    { title, valueUnit, items:[{title, meta, value}] }
 *   text    { title, lines:[...] }
 *   claim   { quote, from }
 *   verdict { verdict, reason, tone? }
 *   evidence{ title, items:[{source,text}] }
 *   compare { title, left:{title,items[]}, right:{title,items[]} }
 *   sources { title, items:[...] }
 *   outro   { title, note }
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const EDGE = process.env.EDGE_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const FFMPEG = process.env.FFMPEG_PATH ?? 'ffmpeg';

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const num = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? '');
  if (Math.abs(n) >= 1e8) return (n / 1e8).toFixed(1).replace(/\.0$/, '') + ' 亿';
  if (Math.abs(n) >= 1e4) return (n / 1e4).toFixed(1).replace(/\.0$/, '') + ' 万';
  // 保留最多 2 位小数（1.28 不会被吞成 1.3），整数仍显示整数
  return String(Math.round(n * 100) / 100);
};

/** 猜信源类型徽章 */
function sourceKind(text) {
  const t = String(text ?? '');
  if (/WHO|世界卫生组织|卫健委|市场监管|科协|科普中国|科学辟谣|疾病预防|疾控|平台|中心|局|署|标准|GB\s?\d|国标|法院|检察院|政法|人大|民法典|司法|政府|公安|最高法|最高检|国务院|部委|委员会|中共中央/i.test(t)) return '官方';
  if (/研究|论文|期刊|综述|Lancet|NEJM|BMJ|Nature|Science|JAMA|meta/i.test(t)) return '研究';
  if (/大学|学院|教授|研究所|实验室/.test(t)) return '学术';
  return '媒体';
}

/**
 * 旁白 TTS：优先用 edge-tts（微软 Edge 在线神经网络语音），失败时回退 Windows SAPI。
 * 环境变量：TTS_VOICE（默认 zh-CN-XiaoyiNeural，年轻可爱）、TTS_RATE（默认 +2%）、TTS_PITCH（默认 +8Hz）。
 */
function tts(text, wavPath) {
  const dir = path.dirname(wavPath);
  const base = path.basename(wavPath, '.wav');
  const voice = process.env.TTS_VOICE ?? 'zh-CN-XiaoyiNeural';
  const rate = process.env.TTS_RATE ?? '+2%';
  const pitch = process.env.TTS_PITCH ?? '+8Hz';

  // 1) edge-tts：mp3 → wav（单声道 44.1k）
  try {
    const mp3 = path.join(dir, `${base}.mp3`);
    execFileSync('python', ['-m', 'edge_tts', '--voice', voice, `--rate=${rate}`, `--pitch=${pitch}`, '--text', text, '--write-media', mp3], {
      stdio: 'pipe',
      timeout: 180000,
    });
    if (!fs.existsSync(mp3) || fs.statSync(mp3).size < 1000) throw new Error('edge-tts 没有产出音频');
    execFileSync(FFMPEG, ['-y', '-i', mp3, '-ac', '1', '-ar', '44100', wavPath], { stdio: 'pipe', timeout: 60000 });
    return { duration: probeDuration(wavPath), engine: 'edge-tts' };
  } catch (error) {
    console.error('edge-tts 失败，回退 Windows SAPI：', error.message);
  }

  // 2) SAPI 回退
  fs.writeFileSync(path.join(dir, `${base}.txt`), text, 'utf8');
  const sapiVoice = process.env.SAPI_VOICE ?? 'Microsoft Huihui Desktop';
  const script = [
    'Add-Type -AssemblyName System.Speech',
    '$sp = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    '$sp.Rate = 0',
    '$sp.Volume = 100',
    `try { $sp.SelectVoice('${sapiVoice.replace(/'/g, "''")}') } catch { }`,
    `$sp.SetOutputToWaveFile('${base}.wav')`,
    `$sp.Speak([System.IO.File]::ReadAllText('${base}.txt', [System.Text.Encoding]::UTF8))`,
    '$sp.Dispose()',
  ].join('; ');
  execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    cwd: dir,
    stdio: 'pipe',
    timeout: 120000,
  });
  if (!fs.existsSync(wavPath)) throw new Error('TTS 没有生成音频：' + wavPath);
  return { duration: probeDuration(wavPath), engine: 'sapi' };
}

function ffprobeBin() {
  const known = String(FFMPEG).match(/^(.*[\\/])ffmpeg(\.exe)?$/i);
  return known ? `${known[1]}ffprobe${known[2] ?? ''}` : 'ffprobe';
}

function probeDuration(file) {
  const out = execFileSync(ffprobeBin(), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], {
    stdio: 'pipe',
    timeout: 60000,
  });
  const value = Number(String(out).trim());
  if (!Number.isFinite(value) || value <= 0) throw new Error('读不出音频时长：' + file);
  return value;
}

const assTime = (seconds) => {
  const total = Math.max(0, seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`;
};

const assText = (text) => String(text ?? '').replace(/\\/g, '\\\\').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\r?\n/g, '\\N');

/** 根据每张卡的旁白和时长写 ASS 字幕（烧在画面上） */
function writeSubtitles(voices, durations, spec) {
  const events = [];
  let start = 0;
  durations.forEach((duration, i) => {
    const voice = voices[i];
    if (voice) {
      const from = start + 0.35;
      // 字幕结束：不早于开始后 1.15s，且在这张卡结束前收掉（from 已含 start，不要再加一次）
      const to = Math.max(from + 0.8, start + duration - 0.25);
      events.push(`Dialogue: 0,${assTime(from)},${assTime(to)},Default,,0,0,0,,${assText(voice.text)}`);
    }
    start += duration - spec.transition;
  });
  const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: ${spec.width}
PlayResY: ${spec.height}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Microsoft YaHei,46,&H00452B0D,&H00452B0D,&H00FFFFFF,&H90FFFFFF,0,0,0,0,100,100,1,0,1,4,1,2,70,70,78,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join('\n')}
`;
  const file = path.join(spec.buildDir, 'subs.ass');
  fs.writeFileSync(file, ass, 'utf8');
  return file;
}

/** 把所有旁白按每张卡的时间点铺到一条音轨上，生成 voice-mix.wav */
function buildVoiceTrack(voices, durations, spec) {
  const total = durations.reduce((a, b) => a + b, 0) - spec.transition * (durations.length - 1);
  const inputs = ['-f', 'lavfi', '-i', `anullsrc=r=44100:cl=mono:d=${total.toFixed(3)}`];
  const filters = [`[0:a]atrim=0:${total.toFixed(3)},asetpts=N/SR/TB[base]`];
  const parts = [];
  let index = 1;
  let start = 0;
  voices.forEach((voice, i) => {
    if (voice) {
      inputs.push('-i', voice.wav);
      const delayMs = Math.max(0, Math.round((start + 0.45) * 1000));
      filters.push(`[${index}:a]adelay=${delayMs}:all=1,volume=1.0[v${index}]`);
      parts.push(`[v${index}]`);
      index++;
    }
    start += durations[i] - spec.transition;
  });
  if (!parts.length) return null;
  const graph = `${filters.join(';')};[base]${parts.join('')}amix=inputs=${parts.length + 1}:normalize=0:duration=first,alimiter=limit=0.9[aout]`;
  const mix = path.join(spec.buildDir, 'voice-mix.wav');
  execFileSync(FFMPEG, [...inputs, '-filter_complex', graph, '-map', '[aout]', '-ac', '1', '-ar', '44100', '-y', mix], {
    stdio: 'pipe',
    timeout: 20 * 60 * 1000,
  });
  return mix;
}

/** 把无声视频 + 旁白混音合成最终成片（视频流直接 copy） */
function muxVoice(videoPath, voicePath, outPath) {
  execFileSync(
    FFMPEG,
    ['-y', '-i', videoPath, '-i', voicePath, '-map', '0:v', '-map', '1:a', '-c:v', 'copy',
      '-c:a', 'aac', '-b:a', '160k', '-ar', '44100', '-shortest', '-movflags', '+faststart', outPath],
    { stdio: 'pipe', timeout: 20 * 60 * 1000 },
  );
}

const THEME = `
:root{
  --bg0:#F7FAFD;--bg1:#EEF5FB;--bg2:#E4EFF8;
  --ink:#0D2B45;--dim:#5B7A93;--dim2:#3D5F7B;
  --a1:#0FA396;--a2:#2E9BDA;--a3:#7C6BE0;
  --card:rgba(255,255,255,.80);--line:rgba(22,72,112,.13);
  --red:#E5484D;--green:#17A673;--amber:#D98600;
}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:100%;height:100%;overflow:hidden}
body{font-family:"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif;color:var(--ink);
  background:
    radial-gradient(1400px 1000px at 4% -14%,rgba(15,163,150,.10),rgba(250,253,255,0) 60%),
    radial-gradient(1200px 900px at 104% 112%,rgba(124,107,224,.09),rgba(250,253,255,0) 58%),
    radial-gradient(1000px 800px at 92% 2%,rgba(46,155,218,.10),rgba(250,253,255,0) 62%),
    linear-gradient(158deg,var(--bg0) 0%,var(--bg1) 48%,var(--bg2) 100%);
  -webkit-font-smoothing:antialiased}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgba(16,60,100,.045) 1px,transparent 1px),linear-gradient(90deg,rgba(16,60,100,.045) 1px,transparent 1px);background-size:96px 96px;
  -webkit-mask-image:radial-gradient(ellipse at 50% 42%,#000 26%,transparent 78%)}
.orb{position:absolute;border-radius:50%;filter:blur(70px);pointer-events:none}
.orb.o1{width:560px;height:560px;right:-160px;top:-180px;background:rgba(15,163,150,.10)}
.orb.o2{width:680px;height:680px;left:-240px;bottom:-300px;background:rgba(124,107,224,.09)}
.slide{position:relative;width:100%;height:100%;padding:78px 132px 96px;display:flex;flex-direction:column;justify-content:center}
.brand{position:absolute;left:132px;top:52px;display:flex;align-items:center;gap:16px}
.brand .ring{width:60px;height:60px;border-radius:50%;padding:2px;background:conic-gradient(from 210deg,var(--a1),var(--a2),var(--a3),var(--a1))}
.brand .ring .in{width:100%;height:100%;border-radius:50%;overflow:hidden;background:#EAF4FB;display:grid;place-items:center}
.brand .ring svg{width:100%;height:100%;display:block}
.brand .meta{display:flex;flex-direction:column;gap:2px}
.brand .name{font-size:25px;font-weight:800;letter-spacing:2px;color:var(--ink)}
.brand .tag{font-size:17px;color:var(--dim);letter-spacing:.5px}
.topright{position:absolute;right:132px;top:56px;display:flex;flex-direction:column;align-items:flex-end;gap:10px}
.series-chip{display:inline-flex;align-items:center;gap:10px;padding:8px 18px;border-radius:999px;background:rgba(15,163,150,.10);border:1px solid rgba(15,163,150,.26);font-size:17px;letter-spacing:2px;color:#0B6F66;font-weight:700}
.series-chip .dot{width:8px;height:8px;border-radius:50%;background:var(--a1);box-shadow:0 0 10px rgba(15,163,150,.5)}
.folio{font-size:17px;letter-spacing:3px;color:var(--dim);font-variant-numeric:tabular-nums}
.progress{position:absolute;left:132px;right:132px;bottom:54px;height:4px;border-radius:99px;background:rgba(16,60,100,.09);overflow:hidden}
.progress .p{height:100%;border-radius:99px;background:linear-gradient(90deg,var(--a1),var(--a2))}
.foothint{position:absolute;left:132px;bottom:70px;font-size:17px;color:var(--dim);letter-spacing:.5px}
.chip{display:inline-flex;align-items:center;gap:8px;padding:7px 16px;border-radius:999px;font-size:17px;font-weight:700;letter-spacing:2px}
.chip.cyan{background:rgba(46,155,218,.10);border:1px solid rgba(46,155,218,.28);color:#1665A0}
.chip.teal{background:rgba(15,163,150,.10);border:1px solid rgba(15,163,150,.28);color:#0B6F66}
.chip.red{background:rgba(229,72,77,.09);border:1px solid rgba(229,72,77,.26);color:#B02A2E}
.chip.amber{background:rgba(217,134,0,.10);border:1px solid rgba(217,134,0,.28);color:#9A5F00}
h1.hero{font-size:128px;line-height:1.1;font-weight:900;letter-spacing:3px;
  background:linear-gradient(102deg,#0B3556 0%,#1374AE 48%,#0E9F8C 100%);
  -webkit-background-clip:text;background-clip:text;color:transparent;
  filter:drop-shadow(0 8px 28px rgba(19,116,174,.18))}
h2.title{font-size:60px;font-weight:900;letter-spacing:1px;line-height:1.25;color:var(--ink)}
h2.title .mark{color:var(--a1)}
.kicker-row{display:flex;align-items:center;gap:18px;margin-bottom:30px}
.sub{margin-top:30px;font-size:38px;line-height:1.5;color:#2C5573;font-weight:400;max-width:1500px}
.hline{margin-top:38px;width:260px;height:5px;border-radius:99px;background:linear-gradient(90deg,var(--a1),rgba(15,163,150,0))}
.footnote{margin-top:46px;display:flex;align-items:center;gap:12px;color:var(--dim2);font-size:19px}
.footnote .bar{width:4px;height:22px;border-radius:2px;background:linear-gradient(180deg,var(--a1),var(--a2))}
.ring-deco{position:absolute;right:96px;bottom:120px;width:520px;height:520px;border-radius:50%;
  border:1px solid rgba(15,163,150,.20);box-shadow:0 0 120px rgba(46,155,218,.08) inset}
.ring-deco:after{content:"";position:absolute;inset:56px;border-radius:50%;border:1px dashed rgba(22,72,112,.15)}
.cover-art{position:absolute;right:110px;top:50%;transform:translateY(-50%) rotate(2deg);width:440px;height:540px;
  border-radius:28px;overflow:hidden;border:1px solid rgba(21,84,124,.18);
  box-shadow:0 30px 70px rgba(20,70,110,.20),0 2px 0 rgba(255,255,255,.7) inset;background:#eaf3fb}
.cover-art img{width:100%;height:100%;object-fit:cover;display:block}
.slide.has-art h1.hero{font-size:104px;max-width:1180px}
.slide.has-art .sub{max-width:1120px;font-size:34px}
.slide.has-art .footnote{max-width:1100px;font-size:17px}
.keywrap{display:flex;flex-direction:column;gap:22px;align-items:flex-start}
.keywrap .label{font-size:28px;letter-spacing:5px;color:var(--dim);font-weight:700}
.keywrap .value{font-size:220px;line-height:.98;font-weight:900;letter-spacing:2px;font-variant-numeric:tabular-nums;
  background:linear-gradient(102deg,#0B3556,#1374AE 55%,#0FA396);-webkit-background-clip:text;background-clip:text;color:transparent;
  filter:drop-shadow(0 6px 24px rgba(19,116,174,.16))}
.keywrap .unit{display:inline-block;margin-left:20px;font-size:60px;font-weight:800;color:#15567E;letter-spacing:2px;-webkit-text-fill-color:#15567E}
.note{margin-top:28px;padding-left:26px;border-left:4px solid rgba(15,163,150,.55);font-size:30px;line-height:1.6;color:#2C5573;max-width:1520px}
.bars{display:flex;flex-direction:column;gap:26px;max-width:1580px;margin-top:6px}
.bar-row{display:flex;align-items:center;gap:24px}
.bar-row .bl{width:250px;flex:none;font-size:28px;color:#1B4562;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600}
.bar-row .track{flex:1;height:44px;border-radius:14px;background:#E9F1F8;border:1px solid rgba(22,72,112,.08);overflow:hidden}
.bar-row .fill{height:100%;border-radius:13px;background:linear-gradient(90deg,rgba(46,155,218,.65),var(--a1));box-shadow:0 4px 16px rgba(15,163,150,.22)}
.bar-row .bv{width:170px;flex:none;font-size:27px;font-weight:800;color:#0F4E72;font-variant-numeric:tabular-nums}
.rank{display:flex;flex-direction:column;gap:20px;max-width:1640px;margin-top:4px}
.rank-row{display:flex;align-items:center;gap:24px;background:var(--card);border:1px solid var(--line);border-radius:22px;padding:22px 30px;
  box-shadow:0 10px 26px rgba(20,60,90,.06),inset 0 1px 0 rgba(255,255,255,.9)}
.rank-row .no{width:62px;height:62px;flex:none;border-radius:18px;display:grid;place-items:center;font-size:28px;font-weight:900;
  background:#E9F1F8;color:#1B4562;font-variant-numeric:tabular-nums}
.rank-row:nth-child(1) .no{background:linear-gradient(140deg,#FDE68A,#F0A500);color:#3A2400}
.rank-row:nth-child(2) .no{background:linear-gradient(140deg,#E2E8F0,#9AA9B9);color:#1E293B}
.rank-row:nth-child(3) .no{background:linear-gradient(140deg,#FDBA74,#C9600C);color:#2A1205}
.rank-row .t{flex:1;min-width:0;font-size:31px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--ink)}
.rank-row .m{flex:none;font-size:21px;color:var(--dim);margin-left:20px;padding:6px 14px;border-radius:999px;border:1px solid var(--line);background:rgba(233,241,248,.7)}
.rank-row .v{flex:none;font-size:31px;font-weight:900;color:#0B6F66;margin-left:24px;letter-spacing:.5px;font-variant-numeric:tabular-nums}
.claim-card{position:relative;max-width:1580px;background:linear-gradient(150deg,rgba(229,72,77,.07),rgba(255,255,255,.85));
  border:1px solid rgba(229,72,77,.24);border-radius:30px;padding:56px 64px 48px;box-shadow:0 24px 60px rgba(20,60,90,.10)}
.claim-card .qmark{position:absolute;left:44px;top:14px;font:190px Georgia,serif;line-height:1;color:rgba(229,72,77,.26)}
.claim-card .quote{position:relative;padding-left:96px;font-size:60px;line-height:1.5;font-weight:800;color:#22384B}
.claim-card .from{margin-top:30px;display:flex;align-items:center;gap:14px;color:#8C3A3D;font-size:22px}
.verdict-wrap{display:flex;flex-direction:column;gap:40px;align-items:flex-start}
.stamp{position:relative;display:inline-block;padding:26px 74px;border-radius:26px;transform:rotate(-3deg);
  font-size:92px;font-weight:900;letter-spacing:14px;border:4px solid rgba(255,255,255,.45);
  box-shadow:0 22px 50px rgba(20,60,90,.22),inset 0 0 34px rgba(255,255,255,.18)}
.stamp.bad{background:linear-gradient(140deg,#F26A6E,#D92F35);color:#fff;text-shadow:0 3px 14px rgba(0,0,0,.25)}
.stamp.good{background:linear-gradient(140deg,#3CC79A,#0E9468);color:#fff;text-shadow:0 3px 14px rgba(0,0,0,.22)}
.stamp.mid{background:linear-gradient(140deg,#F7C84B,#DD8B00);color:#3A2400}
.stamp.unknown{background:linear-gradient(140deg,#B9C6D3,#6C7F91);color:#fff}
.verdict-why{max-width:1560px;background:var(--card);border:1px solid var(--line);border-radius:24px;padding:38px 44px;
  font-size:36px;line-height:1.62;color:#1B3F58;box-shadow:0 12px 30px rgba(20,60,90,.07)}
.verdict-why b{color:#0B6F66}
.evidence{display:flex;flex-direction:column;gap:22px;max-width:1660px;margin-top:4px}
.ev-item{position:relative;display:flex;gap:26px;background:var(--card);border:1px solid var(--line);border-radius:22px;padding:26px 34px;
  box-shadow:0 10px 26px rgba(20,60,90,.06),inset 0 1px 0 rgba(255,255,255,.9)}
.ev-item .idx{width:44px;height:44px;flex:none;border-radius:50%;display:grid;place-items:center;font-size:21px;font-weight:900;
  background:rgba(15,163,150,.10);color:#0B6F66;border:1px solid rgba(15,163,150,.28)}
.ev-item .body{display:flex;flex-direction:column;gap:10px;min-width:0}
.ev-item .src{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.ev-item .kind{font-size:16px;padding:5px 12px;border-radius:999px;font-weight:800;letter-spacing:2px;
  background:rgba(46,155,218,.10);color:#1665A0;border:1px solid rgba(46,155,218,.26)}
.ev-item .name{font-size:21px;color:#0B6F66;font-weight:700;letter-spacing:.5px}
.ev-item .txt{font-size:27px;line-height:1.55;color:#1B3F58}
.compare{display:flex;align-items:stretch;gap:28px;max-width:1700px;margin-top:4px}
.compare .col{flex:1;background:var(--card);border-radius:26px;padding:34px 36px;display:flex;flex-direction:column;gap:18px;box-shadow:0 12px 30px rgba(20,60,90,.07)}
.compare .col.bad{border:1px solid rgba(229,72,77,.28);background:linear-gradient(160deg,rgba(229,72,77,.06),rgba(255,255,255,.86))}
.compare .col.good{border:1px solid rgba(23,166,115,.28);background:linear-gradient(160deg,rgba(23,166,115,.07),rgba(255,255,255,.86))}
.compare .h{display:flex;align-items:center;gap:14px;font-size:32px;font-weight:900;letter-spacing:1px}
.compare .col.bad .h{color:#B02A2E}
.compare .col.good .h{color:#0B7A56}
.compare .col .li{font-size:26px;line-height:1.55;color:#1B3F58;display:flex;gap:12px}
.compare .col .li .dot{flex:none;margin-top:12px;width:8px;height:8px;border-radius:50%;background:rgba(22,72,112,.25)}
.compare .col.bad .li .dot{background:rgba(229,72,77,.65)}
.compare .col.good .li .dot{background:rgba(23,166,115,.65)}
.vs{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;width:74px;flex:none}
.vs .line{flex:1;width:1px;background:linear-gradient(180deg,transparent,var(--line),transparent)}
.vs .badge{width:64px;height:64px;border-radius:50%;display:grid;place-items:center;font-size:20px;font-weight:900;letter-spacing:1px;
  background:rgba(15,163,150,.10);border:1px solid rgba(15,163,150,.30);color:#0B6F66}
.sources{display:flex;flex-direction:column;gap:18px;max-width:1680px;margin-top:4px}
.src-row{display:flex;align-items:flex-start;gap:22px;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:20px 28px;box-shadow:0 8px 22px rgba(20,60,90,.05)}
.src-row .idx{width:38px;height:38px;flex:none;border-radius:50%;display:grid;place-items:center;font-size:18px;font-weight:900;
  background:#E9F1F8;color:#1B4562}
.src-row .txt{flex:1;font-size:25px;line-height:1.5;color:#20465F}
.src-row .kind{flex:none;font-size:16px;padding:6px 14px;border-radius:999px;font-weight:800;letter-spacing:2px}
.src-row .kind.官方{background:rgba(15,163,150,.11);color:#0B6F66;border:1px solid rgba(15,163,150,.28)}
.src-row .kind.研究{background:rgba(124,107,224,.12);color:#4A3BB0;border:1px solid rgba(124,107,224,.30)}
.src-row .kind.学术{background:rgba(46,155,218,.11);color:#1665A0;border:1px solid rgba(46,155,218,.28)}
.src-row .kind.媒体{background:rgba(148,163,184,.14);color:#3F5568;border:1px solid rgba(148,163,184,.28)}
.src-row.note-row{opacity:.9;background:rgba(247,250,253,.72)}
.src-row.note-row .idx{background:transparent;color:var(--dim);font-weight:700}
.lines{display:flex;flex-direction:column;gap:26px;max-width:1580px;margin-top:4px}
.line-item{display:flex;gap:22px;align-items:flex-start;font-size:34px;line-height:1.6;color:#1B3F58}
.line-item .no{flex:none;width:52px;height:52px;border-radius:16px;display:grid;place-items:center;font-size:24px;font-weight:900;
  background:rgba(15,163,150,.10);color:#0B6F66;border:1px solid rgba(15,163,150,.26);margin-top:4px}
.line-item b{color:#0B6F66}
.outro-wrap{display:flex;flex-direction:column;gap:34px;align-items:flex-start}
.outro-wrap .big{font-size:140px;font-weight:900;letter-spacing:8px;
  background:linear-gradient(102deg,#0B3556,#1374AE 55%,#7C6BE0);-webkit-background-clip:text;background-clip:text;color:transparent;
  filter:drop-shadow(0 8px 30px rgba(19,116,174,.16))}
.outro-wrap .note{font-size:32px;line-height:1.65;color:#2C5573;border:0;padding:0;max-width:1500px}
.sig{display:flex;align-items:center;gap:16px;margin-top:12px;color:var(--dim2);font-size:22px}
.sig .avatar{width:52px;height:52px;border-radius:50%;overflow:hidden;border:1px solid rgba(15,163,150,.30);background:#EAF4FB}
.sig .avatar svg{width:100%;height:100%;display:block}
.toc{display:flex;flex-direction:column;gap:20px;max-width:1500px;margin-top:4px}
.toc-row{display:flex;align-items:center;gap:24px;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:22px 30px;box-shadow:0 8px 22px rgba(20,60,90,.05)}
.toc-row .no{font-size:26px;font-weight:900;color:var(--a1);font-variant-numeric:tabular-nums;width:56px;flex:none}
.toc-row .txt{font-size:32px;font-weight:700;color:var(--ink)}
.section{display:flex;flex-direction:column;gap:18px;align-items:flex-start}
.section .sec-no{font-size:150px;line-height:1;font-weight:900;letter-spacing:4px;
  background:linear-gradient(120deg,#1374AE,#0FA396);-webkit-background-clip:text;background-clip:text;color:transparent}
.section .sec-title{font-size:76px;font-weight:900;color:var(--ink);letter-spacing:1px}
.section .sec-sub{font-size:34px;color:#2C5573;max-width:1400px;line-height:1.5}
.numbers{display:flex;gap:28px;max-width:1660px;margin-top:4px}
.numbers .num-card{flex:1;background:var(--card);border:1px solid var(--line);border-radius:24px;padding:34px 32px;display:flex;flex-direction:column;gap:14px;box-shadow:0 12px 30px rgba(20,60,90,.07)}
.numbers .num-card .v{font-size:96px;font-weight:900;line-height:1.05;letter-spacing:1px;font-variant-numeric:tabular-nums;
  background:linear-gradient(102deg,#0B3556,#1374AE 60%,#0FA396);-webkit-background-clip:text;background-clip:text;color:transparent}
.numbers .num-card .u{font-size:34px;font-weight:800;color:#15567E;margin-left:8px;-webkit-text-fill-color:#15567E}
.numbers .num-card .l{font-size:26px;font-weight:700;color:#1B4562}
.numbers .num-card .n{font-size:22px;line-height:1.5;color:var(--dim2)}
.steps{display:flex;flex-direction:column;gap:20px;max-width:1560px;margin-top:4px}
.step{display:flex;gap:24px;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:24px 30px;box-shadow:0 8px 22px rgba(20,60,90,.05)}
.step .no{width:50px;height:50px;flex:none;border-radius:50%;display:grid;place-items:center;font-size:24px;font-weight:900;
  background:linear-gradient(140deg,#1374AE,#0FA396);color:#fff}
.step .body{display:flex;flex-direction:column;gap:6px;min-width:0}
.step .body .h{font-size:31px;font-weight:800;color:var(--ink)}
.step .body .t{font-size:25px;line-height:1.5;color:#2C5573}
.note-card{max-width:1580px;background:var(--card);border:1px solid var(--line);border-radius:26px;padding:44px 50px;box-shadow:0 12px 30px rgba(20,60,90,.07)}
`;

function avatarRaw(brand) {
  try {
    if (!brand?.avatar) return '';
    return fs.readFileSync(brand.avatar, 'utf8').replace(/^<\?xml[^>]*>\s*/i, '');
  } catch {
    return '';
  }
}

function header(spec, index, total) {
  const raw = avatarRaw(spec.brand);
  const pct = Math.round(((index + 1) / total) * 100);
  return `<div class="brand"><div class="ring"><div class="in">${raw}</div></div>
      <div class="meta"><div class="name">${esc(spec.brand?.name ?? '')}</div><div class="tag">${esc(spec.brand?.tagline ?? '')}</div></div></div>
    <div class="topright"><div class="series-chip"><span class="dot"></span>${esc(spec.series ?? '')} · ${esc(spec.episode ?? '')}</div>
      <div class="folio">${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}</div></div>
    <div class="progress"><div class="p" style="width:${pct}%"></div></div>`;
}

function linesMarkup(lines) {
  return (Array.isArray(lines) ? lines : [String(lines ?? '')])
    .map((line, i) => {
      const text = esc(line).replace(/^([①②③④⑤⑥⑦⑧])/, '<b>$1</b>');
      return `<div class="line-item"><div class="no">${i + 1}</div><div>${text}</div></div>`;
    })
    .join('');
}

function renderSlide(slide, spec, index, total) {
  const deco = '<div class="grid"></div><div class="orb o1"></div><div class="orb o2"></div>';
  const type = slide?.type ?? 'text';
  const kicker = slide?.kicker ?? `${spec.series ?? ''} · ${spec.episode ?? ''}`;
  let body = '';

  if (type === 'cover') {
    const art = slide.coverArt ? `<div class="cover-art"><img src="${esc(slide.coverArt)}" alt=""></div>` : '<div class="ring-deco"></div>';
    body = `<div class="kicker-row"><span class="chip teal">${esc(kicker)}</span></div>
      <h1 class="hero">${esc(slide.title ?? spec.title ?? spec.series ?? '')}</h1>
      ${slide.subtitle ? `<div class="sub">${esc(slide.subtitle)}</div>` : ''}
      <div class="hline"></div>
      <div class="footnote"><span class="bar"></span>${esc(slide.footnote ?? '')}</div>
      ${art}`;
  } else if (type === 'key') {
    body = `<div class="keywrap">
      ${slide.label ? `<div class="label">${esc(slide.label)}</div>` : ''}
      <div class="value">${esc(num(slide.value))}<span class="unit">${esc(slide.unit ?? '')}</span></div>
      ${slide.note ? `<div class="note">${esc(slide.note)}</div>` : ''}
    </div>`;
  } else if (type === 'bars') {
    const bars = Array.isArray(slide.bars) ? slide.bars.slice(0, 9) : [];
    const max = Math.max(1, ...bars.map((b) => Number(b.value) || 0));
    const rows = bars
      .map(
        (b) => `<div class="bar-row"><div class="bl">${esc(b.label)}</div>
          <div class="track"><div class="fill" style="width:${Math.max(2, (Number(b.value) / max) * 100).toFixed(1)}%"></div></div>
          <div class="bv">${esc(num(b.value))}${esc(slide.valueUnit ?? '')}</div></div>`,
      )
      .join('');
    body = `<h2 class="title">${esc(slide.title ?? '')}</h2><div class="bars">${rows}</div>`;
  } else if (type === 'rank') {
    const items = Array.isArray(slide.items) ? slide.items.slice(0, 6) : [];
    const rows = items
      .map(
        (item, i) => `<div class="rank-row"><div class="no">${i + 1}</div>
          <div class="t">${esc(item.title)}</div>
          ${item.meta ? `<div class="m">${esc(item.meta)}</div>` : ''}
          ${item.value != null ? `<div class="v">${esc(num(item.value))}${esc(slide.valueUnit ?? '')}</div>` : ''}</div>`,
      )
      .join('');
    body = `<h2 class="title">${esc(slide.title ?? '')}</h2><div class="rank">${rows}</div>`;
  } else if (type === 'claim') {
    body = `<div class="claim-card"><div class="qmark">&ldquo;</div>
      <div class="quote">${esc(slide.quote ?? slide.text ?? '')}</div>
      ${slide.from ? `<div class="from"><span class="chip red">网传说法</span>${esc(slide.from)}</div>` : ''}</div>`;
  } else if (type === 'verdict') {
    const text = String(slide.verdict ?? '');
    const tone = slide.tone ?? (/半|部分|存疑|不足|看情况/.test(text) ? 'mid' : /谣|假|错|不实|误|没这回事/.test(text) ? 'bad' : /^真|属实|正确|成立/.test(text) ? 'good' : 'unknown');
    body = `<div class="verdict-wrap">
      <span class="chip amber">本期判定</span>
      <div class="stamp ${esc(tone)}">${esc(text)}</div>
      ${slide.reason ? `<div class="verdict-why">${esc(slide.reason)}</div>` : ''}</div>`;
  } else if (type === 'evidence') {
    const items = Array.isArray(slide.items) ? slide.items.slice(0, 5) : [];
    const rows = items
      .map(
        (it, i) => `<div class="ev-item"><div class="idx">${i + 1}</div><div class="body">
          <div class="src"><span class="kind">${esc(sourceKind(it.source))}</span><span class="name">${esc(it.source ?? '')}</span></div>
          <div class="txt">${esc(it.text ?? '')}</div></div></div>`,
      )
      .join('');
    body = `<h2 class="title">${esc(slide.title ?? '')}</h2><div class="evidence">${rows}</div>`;
  } else if (type === 'compare') {
    const col = (side, cls, icon) => `<div class="col ${cls}"><div class="h">${icon}${esc(side?.title ?? '')}</div>${(side?.items ?? [])
      .map((line) => `<div class="li"><span class="dot"></span><span>${esc(line)}</span></div>`).join('')}</div>`;
    body = `<h2 class="title">${esc(slide.title ?? '')}</h2><div class="compare">${col(slide.left, 'bad', '✕ ')}
      <div class="vs"><div class="line"></div><div class="badge">VS</div><div class="line"></div></div>
      ${col(slide.right, 'good', '✓ ')}</div>`;
  } else if (type === 'sources') {
    const items = Array.isArray(slide.items) ? slide.items.slice(0, 6) : [];
    const rows = items
      .map((it, i) => {
        const note = /^(换算说明|口径说明|说明|注|备注)[：:]/.test(String(it));
        if (note) return `<div class="src-row note-row"><div class="idx">·</div><div class="txt">${esc(it)}</div></div>`;
        return `<div class="src-row"><div class="idx">${i + 1}</div><div class="txt">${esc(it)}</div>
          <span class="kind ${esc(sourceKind(it))}">${esc(sourceKind(it))}</span></div>`;
      })
      .join('');
    body = `<h2 class="title">${esc(slide.title ?? '信源')}</h2><div class="sources">${rows}</div>`;
  } else if (type === 'toc') {
    const items = Array.isArray(slide.items) ? slide.items.slice(0, 5) : [];
    body = `<h2 class="title">${esc(slide.title ?? '本期看点')}</h2><div class="toc">${items
      .map((it, i) => `<div class="toc-row"><div class="no">${String(i + 1).padStart(2, '0')}</div><div class="txt">${esc(it)}</div></div>`)
      .join('')}</div>`;
  } else if (type === 'section') {
    body = `<div class="section"><div class="sec-no">${esc(slide.no ?? '01')}</div>
      <div class="sec-title">${esc(slide.title ?? '')}</div>
      ${slide.subtitle ? `<div class="sec-sub">${esc(slide.subtitle)}</div>` : ''}</div>`;
  } else if (type === 'numbers') {
    const items = Array.isArray(slide.items) ? slide.items.slice(0, 3) : [];
    body = `<h2 class="title">${esc(slide.title ?? '')}</h2><div class="numbers">${items
      .map((it) => `<div class="num-card"><div class="v">${esc(num(it.value))}<span class="u">${esc(it.unit ?? '')}</span></div><div class="l">${esc(it.label ?? '')}</div>${it.note ? `<div class="n">${esc(it.note)}</div>` : ''}</div>`)
      .join('')}</div>`;
  } else if (type === 'steps') {
    const items = Array.isArray(slide.items) ? slide.items.slice(0, 4) : [];
    body = `<h2 class="title">${esc(slide.title ?? '')}</h2><div class="steps">${items
      .map((it, i) => `<div class="step"><div class="no">${i + 1}</div><div class="body"><div class="h">${esc(it.label ?? '')}</div>${it.text ? `<div class="t">${esc(it.text)}</div>` : ''}</div></div>`)
      .join('')}</div>`;
  } else if (type === 'outro') {
    const raw = avatarRaw(spec.brand);
    body = `<div class="outro-wrap"><div class="big">${esc(slide.title ?? '查证完毕')}</div>
      ${slide.note ? `<div class="note">${esc(slide.note)}</div>` : ''}
      <div class="sig"><div class="avatar">${raw}</div><span>${esc(spec.brand?.name ?? '')} · ${esc(spec.brand?.tagline ?? '')}</span></div></div>`;
  } else {
    body = `<h2 class="title">${esc(slide.title ?? '')}</h2><div class="lines">${linesMarkup(slide.lines)}</div>`;
  }

  return `<!doctype html><html><head><meta charset="utf-8"><style>${THEME}</style></head>
<body>${deco}<div class="slide${slide?.coverArt ? ' has-art' : ''}">${header(spec, index, total)}${body}</div></body></html>`;
}

function shoot(html, pngPath, spec, buildDir) {
  const htmlPath = pngPath.replace(/\.png$/i, '.html');
  fs.writeFileSync(htmlPath, html, 'utf8');
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    `--force-device-scale-factor=${spec.supersample}`,
    `--user-data-dir=${path.join(buildDir, 'edge-profile')}`,
    `--window-size=${spec.width},${spec.height}`,
    `--screenshot=${pngPath}`,
    'file:///' + htmlPath.replace(/\\/g, '/'),
  ];
  try {
    execFileSync(EDGE, args, { stdio: 'pipe', timeout: 120000 });
  } catch {
    // Edge 无头模式即使成功也会往 stderr 写噪音；以文件是否落盘为准
  }
  if (!fs.existsSync(pngPath)) throw new Error(`截图没有生成：${pngPath}`);
}

function secondsOf(slide) {
  const fallback = slide?.type === 'cover' || slide?.type === 'outro' ? 3.2 : 4.6;
  const value = Number(slide?.seconds);
  return Number.isFinite(value) && value > 0.5 ? value : fallback;
}

/** 每张卡一个镜头：偶数张慢推近、奇数张慢推近+微移，避免呆板 */
function frameFilter(index, frames, spec) {
  const { width, height, fps } = spec;
  if (!spec.motion) return `scale=${width}:${height}:flags=lanczos,fps=${fps},setsar=1,format=yuv420p`;
  const target = index % 2 === 0 ? 1.065 : 1.10;
  const step = (target - 1) / Math.max(1, frames);
  return `zoompan=z='min(zoom+${step.toFixed(6)},${target})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps},setsar=1,format=yuv420p`;
}

function compose(frames, durations, spec) {
  const { fps, transition } = spec;
  const args = ['-y'];
  frames.forEach((frame, i) => {
    if (spec.motion) args.push('-i', frame); // zoompan 自己生成 d 帧
    else args.push('-loop', '1', '-framerate', String(fps), '-t', String(durations[i]), '-i', frame);
  });
  let filter = frames
    .map((_, i) => `[${i}:v]${frameFilter(i, Math.round(durations[i] * fps), spec)}[v${i}]`)
    .join(';');
  let last = '[v0]';
  let offset = 0;
  for (let i = 1; i < frames.length; i++) {
    offset += durations[i - 1] - transition;
    const label = `[x${i}]`;
    filter += `;${last}[v${i}]xfade=transition=fade:duration=${transition}:offset=${offset.toFixed(3)}${label}`;
    last = label;
  }
  if (spec.subtitles) {
    filter += `;${last}subtitles=subs.ass[vout]`;
    last = '[vout]';
  }
  args.push('-filter_complex', filter, '-map', last,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '18',
    '-pix_fmt', 'yuv420p', '-r', String(fps), '-movflags', '+faststart', spec.out);
  if (process.env.DEBUG_FFMPEG) console.error('FFMPEG:', FFMPEG, args.join(' '));
  try {
    execFileSync(FFMPEG, args, { stdio: 'pipe', cwd: spec.buildDir, timeout: 45 * 60 * 1000 });
  } catch (error) {
    if (process.env.DEBUG_FFMPEG) console.error('ffmpeg stderr:', String(error.stderr ?? '').slice(-3000));
    throw error;
  }
  if (process.env.DEBUG_FFMPEG) {
    const probe = execFileSync(ffprobeBin(), ['-v', 'error', '-show_entries', 'stream=nb_frames,duration', '-of', 'csv=p=0', spec.out], { stdio: 'pipe' });
    console.error('output probe:', String(probe).trim());
  }
}

function composeConcat(frames, durations, spec) {
  const listPath = path.join(spec.buildDir, 'concat.txt');
  const lines = [];
  frames.forEach((frame, i) => {
    lines.push(`file '${frame.replace(/'/g, "'\\''")}'`);
    lines.push(`duration ${durations[i]}`);
  });
  lines.push(`file '${frames[frames.length - 1].replace(/'/g, "'\\''")}'`);
  fs.writeFileSync(listPath, lines.join('\n'), 'utf8');
  const vf = [`scale=${spec.width}:${spec.height}:flags=lanczos`, `fps=${spec.fps}`, 'format=yuv420p'];
  if (spec.subtitles) vf.push('subtitles=subs.ass');
  execFileSync(
    FFMPEG,
    ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-vf', vf.join(','),
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-r', String(spec.fps), '-movflags', '+faststart', spec.out],
    { stdio: 'pipe', cwd: spec.buildDir, timeout: 45 * 60 * 1000 },
  );
}

function main() {
  const specPath = process.argv[2];
  if (!specPath) {
    console.error('用法：node render.mjs <episode.json>');
    process.exit(1);
  }
  const specFile = path.resolve(specPath);
  const raw = JSON.parse(fs.readFileSync(specFile, 'utf8').replace(/^\uFEFF/, ''));
  const baseDir = path.dirname(specFile);
  const out = path.resolve(baseDir, raw.out ?? 'episode.mp4');
  const spec = {
    ...raw,
    out,
    width: Number(raw.width) || 1920,
    height: Number(raw.height) || 1080,
    fps: Number(raw.fps) || 30,
    transition: Number.isFinite(Number(raw.transition)) ? Number(raw.transition) : 0.5,
    motion: raw.motion === true,
    supersample: Math.min(2, Math.max(1, Number(raw.supersample) || 2)),
    buildDir: path.join(path.dirname(out), `.build-${path.basename(out, path.extname(out))}`),
  };
  const slides = Array.isArray(spec.slides) ? spec.slides : [];
  if (slides.length < 2) throw new Error('slides 至少要 2 张');

  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.mkdirSync(spec.buildDir, { recursive: true });

  const frames = [];
  let durations = [];
  slides.forEach((slide, index) => {
    const png = path.join(spec.buildDir, `frame-${String(index).padStart(2, '0')}.png`);
    shoot(renderSlide(slide, spec, index, slides.length), png, spec, spec.buildDir);
    frames.push(png);
    durations.push(secondsOf(slide));
  });

  // 旁白：任何一张卡写了 narration，就 TTS 配音 + 按配音时长调整停留 + 烧字幕
  const narrations = slides.map((slide) => (typeof slide?.narration === 'string' && slide.narration.trim() ? slide.narration.trim() : ''));
  const hasVoice = narrations.some(Boolean);
  let voices = [];
  if (hasVoice) {
    voices = narrations.map((text, index) => {
      if (!text) return null;
      const wav = path.join(spec.buildDir, `voice-${String(index).padStart(2, '0')}.wav`);
      const info = tts(text, wav);
      return { text, wav, duration: info.duration, engine: info.engine };
    });
    durations = durations.map((duration, index) => (voices[index] ? Math.max(duration, voices[index].duration + 1.1) : duration));
    spec.subtitles = writeSubtitles(voices, durations, spec);
  }

  const silent = hasVoice ? path.join(spec.buildDir, 'video-silent.mp4') : out;
  const videoSpec = { ...spec, out: silent };
  try {
    compose(frames, durations, videoSpec);
  } catch (error) {
    console.error('运镜/转场合成失败，退回静态拼接：', error.message);
    composeConcat(frames, durations, videoSpec);
  }
  if (!fs.existsSync(silent)) throw new Error('没有生成视频文件：' + silent);
  if (hasVoice) {
    const mix = buildVoiceTrack(voices, durations, spec);
    if (mix) muxVoice(silent, mix, out);
    else fs.copyFileSync(silent, out);
  }

  const cover = path.join(path.dirname(out), 'cover.png');
  try {
    // 封面单独压到 1080p（2x 截图太大，B 站封面有 3MB 限制）
    execFileSync(FFMPEG, ['-y', '-i', frames[0], '-vf', `scale=${spec.width}:${spec.height}:flags=lanczos`, '-frames:v', '1', cover], { stdio: 'pipe', timeout: 120000 });
  } catch {
    fs.copyFileSync(frames[0], cover);
  }
  const total = durations.reduce((a, b) => a + b, 0) - spec.transition * (frames.length - 1);
  const size = fs.statSync(out).size;
  console.log(JSON.stringify({
    ok: true,
    video: out,
    cover,
    slides: frames.length,
    seconds: Math.round(total * 10) / 10,
    sizeMB: Math.round((size / 1024 / 1024) * 10) / 10,
    resolution: `${spec.width}x${spec.height}`,
    supersample: spec.supersample,
    motion: spec.motion,
    voice: hasVoice,
    voiceEngine: hasVoice ? [...new Set(voices.filter(Boolean).map((v) => v.engine))].join('+') : null,
    subtitles: Boolean(spec.subtitles),
  }, null, 2));
}

main();

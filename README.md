# srt-peek

字幕文件体检：给 SRT / WebVTT 字幕做一次「能不能看」检查——条数与时间轴、
每条的阅读速度（CPS）、重叠 / 倒序 / 空条目 / 过长单行 / 一闪而过 /
畸形时间戳，全部标出来，并给出条目间隔统计。

Zero-dependency Node CLI (>= 18). No install, no network.

## 为什么需要它

字幕最常见的问题不是错别字，而是**看不完**：一条 30 个字的台词只停留
0.7 秒（41 CPS，正常阅读上限约 20 CPS）、两条字幕时间重叠、顺序倒了、
有空条目、时间戳写坏导致整条被播放器丢弃。这些问题肉眼扫文件很难发现，
等观众投诉就晚了。srt-peek 一条命令把它们全列出来，还能用 `--check`
挂进 CI / 发布流水线，字幕不合格直接拦截。

适合：短视频 / 课程 / 短片发布前自查、ASR 自动字幕修前摸底、
批量检查一批字幕文件。

## 用法

```bash
node bin/srt-peek.js [--json] [--check] [--list] [--top N] \
  [--max-cps N] [--max-line N] <file.srt|file.vtt> [more...]
```

- 格式自动识别（`WEBVTT` 头 → VTT，否则 SRT）；VTT 的 `NOTE`/`STYLE`/
  `REGION` 块、cue 标识、定位参数（`align:start` 等）、`<v 说话人>` /
  `<i>` 标签都正确处理，CPS 只数观众实际看到的字（按 Unicode 码点计，
  中文一字一个）。
- 默认输出 Markdown 报告：概览 + 问题条目表 + CPS 最快的几条。
- `--list` 列出全部条目；`--top N` 控制最快榜条数（默认 5）。
- `--json` 机器可读输出（每条的起止毫秒、CPS、问题列表都在）。
- `--check`：任一文件有解析错误或条目问题时 exit 1（CI 门禁）。
- `--max-cps N` 阅读速度上限（默认 20 字/秒）；`--max-line N` 单行
  字数上限（默认 42）。另外固定检查：单条少于 0.8 秒（一闪而过）、
  超过 7 秒、超过 2 行、时长 ≤ 0。
- 畸形块（坏时间戳、缺时间行）按行号报为 parse error，不中断整文件。

## 示例

干净的字幕（`examples/clean.srt`）：

```console
$ node bin/srt-peek.js examples/clean.srt
## examples/clean.srt (SRT)

- cues: 3, 4 lines, 39 chars
- timeline: 00:00:01.000 .. 00:00:09.000 (span 8.0s, on screen 7.0s, coverage 88%)
- reading speed: avg 5.5 CPS, max 7.2 CPS (limit 20)
- gaps between cues: min 500ms, median 500ms, mean 500ms, max 0.5s (after cue #1)
- problems: 0 issue(s) on 0 cue(s), 0 parse error(s)
```

有问题的 VTT（`examples/messy.vtt`，含重叠、高 CPS、零时长、空条目、
坏时间戳），`--check` 退出码为 1：

```console
$ node bin/srt-peek.js --check examples/messy.vtt; echo "exit=$?"
## examples/messy.vtt (VTT)

- cues: 4, 3 lines, 52 chars
- timeline: 00:00:01.000 .. 00:00:08.000 (span 7.0s, on screen 4.7s, coverage 67%)
- reading speed: avg 17.0 CPS, max 41.4 CPS (limit 20)
- gaps between cues: min 1000ms, median 1800ms, mean 1400ms, max 1.8s (after cue #2)
- problems: 5 issue(s) on 3 cue(s), 1 parse error(s)

Parse errors:

- line 18: malformed timestamp: "00:0X.000 --> 00:09.000"

Problem cues:

| # | start | dur | CPS | issues | text |
|---|---|---|---|---|---|
| 2 | 00:00:02.500 | 0.7s | 41.4 | flash cue (700ms < 800ms); reading too fast (41.4 CPS > 20); overlaps previous cue by 500ms | 这一条和上一条重叠，而且语速快得根本来不及看完这一整句话啊 |
| 3 | 00:00:05.000 | 0.0s | - | non-positive duration (0ms) | 时长为零 |
| 4 | 00:00:06.000 | 2.0s | 0.0 | empty cue |  |
exit=1
```

## 作为库使用

```js
const { inspect } = require('./lib/srt');
const r = inspect(fs.readFileSync('movie.srt', 'utf8'), { maxCps: 17 });
console.log(r.stats, r.problemCues);
```

## 测试

```bash
npm test   # node --test, 10 tests
```

覆盖：SRT/VTT 解析（NOTE 块、cue id、定位参数、说话人标签）、CPS 计算、
重叠/倒序、空条目/长行/高 CPS/一闪而过/零时长、畸形时间戳、间隔统计、
阈值可配、CLI `--check` 退出码与 `--json` 输出。

## License

MIT

# srt-peek

Subtitle health check for SRT / WebVTT files: cue count, timeline and
coverage, per-cue reading speed (CPS), overlaps, out-of-order cues,
empty cues, over-long lines, flash/zero durations, malformed
timestamps, and inter-cue gap statistics. Zero-dependency Node >= 18.

## When to use

- Before publishing or muxing subtitles (video, course, short film):
  catch cues nobody can read in time (CPS > 20 by default), cues that
  overlap or run backwards, empty cues, and broken timestamps.
- Checking machine-generated / ASR subtitles before hand-fixing: the
  problem-cue table says exactly which cues to touch.
- CI gate: `--check` exits 1 when a file has any parse error or cue
  issue, so bad subtitles fail the build.

## Commands

```bash
node bin/srt-peek.js [--json] [--check] [--list] [--top N] \
  [--max-cps N] [--max-line N] <file.srt|file.vtt> [more...]
```

Format is auto-detected (WEBVTT header vs SRT). Default output is a
Markdown report with the problem cues and the fastest-CPS cues;
`--list` shows every cue, `--json` is machine-readable. Thresholds:
`--max-cps` (default 20 chars/sec) and `--max-line` (default 42
chars). Malformed blocks are reported with line numbers, never crash
the run.

'use strict';
// srt-peek core: parse SRT / WebVTT subtitles and audit them for the
// problems that make subtitles unreadable — overlaps, out-of-order cues,
// empty cues, over-long lines, and reading speed (CPS) that is too fast.
// Zero dependencies; pure string in, plain object out.

// "00:01:02,500" (SRT) / "01:02.500" or "00:01:02.500" (VTT) -> ms, or null.
function parseTimestamp(s) {
  const m = /^(?:(\d+):)?([0-5]?\d):([0-5]\d)[.,](\d{1,3})$/.exec(String(s).trim());
  if (!m) return null;
  const [, h, min, sec, frac] = m;
  return ((Number(h || 0) * 60 + Number(min)) * 60 + Number(sec)) * 1000 +
    Number(frac.padEnd(3, '0'));
}

function formatTimestamp(ms) {
  if (ms == null || !Number.isFinite(ms)) return '-';
  const sign = ms < 0 ? '-' : '';
  ms = Math.abs(Math.round(ms));
  const h = Math.floor(ms / 3600000);
  const min = Math.floor((ms % 3600000) / 60000);
  const sec = Math.floor((ms % 60000) / 1000);
  const frac = ms % 1000;
  const p = (n, w) => String(n).padStart(w, '0');
  return `${sign}${p(h, 2)}:${p(min, 2)}:${p(sec, 2)}.${p(frac, 3)}`;
}

// Visible text only: drop <i>/<font>/<c.class>/<00:00:01.000> tags and
// ASS-style override blocks {\an8}. CPS should measure what a viewer reads.
function stripTags(line) {
  return line
    .replace(/\{[^}]*\}/g, '')
    .replace(/<[^>]*>/g, '')
    .trim();
}

const TIMING_RE = /^(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/;

// Parse subtitle text. format: 'srt' | 'vtt' | undefined (auto-detect).
// Returns { format, cues, errors } — malformed blocks land in errors with
// 1-based line numbers instead of throwing, so one bad cue never hides
// the rest of the file.
function parseSubtitles(text, format) {
  const src = String(text).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const detected = format ||
    (/^WEBVTT\b/.test(src.trimStart()) ? 'vtt' : 'srt');
  const lines = src.split('\n');
  const cues = [];
  const errors = [];

  // Split into blank-line-separated blocks, remembering where each starts.
  const blocks = [];
  let cur = null;
  lines.forEach((line, i) => {
    if (line.trim() === '') { cur = null; return; }
    if (!cur) { cur = { startLine: i + 1, lines: [] }; blocks.push(cur); }
    cur.lines.push(line);
  });

  for (const block of blocks) {
    const first = block.lines[0].trim();
    if (detected === 'vtt') {
      if (/^WEBVTT\b/.test(first)) continue;               // header (+ metadata)
      if (/^(NOTE|STYLE|REGION)\b/.test(first)) continue;  // metadata blocks
    }

    // Timing line is first, or second after an index / cue identifier.
    let timingIdx = block.lines.findIndex((l) => l.includes('-->'));
    if (timingIdx === -1) {
      errors.push({ line: block.startLine, message: `missing timing line: "${first.slice(0, 60)}"` });
      continue;
    }
    if (timingIdx > 1) {
      errors.push({ line: block.startLine, message: 'unexpected lines before timing line' });
      continue;
    }
    const id = timingIdx === 1 ? first : null;
    const timingLine = block.lines[timingIdx].trim();
    const m = TIMING_RE.exec(timingLine);
    const startMs = m ? parseTimestamp(m[1]) : null;
    const endMs = m ? parseTimestamp(m[2]) : null;
    if (startMs == null || endMs == null) {
      errors.push({
        line: block.startLine + timingIdx,
        message: `malformed timestamp: "${timingLine.slice(0, 60)}"`,
      });
      continue;
    }
    const rawLines = block.lines.slice(timingIdx + 1);
    const textLines = rawLines.map(stripTags);
    cues.push({
      index: cues.length + 1,
      id,
      line: block.startLine + timingIdx,
      startMs,
      endMs,
      durationMs: endMs - startMs,
      lines: textLines,
      text: textLines.filter(Boolean).join(' '),
    });
  }
  return { format: detected, cues, errors };
}

const DEFAULTS = { maxCps: 20, maxLine: 42, maxLines: 2, minDurationMs: 800, maxDurationMs: 7000 };

// Audit parsed cues. Adds chars/cps/issues to each cue (in place, also
// returned) and computes file-level stats including inter-cue gaps.
function analyze(parsed, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const cues = parsed.cues;
  let prev = null;
  const gaps = [];
  let largestGap = null;

  for (const cue of cues) {
    cue.chars = [...cue.text].length; // code points, so CJK/emoji count once
    cue.cps = cue.durationMs > 0 ? cue.chars / (cue.durationMs / 1000) : null;
    cue.issues = [];
    if (!cue.text) cue.issues.push('empty cue');
    if (cue.durationMs <= 0) cue.issues.push(`non-positive duration (${cue.durationMs}ms)`);
    else if (cue.durationMs < o.minDurationMs) cue.issues.push(`flash cue (${cue.durationMs}ms < ${o.minDurationMs}ms)`);
    else if (cue.durationMs > o.maxDurationMs) cue.issues.push(`over-long duration (${(cue.durationMs / 1000).toFixed(1)}s > ${o.maxDurationMs / 1000}s)`);
    if (cue.cps != null && cue.cps > o.maxCps) cue.issues.push(`reading too fast (${cue.cps.toFixed(1)} CPS > ${o.maxCps})`);
    const longest = Math.max(0, ...cue.lines.map((l) => [...l].length));
    cue.longestLine = longest;
    if (longest > o.maxLine) cue.issues.push(`line too long (${longest} chars > ${o.maxLine})`);
    const shownLines = cue.lines.filter(Boolean).length;
    if (shownLines > o.maxLines) cue.issues.push(`too many lines (${shownLines} > ${o.maxLines})`);
    if (prev) {
      if (cue.startMs < prev.startMs) cue.issues.push('out of order (starts before previous cue)');
      else if (cue.startMs < prev.endMs) cue.issues.push(`overlaps previous cue by ${prev.endMs - cue.startMs}ms`);
      const gap = cue.startMs - prev.endMs;
      if (gap >= 0) {
        gaps.push(gap);
        if (!largestGap || gap > largestGap.gapMs) {
          largestGap = { gapMs: gap, afterIndex: prev.index, beforeIndex: cue.index };
        }
      }
    }
    prev = cue;
  }

  const sortedGaps = [...gaps].sort((a, b) => a - b);
  const median = sortedGaps.length
    ? sortedGaps[Math.floor(sortedGaps.length / 2)] : null;
  const firstStartMs = cues.length ? Math.min(...cues.map((c) => c.startMs)) : null;
  const lastEndMs = cues.length ? Math.max(...cues.map((c) => c.endMs)) : null;
  const spanMs = cues.length ? lastEndMs - firstStartMs : 0;
  const cueTimeMs = cues.reduce((s, c) => s + Math.max(0, c.durationMs), 0);
  const cpsValues = cues.map((c) => c.cps).filter((v) => v != null);
  const issueCues = cues.filter((c) => c.issues.length);

  return {
    format: parsed.format,
    errors: parsed.errors,
    cues,
    thresholds: o,
    stats: {
      cueCount: cues.length,
      firstStartMs,
      lastEndMs,
      spanMs,
      cueTimeMs,
      coverage: spanMs > 0 ? cueTimeMs / spanMs : null,
      totalChars: cues.reduce((s, c) => s + c.chars, 0),
      totalLines: cues.reduce((s, c) => s + c.lines.filter(Boolean).length, 0),
      avgCps: cpsValues.length ? cpsValues.reduce((a, b) => a + b, 0) / cpsValues.length : null,
      maxCps: cpsValues.length ? Math.max(...cpsValues) : null,
      gaps: {
        count: gaps.length,
        minMs: gaps.length ? Math.min(...gaps) : null,
        medianMs: median,
        maxMs: gaps.length ? Math.max(...gaps) : null,
        meanMs: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null,
        largest: largestGap,
      },
      issueCueCount: issueCues.length,
      issueCount: issueCues.reduce((s, c) => s + c.issues.length, 0),
      errorCount: parsed.errors.length,
    },
    // Fastest-reading cues first — the ones a viewer cannot keep up with.
    worstCps: [...cues].filter((c) => c.cps != null)
      .sort((a, b) => b.cps - a.cps),
    problemCues: issueCues,
  };
}

function inspect(text, opts = {}) {
  return analyze(parseSubtitles(text, opts.format), opts);
}

module.exports = { parseTimestamp, formatTimestamp, stripTags, parseSubtitles, analyze, inspect, DEFAULTS };

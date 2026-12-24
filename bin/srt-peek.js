#!/usr/bin/env node
'use strict';
// srt-peek: subtitle health check for SRT / WebVTT files.
// Usage: node bin/srt-peek.js [--json] [--check] [--list] [--top N]
//          [--max-cps N] [--max-line N] <file.srt|file.vtt> [...]
const fs = require('node:fs');
const { inspect, formatTimestamp } = require('../lib/srt');

function usage() {
  console.error('usage: srt-peek [--json] [--check] [--list] [--top N] [--max-cps N] [--max-line N] <file.srt|file.vtt> [more...]');
  console.error('  --json       machine-readable output');
  console.error('  --check      exit 1 if any file has parse errors or cue issues (CI gate)');
  console.error('  --list       list every cue, not just the fastest/problem ones');
  console.error('  --top N      how many fastest-CPS cues to show (default 5)');
  console.error('  --max-cps N  reading-speed limit in chars/sec (default 20)');
  console.error('  --max-line N max chars per line (default 42)');
}

const secs = (ms) => ms == null ? '-' : `${(ms / 1000).toFixed(1)}s`;
const esc = (s) => String(s).replace(/\|/g, '\\|');

function report(file, r, opts) {
  const s = r.stats;
  const out = [];
  out.push(`## ${file} (${r.format.toUpperCase()})`, '');
  out.push(`- cues: ${s.cueCount}, ${s.totalLines} lines, ${s.totalChars} chars`);
  if (s.cueCount) {
    out.push(`- timeline: ${formatTimestamp(s.firstStartMs)} .. ${formatTimestamp(s.lastEndMs)}` +
      ` (span ${secs(s.spanMs)}, on screen ${secs(s.cueTimeMs)}` +
      (s.coverage != null ? `, coverage ${(s.coverage * 100).toFixed(0)}%` : '') + ')');
    out.push(`- reading speed: avg ${s.avgCps == null ? '-' : s.avgCps.toFixed(1)} CPS,` +
      ` max ${s.maxCps == null ? '-' : s.maxCps.toFixed(1)} CPS (limit ${r.thresholds.maxCps})`);
    if (s.gaps.count) {
      out.push(`- gaps between cues: min ${s.gaps.minMs}ms, median ${s.gaps.medianMs}ms,` +
        ` mean ${Math.round(s.gaps.meanMs)}ms, max ${secs(s.gaps.maxMs)}` +
        (s.gaps.largest ? ` (after cue #${s.gaps.largest.afterIndex})` : ''));
    }
  }
  out.push(`- problems: ${s.issueCount} issue(s) on ${s.issueCueCount} cue(s), ${s.errorCount} parse error(s)`);

  if (r.errors.length) {
    out.push('', 'Parse errors:', '');
    for (const e of r.errors) out.push(`- line ${e.line}: ${e.message}`);
  }
  if (r.problemCues.length) {
    out.push('', 'Problem cues:', '');
    out.push('| # | start | dur | CPS | issues | text |');
    out.push('|---|---|---|---|---|---|');
    for (const c of r.problemCues) {
      out.push(`| ${c.index} | ${formatTimestamp(c.startMs)} | ${secs(c.durationMs)} | ` +
        `${c.cps == null ? '-' : c.cps.toFixed(1)} | ${esc(c.issues.join('; '))} | ${esc(c.text.slice(0, 50))} |`);
    }
  }
  const shown = opts.list ? r.cues : r.worstCps.slice(0, opts.top);
  if (shown.length) {
    out.push('', opts.list ? 'All cues:' : `Fastest ${shown.length} cues by CPS:`, '');
    out.push('| # | start | end | dur | chars | CPS | text |');
    out.push('|---|---|---|---|---|---|---|');
    for (const c of shown) {
      out.push(`| ${c.index} | ${formatTimestamp(c.startMs)} | ${formatTimestamp(c.endMs)} | ` +
        `${secs(c.durationMs)} | ${c.chars} | ${c.cps == null ? '-' : c.cps.toFixed(1)} | ${esc(c.text.slice(0, 50))} |`);
    }
  }
  out.push('');
  return out.join('\n');
}

function main(argv) {
  const opts = { json: false, check: false, list: false, top: 5 };
  const inspectOpts = {};
  const files = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--check') opts.check = true;
    else if (a === '--list') opts.list = true;
    else if (a === '--top') opts.top = Math.max(0, parseInt(argv[++i], 10) || 0);
    else if (a === '--max-cps') inspectOpts.maxCps = Number(argv[++i]) || undefined;
    else if (a === '--max-line') inspectOpts.maxLine = Number(argv[++i]) || undefined;
    else if (a === '-h' || a === '--help') { usage(); return 0; }
    else if (a.startsWith('-')) { console.error(`unknown option: ${a}`); usage(); return 2; }
    else files.push(a);
  }
  if (!files.length) { usage(); return 2; }

  let failed = false;
  const results = [];
  for (const file of files) {
    try {
      const r = inspect(fs.readFileSync(file, 'utf8'), inspectOpts);
      results.push({ file, ok: true, result: r });
      if (r.stats.issueCount || r.stats.errorCount) failed = true;
    } catch (err) {
      results.push({ file, ok: false, error: err.message });
      failed = true;
    }
  }

  if (opts.json) {
    console.log(JSON.stringify(results.map((r) => r.ok ? {
      file: r.file, ok: true, format: r.result.format,
      thresholds: r.result.thresholds, stats: r.result.stats,
      errors: r.result.errors,
      cues: r.result.cues.map((c) => ({
        index: c.index, id: c.id, line: c.line,
        startMs: c.startMs, endMs: c.endMs, durationMs: c.durationMs,
        chars: c.chars, cps: c.cps == null ? null : Number(c.cps.toFixed(2)),
        longestLine: c.longestLine, lines: c.lines, text: c.text, issues: c.issues,
      })),
    } : r), null, 2));
  } else {
    for (const r of results) {
      console.log(r.ok ? report(r.file, r.result, opts) : `## ${r.file}\n\nERROR: ${r.error}\n`);
    }
  }
  return opts.check && failed ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { main, report };

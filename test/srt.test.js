'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseTimestamp, formatTimestamp, parseSubtitles, inspect } = require('../lib/srt');

const BIN = path.join(__dirname, '..', 'bin', 'srt-peek.js');

test('parseTimestamp handles SRT comma, VTT dot and short form', () => {
  assert.equal(parseTimestamp('00:01:02,500'), 62500);
  assert.equal(parseTimestamp('00:01:02.500'), 62500);
  assert.equal(parseTimestamp('01:02.5'), 62500);
  assert.equal(parseTimestamp('00:0X.000'), null);
  assert.equal(parseTimestamp('nonsense'), null);
  assert.equal(formatTimestamp(62500), '00:01:02.500');
});

test('parses a clean SRT with stats and no issues', () => {
  const r = inspect([
    '1', '00:00:01,000 --> 00:00:03,000', '你好，世界。', '',
    '2', '00:00:04,000 --> 00:00:06,000', '第二句', '分两行。', '',
  ].join('\n'));
  assert.equal(r.format, 'srt');
  assert.equal(r.stats.cueCount, 2);
  assert.equal(r.stats.issueCount, 0);
  assert.equal(r.stats.errorCount, 0);
  assert.equal(r.stats.spanMs, 5000);
  assert.equal(r.stats.coverage, 0.8);
  assert.equal(r.cues[1].text, '第二句 分两行。');
});

test('parses VTT: header, NOTE block, cue id, settings, voice tags', () => {
  const r = inspect([
    'WEBVTT - title', '',
    'NOTE', 'skip me', '',
    'intro', '00:01.000 --> 00:03.000 align:start', '<v 老人>起来了？</v>', '',
    '00:04.000 --> 00:05.500', '<i>嗯。</i>', '',
  ].join('\n'));
  assert.equal(r.format, 'vtt');
  assert.equal(r.stats.cueCount, 2);
  assert.equal(r.cues[0].id, 'intro');
  assert.equal(r.cues[0].text, '起来了？');
  assert.equal(r.cues[1].text, '嗯。');
  assert.equal(r.stats.errorCount, 0);
});

test('CPS counts visible code points per second', () => {
  const r = inspect('1\n00:00:00,000 --> 00:00:02,000\n<i>1234567890</i>你好世界啊\n');
  assert.equal(r.cues[0].chars, 15);
  assert.equal(r.cues[0].cps, 7.5);
});

test('flags overlap and out-of-order cues', () => {
  const r = inspect([
    '1', '00:00:01,000 --> 00:00:04,000', '第一条', '',
    '2', '00:00:03,500 --> 00:00:05,000', '重叠了', '',
    '3', '00:00:02,000 --> 00:00:03,000', '倒序了', '',
  ].join('\n'));
  assert.match(r.cues[1].issues.join(' '), /overlaps previous cue by 500ms/);
  assert.match(r.cues[2].issues.join(' '), /out of order/);
});

test('flags empty cue, long line, fast CPS, flash and zero duration', () => {
  const r = inspect([
    '1', '00:00:01,000 --> 00:00:03,000', '', '',
    '2', '00:00:04,000 --> 00:00:05,000', 'x'.repeat(50), '',
    '3', '00:00:06,000 --> 00:00:06,400', '一闪而过', '',
    '4', '00:00:07,000 --> 00:00:07,000', '零时长', '',
  ].join('\n'));
  const all = r.cues.map((c) => c.issues.join(' '));
  assert.match(all[0], /empty cue/);
  assert.match(all[1], /line too long \(50 chars/);
  assert.match(all[1], /reading too fast \(50\.0 CPS/);
  assert.match(all[2], /flash cue/);
  assert.match(all[3], /non-positive duration/);
  assert.equal(r.cues[3].cps, null);
});

test('malformed timestamps and missing timing become errors, not crashes', () => {
  const r = inspect([
    '1', '00:0X:01,000 --> 00:00:03,000', '坏时间戳', '',
    'just some text with no timing', '',
    '2', '00:00:04,000 --> 00:00:06,000', '这一条是好的', '',
  ].join('\n'));
  assert.equal(r.stats.cueCount, 1);
  assert.equal(r.stats.errorCount, 2);
  assert.match(r.errors[0].message, /malformed timestamp/);
  assert.equal(r.errors[0].line, 2);
  assert.match(r.errors[1].message, /missing timing/);
});

test('gap statistics: min / median / max / largest location', () => {
  const r = inspect([
    '1', '00:00:00,000 --> 00:00:01,000', '一', '',
    '2', '00:00:01,500 --> 00:00:02,500', '二', '',
    '3', '00:00:05,500 --> 00:00:06,500', '三', '',
    '4', '00:00:07,000 --> 00:00:08,000', '四', '',
  ].join('\n'));
  assert.deepEqual(
    [r.stats.gaps.count, r.stats.gaps.minMs, r.stats.gaps.medianMs, r.stats.gaps.maxMs],
    [3, 500, 500, 3000]);
  assert.equal(r.stats.gaps.largest.afterIndex, 2);
});

test('thresholds are configurable', () => {
  const src = '1\n00:00:00,000 --> 00:00:01,000\n12345678901234567890\n';
  assert.equal(inspect(src).stats.issueCount, 0);            // exactly 20 CPS
  assert.match(inspect(src, { maxCps: 15 }).cues[0].issues.join(' '), /reading too fast/);
  assert.match(inspect(src, { maxLine: 10 }).cues[0].issues.join(' '), /line too long/);
});

test('CLI --check exits 1 on problems, 0 when clean; --json parses', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'srt-peek-'));
  const clean = path.join(dir, 'clean.srt');
  const messy = path.join(dir, 'messy.srt');
  fs.writeFileSync(clean, '1\n00:00:01,000 --> 00:00:03,000\n没问题。\n');
  fs.writeFileSync(messy, '1\n00:00:01,000 --> 00:00:01,200\n太快了根本看不完这一句\n');

  execFileSync(process.execPath, [BIN, '--check', clean]); // must not throw
  assert.throws(
    () => execFileSync(process.execPath, [BIN, '--check', messy], { stdio: 'pipe' }),
    (err) => err.status === 1);

  const json = JSON.parse(execFileSync(process.execPath, [BIN, '--json', messy], { encoding: 'utf8' }));
  assert.equal(json[0].format, 'srt');
  assert.equal(json[0].stats.cueCount, 1);
  assert.ok(json[0].cues[0].issues.length >= 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

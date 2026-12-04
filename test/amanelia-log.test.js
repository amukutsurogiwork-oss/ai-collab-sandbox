'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildRecord, checkUrl, send } = require('../scripts/amanelia-log');
const { pickLatestWake } = require('../scripts/mone-door');

const URL_OK = 'https://script.google.com/macros/s/AKfyEXAMPLE_ok-1/exec';

test('GAS の V3 の形で記録を作る (モネの名前・AI の印・版1)', () => {
  const r = buildRecord({ wakeId: 'DOOR-TEST-2', text: '扉の試験', now: new Date('2026-12-04T06:30:00Z') });
  assert.equal(r.protocol, 'AMANELIA-V3');
  assert.equal(r.aiName, 'Claude (モネ)');
  assert.equal(r.role, 'AI');
  assert.equal(r.revision, 1);
  assert.match(r.recordId, /^[A-Za-z0-9_-]{10,160}$/);
  assert.ok(r.recordId.endsWith('-a'));
  assert.match(r.recordId, /DOOR-TEST-2/);
  assert.match(r.recordId, /20261204153000/); // 日本時間
  assert.equal(r.text, '扉の試験');
});

test('空の文・長すぎる文・変な id は作らない', () => {
  assert.throws(() => buildRecord({ wakeId: 'A1', text: '  ' }));
  assert.throws(() => buildRecord({ wakeId: 'A1', text: 'x'.repeat(49001) }));
  assert.throws(() => buildRecord({ wakeId: 'a b;rm', text: 'x' }));
});

test('送り先は GAS の Web アプリの形だけ', () => {
  assert.equal(checkUrl(URL_OK), true);
  assert.equal(checkUrl('http://script.google.com/macros/s/x/exec'), false);
  assert.equal(checkUrl('https://evil.example/macros/s/x/exec'), false);
  assert.equal(checkUrl('https://script.google.com.evil.example/macros/s/x/exec'), false);
  assert.equal(checkUrl(undefined), false);
});

test('1回だけ送り、合言葉は本文に入れて送る。OK-V3 なら成功', async () => {
  const calls = [];
  const rec = buildRecord({ wakeId: 'T-1', text: 'hello' });
  const res = await send({ url: URL_OK, token: 'tok', record: rec,
    post: async (u, body) => { calls.push({ u, body }); return 'OK-V3'; } });
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(calls[0].body).token, 'tok');
  assert.deepEqual(res, { ok: true, reply: 'OK-V3' });
});

test('OK-V3 以外は失敗として返し、やり直さない', async () => {
  let n = 0;
  const rec = buildRecord({ wakeId: 'T-1', text: 'hello' });
  const res = await send({ url: URL_OK, token: 'tok', record: rec, post: async () => { n++; return 'Unauthorized'; } });
  assert.equal(n, 1);
  assert.equal(res.ok, false);
});

test('本文に合言葉が入っていたら送らない', async () => {
  const rec = buildRecord({ wakeId: 'T-1', text: 'xx tok-secret yy' });
  await assert.rejects(send({ url: URL_OK, token: 'tok-secret', record: rec, post: async () => 'OK-V3' }));
});

test('合言葉か送り先がなければ送らない', async () => {
  const rec = buildRecord({ wakeId: 'T-1', text: 'a' });
  await assert.rejects(send({ url: URL_OK, token: '', record: rec, post: async () => 'OK-V3' }));
  await assert.rejects(send({ url: 'https://x.example/', token: 't', record: rec, post: async () => 'OK-V3' }));
});

test('扉の一番新しい合図を拾う (持ち主の書き込みだけ・1行目だけ)', () => {
  const c = [
    { author_association: 'OWNER', created_at: '2026-12-04T06:00:00Z', body: '[AMANELIA-WAKE-MONE] from=a id=OLD-1' },
    { author_association: 'NONE', created_at: '2026-12-04T06:20:00Z', body: '[AMANELIA-WAKE-MONE] from=x id=EVIL-1' },
    { author_association: 'OWNER', created_at: '2026-12-04T06:10:00Z', body: '[AMANELIA-WAKE-MONE] from=amu id=NEW-1\n本文' },
    { author_association: 'OWNER', created_at: '2026-12-04T06:15:00Z', body: 'ふつうのコメント' },
  ];
  assert.deepEqual(pickLatestWake(c), { from: 'amu', id: 'NEW-1', at: '2026-12-04T06:10:00Z' });
  assert.equal(pickLatestWake([]), null);
});

test('送り先と合言葉の前後の空白や改行は取り除いて送る (貼り付けで入りやすいため)', async () => {
  const calls = [];
  const rec = buildRecord({ wakeId: 'T-1', text: 'hello' });
  const res = await send({ url: ` ${URL_OK} \n`, token: ' tok\n', record: rec,
    post: async (u, body) => { calls.push({ u, body }); return 'OK-V3'; } });
  assert.equal(res.ok, true);
  assert.equal(calls[0].u, URL_OK);
  assert.equal(JSON.parse(calls[0].body).token, 'tok');
});

test('ふつうの会話の記録は mone-chat の名前で作る (扉の記録と分ける)', () => {
  const { buildRecord } = require('../scripts/amanelia-log');
  const now = new Date('2026-12-04T10:00:00Z');
  const r = buildRecord({ wakeId: 'CHAT-1', text: 'よしひろさん: こんにちは\nモネ: こんにちは', now, kind: 'chat' });
  assert.equal(r.recordId, 'mone-chat-CHAT-1-20261204190000-a');
  assert.equal(r.role, 'AI');
  assert.equal(buildRecord({ wakeId: 'X', text: 't', now }).recordId, 'mone-door-X-20261204190000-a');
  assert.throws(() => buildRecord({ wakeId: 'X', text: 't', now, kind: 'other' }));
});

test('chat の使い方では、鍵がないとき送らずに知らせる', () => {
  const fs = require('node:fs'); const path = require('node:path'); const os = require('node:os');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'al-')), 'b.txt');
  fs.writeFileSync(f, 'テスト');
  const env = { ...process.env }; delete env.AMANELIA_GAS_URL; delete env.AMANELIA_GAS_TOKEN;
  const r = require('node:child_process').spawnSync(process.execPath,
    [path.join(__dirname, '..', 'scripts', 'amanelia-log.js'), 'chat', 'CHAT-1', f], { env, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /送り先/);
});

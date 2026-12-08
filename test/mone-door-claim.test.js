'use strict';
// モネの扉 (next + 予約) の追加レビュー分と、Cloud を使わない結合試験。
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const door = require('../scripts/mone-door');
const log = require('../scripts/amanelia-log');

const O = 'owner';
const CUT = 100;
const c = (id, at, wid, extra = {}) => ({ id, created_at: at, author_association: 'OWNER', body: `[AMANELIA-WAKE-MONE] from=amu id=${wid}`, reservedBy: [], ...extra });

// 予約の台 (メモリ上)。同じ人・同じ印は最初の1回だけ 201、あとは 200 (GitHub と同じ動き)。
function memReserve(store) {
  return async id => { if (store.has(id)) return 200; store.add(id); return 201; };
}

test('同時に A を選んで負けた側は、終わらずに B を取る (B を残さない)', async () => {
  const cs = [c(101, 't1', 'A'), c(102, 't2', 'B')];
  const store = new Set();
  const res = memReserve(store);
  const [x, y] = await Promise.all([door.claimNext(cs, { owner: O, cutoverId: CUT }, res), door.claimNext(cs, { owner: O, cutoverId: CUT }, res)]);
  assert.deepEqual([x.wake.id, y.wake.id].sort(), ['A', 'B']);
  assert.equal(x.state, 'mine'); assert.equal(y.state, 'mine');
});

test('全部取られていたら静かに終わる (none)', async () => {
  const cs = [c(101, 't1', 'A')];
  const r = await door.claimNext(cs, { owner: O, cutoverId: CUT }, async () => 200);
  assert.equal(r.state, 'none');
});

test('予約の結果が分からない (失敗・例外) ときは止め、やり直さない (1回だけ呼ぶ)', async () => {
  for (const f of [async () => 500, async () => 403, async () => { throw new Error('切れた'); }]) {
    let calls = 0;
    const r = await door.claimNext([c(101, 't1', 'A'), c(102, 't2', 'B')], { owner: O, cutoverId: CUT }, async id => { calls++; return f(id); });
    assert.equal(r.state, 'unknown'); assert.equal(r.wake.id, 'A'); assert.equal(calls, 1);
  }
});

test('取り合いが続いても回数に上限がある (gaveup)', async () => {
  const cs = Array.from({ length: 10 }, (_, i) => c(101 + i, `t${i}`, `W${i}`));
  const r = await door.claimNext(cs, { owner: O, cutoverId: CUT }, async () => 200, 3);
  assert.equal(r.state, 'gaveup');
});

test('切り替え点が未設定なら止める (過去の合図を再実行しない)', async () => {
  for (const v of [undefined, '', 0, '0', 'abc', -1, 1.5]) assert.throws(() => door.requireCutover(v));
  await assert.rejects(door.claimNext([c(1, 't1', 'OLD')], { owner: O }, async () => 201));
  assert.equal(door.requireCutover('7509581454'), 7509581454);
});

test('CLI next: 切り替え点が無いと失敗し、取消の札は CLI でも効く', () => {
  const bin = path.join(__dirname, '..', 'scripts', 'mone-door.js');
  const input = JSON.stringify([c(101, 't1', 'A'), c(102, 't2', 'B')]);
  const run = env => { try { return { out: execFileSync('node', [bin, 'next'], { input, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] }).toString(), code: 0 }; } catch (e) { return { out: String(e.stdout) + String(e.stderr), code: e.status }; } };
  assert.notEqual(run({ DOOR_OWNER: O, DOOR_CUTOVER_ID: '' }).code, 0);
  assert.notEqual(run({ DOOR_OWNER: '', DOOR_CUTOVER_ID: '1' }).code, 0);
  assert.match(run({ DOOR_OWNER: O, DOOR_CUTOVER_ID: '1' }).out, /id=A /);
  assert.match(run({ DOOR_OWNER: O, DOOR_CUTOVER_ID: '1', DOOR_CANCELLED: 'A, ;rm' }).out, /id=B /);
});

test('取消の札の読み取り: 形の違うものは捨てる', () => {
  assert.deepEqual(door.parseCancelled(' A ,B,,$(x), C-1 '), ['A', 'B', 'C-1']);
  assert.deepEqual(door.parseCancelled(undefined), []);
});

test('予約後に止まった合図 (受領なし) は取りこぼしとして報告する (自動ではやり直さない)', () => {
  const cs = [c(101, 't1', 'A', { reservedBy: [O] }), c(102, 't2', 'B', { reservedBy: [O] }), c(103, 't3', 'C'), c(50, 't0', 'OLD', { reservedBy: [O] })];
  assert.deepEqual(door.findOrphans(cs, { owner: O, cutoverId: CUT, received: ['A'] }).map(x => x.id), ['B']);
});

test('旧方式 latest はそのまま (切り戻し用)', () => {
  assert.equal(door.pickLatestWake([c(1, '2026-12-08T07:15:01Z', 'A'), c(2, '2026-12-08T07:29:04Z', 'B')]).id, 'B');
});

// ---- Cloud を使わない結合試験: 合図 → 札 → 起きたモネ2人 → 本物の HTTP で予約 → 記録 → 読み戻し ----
function fakeGitHub() {
  const reactions = new Map(); // commentId -> Set(login)
  const server = http.createServer((req, res) => {
    const m = req.url.match(/^\/repos\/[^/]+\/[^/]+\/issues\/comments\/(\d+)\/reactions$/);
    let body = '';
    req.on('data', d => { body += d; });
    req.on('end', () => {
      if (!m || req.method !== 'POST' || req.headers.authorization !== 'Bearer t') { res.writeHead(404); return res.end(); }
      if (JSON.parse(body).content !== 'rocket') { res.writeHead(422); return res.end(); }
      const set = reactions.get(m[1]) || new Set(); reactions.set(m[1], set);
      const first = !set.has(O); set.add(O);
      res.writeHead(first ? 201 : 200, { 'Content-Type': 'application/json' }); res.end('{}');
    });
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, reactions, base: `http://127.0.0.1:${server.address().port}` })));
}

test('結合: A/B が続けて来て札が1回しか付かなくても、起動2回で A と B を1回ずつ記録する', async () => {
  const gh = await fakeGitHub();
  try {
    // 1) 合図 (workflow の check は形を確かめるだけ)
    const bin = path.join(__dirname, '..', 'scripts', 'mone-door.js');
    for (const id of ['A', 'B']) execFileSync('node', [bin, 'check'], { env: { ...process.env, COMMENT_BODY: `[AMANELIA-WAKE-MONE] from=amu id=${id}` } });
    const comments = [c(101, '2026-12-08T07:15:01Z', 'A'), c(102, '2026-12-08T07:15:02Z', 'B')];
    // 2) 起きたモネ (同時に2人)。印は本物の HTTP で付ける
    const reserve = door.makeReserve({ repo: 'o/r', token: 't', base: gh.base });
    const store = []; // 受信ログのまね
    const post = async (_url, body) => { const j = JSON.parse(body); store.push(j); return 'OK-V3'; };
    const wake = async () => {
      const r = await door.claimNext(comments, { owner: O, cutoverId: CUT }, reserve);
      if (r.state !== 'mine') return r.state;
      const record = log.buildRecord({ wakeId: r.wake.id, text: `受領：${r.wake.id}` });
      const s = await log.send({ url: 'https://script.google.com/macros/s/TEST/exec', token: 'tok', record, post });
      return s.ok ? r.wake.id : 'send-failed';
    };
    const got = await Promise.all([wake(), wake()]);
    assert.deepEqual(got.sort(), ['A', 'B']);
    // 3) 読み戻し: 受信ログに A と B が1件ずつ、合言葉は本文に無い
    assert.deepEqual(store.map(x => x.text).sort(), ['受領：A', '受領：B']);
    assert.ok(store.every(x => x.protocol === 'AMANELIA-V3' && !x.text.includes('tok')));
    // 4) 3回目の起動 (遅れて届いた札) は何もしない
    const after = comments.map(x => ({ ...x, reservedBy: gh.reactions.has(String(x.id)) ? [O] : [] }));
    assert.equal((await door.claimNext(after, { owner: O, cutoverId: CUT }, reserve)).state, 'none');
    // 5) 取りこぼし報告: 受領が両方あるので無し
    assert.deepEqual(door.findOrphans(after, { owner: O, cutoverId: CUT, received: ['A', 'B'] }), []);
  } finally { gh.server.close(); }
});

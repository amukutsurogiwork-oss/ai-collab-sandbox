'use strict';
// 追加の確かめ: 起動1回時の残り・予約の名義・最新取消の読み直し・旧方式へ戻すときの重複防止。
const test = require('node:test');
const assert = require('node:assert/strict');
const door = require('../scripts/mone-door');

const O = 'owner';
const CUT = 100;
const c = (id, wid, extra = {}) => ({ id, created_at: `2026-12-08T07:00:${String(id).padStart(2, '0')}Z`, author_association: 'OWNER', body: `[AMANELIA-WAKE-MONE] from=amu id=${wid}`, reservedBy: [], ...extra });

test('起動が1回しか届かず A だけ処理: 残り (B, C) を古い順に報告する', () => {
  const cs = [c(101, 'A', { reservedBy: [O] }), c(102, 'B'), c(103, 'C')];
  assert.deepEqual(door.findPending(cs, { owner: O, cutoverId: CUT, received: ['A'] }).map(w => w.id), ['B', 'C']);
});

test('残りの報告: 取消・切り替え前・受領済み・同じ札の2回目は数えない', () => {
  const cs = [c(99, 'OLD'), c(101, 'A'), c(102, 'X'), c(103, 'B'), c(104, 'A')];
  assert.deepEqual(door.findPending(cs, { owner: O, cutoverId: CUT, cancelled: ['X'], received: ['B'] }).map(w => w.id), ['A']);
});

test('残りの報告は入力を書き換えない', () => {
  const cs = [c(101, 'A')];
  door.findPending(cs, { owner: O, cutoverId: CUT });
  assert.deepEqual(cs[0].reservedBy, []);
});

test('予約の名義: DOOR_OWNER と同じなら進む、違う・不明・未設定なら止める', () => {
  assert.equal(door.requireSameReserver(O, O), true);
  assert.throws(() => door.requireSameReserver('someone', O), /違う/);
  assert.throws(() => door.requireSameReserver('', O), /違う/);
  assert.throws(() => door.requireSameReserver(O, ''), /DOOR_OWNER/);
});

test('最新取消の読み直し: 予約の後に取消された札は実行しない', async () => {
  const cs = [c(101, 'A')];
  const r = await door.claimNext(cs, { owner: O, cutoverId: CUT, cancelled: [] }, async () => 201);
  assert.equal(r.state, 'mine');
  assert.equal(door.recheckCancelled(r.wake, 'A'), 'cancelled');
  assert.equal(door.recheckCancelled(r.wake, ['Z', 'A']), 'cancelled');
  assert.equal(door.recheckCancelled(r.wake, ''), 'go');
  assert.equal(door.recheckCancelled(null, 'A'), 'none');
});

test('旧方式へ戻すとき: 新方式で予約済み・受領済みの合図は latest でも選ばない', () => {
  const cs = [c(101, 'A'), c(102, 'B', { reservedBy: [O] })];
  assert.equal(door.pickLatestWake(cs).id, 'B'); // 何も渡さなければ今までどおり (互換)
  assert.equal(door.pickLatestWake(cs, { owner: O }).id, 'A');
  assert.equal(door.pickLatestWake(cs, { owner: O, received: ['A'] }), null);
});

test('新旧の同じ試験ID: 旧 (latest) が処理し受領を残したら、新 (next) は残りに数えない', () => {
  const cs = [c(101, 'T-SAME')];
  assert.equal(door.pickLatestWake(cs).id, 'T-SAME'); // 旧が実行
  assert.deepEqual(door.findPending(cs, { owner: O, cutoverId: CUT, received: ['T-SAME'] }), []); // 新は受領だけ確認
});

test('新旧の同じ試験ID: 旧が処理して受領済みなら、新 (next / claimNext) は予約もしない', async () => {
  const cs = [c(101, 'T-SAME'), c(102, 'T-NEW')];
  assert.equal(door.pickNextWake(cs, { owner: O, cutoverId: CUT, received: ['T-SAME'] }).id, 'T-NEW');
  const called = [];
  const r = await door.claimNext(cs, { owner: O, cutoverId: CUT, received: ['T-SAME'] }, async id => { called.push(id); return 201; });
  assert.deepEqual([r.state, r.wake.id, called], ['mine', 'T-NEW', [102]]);
});

test('切り替え前に1回目がある札を、切り替え後に書き直したら拾う (黙って捨てない)', () => {
  const cs = [c(99, 'A'), c(101, 'A')];
  assert.equal(door.pickNextWake(cs, { owner: O, cutoverId: CUT }).commentId, 101);
  assert.deepEqual(door.findPending(cs, { owner: O, cutoverId: CUT }).map(w => w.commentId), [101]);
});

test('CLI: DOOR_RECEIVED が latest と next の両方に効く (切り戻し・切り替えの二重実行を防ぐ)', () => {
  const { execFileSync } = require('node:child_process');
  const path = require('node:path');
  const run = (cmd, env) => { try { return execFileSync('node', [path.join(__dirname, '../scripts/mone-door.js'), cmd], { input: JSON.stringify([c(101, 'A'), c(102, 'B', { reservedBy: [O] })]), env: { ...process.env, ...env }, encoding: 'utf8' }); } catch (e) { return e.stdout; } };
  assert.match(run('latest', {}), /id=B/); // 互換: 何も渡さなければ今までどおり
  assert.match(run('latest', { DOOR_OWNER: O }), /id=A/);
  assert.match(run('latest', { DOOR_OWNER: O, DOOR_RECEIVED: 'A' }), /見つかりません/);
  assert.match(run('next', { DOOR_OWNER: O, DOOR_CUTOVER_ID: '100', DOOR_RECEIVED: 'A' }), /ありません/);
  assert.match(run('next', { DOOR_OWNER: O, DOOR_CUTOVER_ID: '100' }), /id=A/);
});

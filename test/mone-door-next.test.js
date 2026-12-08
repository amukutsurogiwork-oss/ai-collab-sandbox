'use strict';
// 受信側の修正案 (固有の札を1枚ずつ予約して取る) の試験。
const test = require('node:test');
const assert = require('node:assert/strict');
const { pickNextWake, readReserve } = require('../scripts/mone-door');

const O = 'owner';
const c = (id, at, wid, extra = {}) => ({ id, created_at: at, author_association: 'OWNER', body: `[AMANELIA-WAKE-MONE] from=amu id=${wid}`, reservedBy: [], ...extra });

// 起きたモネ1人分: 次の合図を選び、予約し、取れたら処理済みにする (予約の台はコメントの印)
function wakeOnce(comments) {
  const w = pickNextWake(comments, { owner: O });
  if (!w) return null;
  const target = comments.find(x => x.id === w.commentId);
  const status = target.reservedBy.includes(O) ? 200 : 201;
  if (readReserve(status) !== 'mine') return null;
  target.reservedBy.push(O);
  return w.id;
}

test('A/B 同時到着: 札が2回付けば A と B を1回ずつ処理する (取りこぼさない)', () => {
  const cs = [c(1, '2026-12-08T07:15:01Z', 'A'), c(2, '2026-12-08T07:15:02Z', 'B')];
  assert.deepEqual([wakeOnce(cs), wakeOnce(cs)], ['A', 'B']);
});

test('札が1回しか付かなかった (2つめの付け直しが重なった) ときは、A を処理し B は残す (次の起動で拾う・二重にしない)', () => {
  const cs = [c(1, 't1', 'A'), c(2, 't2', 'B')];
  assert.equal(wakeOnce(cs), 'A');
  assert.equal(pickNextWake(cs, { owner: O }).id, 'B');
});

test('二重起動: 同じ合図を2人が選んでも、予約できるのは1人だけ', () => {
  const cs = [c(1, 't1', 'A')];
  const w1 = pickNextWake(cs, { owner: O }); const w2 = pickNextWake(cs, { owner: O });
  assert.equal(w1.id, w2.id);
  const r1 = readReserve(cs[0].reservedBy.includes(O) ? 200 : 201); cs[0].reservedBy.push(O);
  const r2 = readReserve(cs[0].reservedBy.includes(O) ? 200 : 201);
  assert.deepEqual([r1, r2], ['mine', 'taken']);
});

test('同じ札 (id) の合図が2回書かれても1回だけ', () => {
  const cs = [c(1, 't1', 'A'), c(2, 't2', 'A')];
  assert.equal(wakeOnce(cs), 'A');
  assert.equal(wakeOnce(cs), null);
});

test('取消された札は選ばない', () => {
  assert.equal(pickNextWake([c(1, 't1', 'A'), c(2, 't2', 'B')], { owner: O, cancelled: ['A'] }).id, 'B');
});

test('切り替え前 (cutoverId 以下) の古い合図は再実行しない', () => {
  assert.equal(pickNextWake([c(7509279149, 't1', 'M-72F4B9C6E1A8')], { owner: O, cutoverId: 7509279149 }), null);
});

test('持ち主以外・形の違う合図は選ばない', () => {
  assert.equal(pickNextWake([c(1, 't1', 'A', { author_association: 'NONE' }), { ...c(2, 't2', 'B'), body: '前置き\n[AMANELIA-WAKE-MONE] from=a id=B' }], { owner: O }), null);
});

test('予約の結果が分からない (失敗・通信切れ) ときは進まない', () => {
  for (const s of [0, 403, 404, 422, 500, undefined]) assert.equal(readReserve(s), 'unknown');
});

test('別の人の印は予約に数えない', () => {
  assert.equal(pickNextWake([c(1, 't1', 'A', { reservedBy: ['someone'] })], { owner: O }).id, 'A');
});

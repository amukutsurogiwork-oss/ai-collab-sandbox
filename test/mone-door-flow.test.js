'use strict';
// モネの扉 (案): 一続きの受け取り (runClaim) と、受信ログとの照合・保存の証明。故障の試験を含む。
const test = require('node:test');
const assert = require('node:assert/strict');
const flow = require('../scripts/mone-door-flow');

const O = 'owner';
const CUT = 100;
const cm = (id, at, wid, from = 'amu') => ({ id, created_at: at, author_association: 'OWNER', body: `[AMANELIA-WAKE-MONE] from=${from} id=${wid}` });
const row = (t, from = 'アムドット', to = 'モネ') => `【回答原文】\n起動札：${t}｜会話ID：CONV-1｜往復：1｜発信元：${from}｜宛先：${to}\n本文\n✉️【モネ】🤖`;

// 外の世界のにせもの。reactions は commentId → [login]。reserve は GitHub と同じく、持ち主の2回目は 200。
function fake({ comments, reactions = {}, login = O, cancelled = [], cancelledAfter, received = [], fail = {} }) {
  const calls = { reserve: 0, readCancelled: 0 };
  return {
    calls,
    getLogin: async () => { if (fail.login) throw new Error('x'); return login; },
    listComments: async () => { if (fail.comments) throw new Error('x'); return comments; },
    listReactors: async id => { if (fail.reactions === id) throw new Error('x'); return reactions[id] || []; },
    reserve: async id => {
      calls.reserve++;
      if (fail.reserve) return fail.reserve;
      const l = reactions[id] || (reactions[id] = []);
      if (l.includes(login)) return 200;
      l.push(login); return 201;
    },
    readCancelled: async () => { calls.readCancelled++; if (fail.log) throw new Error('x'); return calls.readCancelled > 1 && cancelledAfter ? cancelledAfter : cancelled; },
    readReceived: async () => received,
  };
}

test('一続き: 名義が合い、まだ予約の無い一番古い合図を取って go、残りの数も返す', async () => {
  const d = fake({ comments: [cm(101, 't1', 'M-A'), cm(102, 't2', 'M-B')] });
  const r = await flow.runClaim(d, { owner: O, cutoverId: CUT });
  assert.equal(r.state, 'go'); assert.equal(r.wake.id, 'M-A'); assert.equal(r.pending.length, 1); assert.equal(r.pending[0].id, 'M-B');
});

test('印から予約を作るとき、持ち主の印だけを数える (ほかの人の🚀では予約にならない)', async () => {
  const d = fake({ comments: [cm(101, 't1', 'M-A'), cm(102, 't2', 'M-B')], reactions: { 101: ['someone'], 102: [O] } });
  const r = await flow.runClaim(d, { owner: O, cutoverId: CUT });
  assert.equal(r.wake.id, 'M-A');
  const d2 = fake({ comments: [cm(101, 't1', 'M-A'), cm(102, 't2', 'M-B')], reactions: { 101: [O] } });
  assert.equal((await flow.runClaim(d2, { owner: O, cutoverId: CUT })).wake.id, 'M-B');
});

test('予約の名義が持ち主と違えば止める (印を付けない)', async () => {
  const d = fake({ comments: [cm(101, 't1', 'M-A')], login: 'other' });
  await assert.rejects(flow.runClaim(d, { owner: O, cutoverId: CUT }), /DOOR_OWNER と違う/);
  assert.equal(d.calls.reserve, 0);
});

test('切り替え点が未設定なら止める', async () => {
  await assert.rejects(flow.runClaim(fake({ comments: [] }), { owner: O, cutoverId: 0 }), /DOOR_CUTOVER_ID/);
});

test('故障: 名義・コメント・印・受信ログの取得が欠けたら unknown で止め、印を付けない', async () => {
  for (const fail of [{ login: 1 }, { comments: 1 }, { reactions: 101 }, { log: 1 }]) {
    const d = fake({ comments: [cm(101, 't1', 'M-A')], fail });
    const r = await flow.runClaim(d, { owner: O, cutoverId: CUT });
    assert.equal(r.state, 'unknown', JSON.stringify(fail)); assert.equal(d.calls.reserve, 0);
  }
});

test('故障: 予約の返事が分からない (500) なら1回だけで止める', async () => {
  const d = fake({ comments: [cm(101, 't1', 'M-A'), cm(102, 't2', 'M-B')], fail: { reserve: 500 } });
  const r = await flow.runClaim(d, { owner: O, cutoverId: CUT });
  assert.equal(r.state, 'unknown'); assert.equal(d.calls.reserve, 1);
});

test('予約のあとで取消されたら実行しない (cancelled)。取消の読み直しは予約の後に行う', async () => {
  const d = fake({ comments: [cm(101, 't1', 'M-A')], cancelledAfter: ['M-A'] });
  const r = await flow.runClaim(d, { owner: O, cutoverId: CUT });
  assert.equal(r.state, 'cancelled'); assert.equal(d.calls.reserve, 1); assert.equal(d.calls.readCancelled, 2);
});

test('受領済みの札・取消済みの札・切り替え前の札は取らない', async () => {
  const cs = [cm(90, 't0', 'M-OLD'), cm(101, 't1', 'M-A'), cm(102, 't2', 'M-B'), cm(103, 't3', 'M-C')];
  const d = fake({ comments: cs, received: ['M-A'], cancelled: ['M-B'] });
  const r = await flow.runClaim(d, { owner: O, cutoverId: CUT });
  assert.equal(r.wake.id, 'M-C');
});

test('同じ札で2回起きても、2回目は取らない (none)', async () => {
  const d = fake({ comments: [cm(101, 't1', 'M-A')] });
  assert.equal((await flow.runClaim(d, { owner: O, cutoverId: CUT })).state, 'go');
  assert.equal((await flow.runClaim(d, { owner: O, cutoverId: CUT })).state, 'none');
});

test('起動が1回だけでも、同じ起動の中で上限まで続けて取れる (上限を超えては取らない)', async () => {
  const cs = [1, 2, 3, 4, 5].map(i => cm(100 + i, `t${i}`, `M-${i}`));
  const d = fake({ comments: cs });
  const got = [];
  for (let i = 0; i < flow.DRAIN_LIMIT; i++) { const r = await flow.runClaim(d, { owner: O, cutoverId: CUT }); if (r.state !== 'go') break; got.push(r.wake.id); }
  assert.deepEqual(got, ['M-1', 'M-2', 'M-3']);
  const dry = await flow.runClaim(d, { owner: O, cutoverId: CUT, dryRun: true });
  assert.equal(dry.state, 'dry'); assert.deepEqual(dry.pending.map(w => w.id), ['M-4', 'M-5']);
});

test('dry-run は印を付けない', async () => {
  const d = fake({ comments: [cm(101, 't1', 'M-A')] });
  const r = await flow.runClaim(d, { owner: O, cutoverId: CUT, dryRun: true });
  assert.equal(r.state, 'dry'); assert.equal(r.next.id, 'M-A'); assert.equal(d.calls.reserve, 0);
});

test('受信ログの行と合図の照合: 札・宛先・会話ID・発信元 (from=amu はアムドットだけ)', () => {
  const w = { from: 'amu', id: 'M-A' };
  assert.equal(flow.matchTicketRow(w, row('M-A')), 'ok');
  assert.equal(flow.matchTicketRow(w, row('M-B')), 'reject:札が違う');
  assert.equal(flow.matchTicketRow(w, row('M-A', 'アムドット', 'アムW')), 'reject:宛先がモネではない');
  assert.equal(flow.matchTicketRow(w, '本文だけ'), 'reject:起動札の行が無い');
  assert.equal(flow.matchTicketRow(w, '起動札：M-A｜宛先：モネ｜発信元：アムドット'), 'reject:会話IDか往復が無い');
  // 発信元の取り違えは新方式では受けない (アムChat を アムドット と見なさない)
  assert.equal(flow.matchTicketRow(w, row('M-A', 'アムChat')), 'reject:発信元が合わない');
  // アムChat は from=アムChat と名乗れば受ける。アムドットの行を from=アムChat では受けない
  assert.equal(flow.matchTicketRow({ from: 'アムChat', id: 'M-A' }, row('M-A', 'アムChat')), 'ok');
  assert.equal(flow.matchTicketRow({ from: 'アムChat', id: 'M-A' }, row('M-A')), 'reject:発信元が合わない');
  assert.equal(flow.matchTicketRow({ from: 'unknown', id: 'M-A' }, row('M-A')), 'reject:発信元が合わない');
  // 旧方式 (手動) の互換: 報告だけ
  assert.equal(flow.matchTicketRow(w, row('M-A', 'アムChat'), { strict: false }), 'legacy-mismatch');
});

test('受領の記録と保存の証明: recordId・新しい保存・本文全体の SHA-256・札が全部合うときだけ ok', () => {
  const sent = flow.buildReceipt({ wake: { from: 'amu', id: 'M-A' }, ticketRow: row('M-A'), result: '結果', now: new Date('2026-12-08T00:00:00Z') });
  assert.match(sent.record.text, /^受領：M-A｜会話ID：CONV-1｜往復：1｜発信元：Claude \(モネ\)｜宛先：アムドット\n結果$/);
  assert.equal(sent.record.recordId, 'mone-door-M-A-20261208090000-a');
  const good = { recordId: sent.record.recordId, revision: 1, text: sent.record.text };
  assert.deepEqual(flow.verifySaved(sent, good), { ok: true, reasons: [] });
  assert.equal(flow.verifySaved(sent, { ...good, text: good.text + ' ' }).ok, false);
  assert.equal(flow.verifySaved(sent, { ...good, revision: 2 }).ok, false);
  assert.equal(flow.verifySaved(sent, { ...good, recordId: 'mone-door-M-B-1-a' }).ok, false);
  assert.equal(flow.verifySaved(sent, { ...good, text: good.text.replace('受領：M-A', '受領：M-B') }).ok, false);
  assert.equal(flow.verifySaved(sent, null).ok, false); // 読み戻せない = 検索未完了 (不存在とはしない)
  assert.throws(() => flow.buildReceipt({ wake: { from: 'amu', id: 'M-B' }, ticketRow: row('M-A'), result: 'x' }), /合いません/);
});

// ---- 独立レビューの指摘の再現 (直す前は失敗) ----
test('保存の証明: revision が無い・0・null・2 は新しい保存と認めない', () => {
  const sent = flow.buildReceipt({ wake: { from: 'amu', id: 'M-A' }, ticketRow: row('M-A'), result: 'r' });
  const base = { recordId: sent.record.recordId, text: sent.record.text };
  for (const rv of [undefined, 0, null, 2]) assert.equal(flow.verifySaved(sent, { ...base, revision: rv }).ok, false, String(rv));
});

test('照合: 同じ欄が2回・本文の中の引用・起動札の行が2つは受けない', () => {
  const w = { from: 'amu', id: 'M-A' };
  assert.equal(flow.matchTicketRow(w, '起動札：M-A｜会話ID：C｜往復：1｜発信元：アムChat｜宛先：モネ｜発信元：アムドット'), 'reject:起動札の行が無い');
  assert.equal(flow.matchTicketRow(w, '【回答原文】\nアムChat の本文\n  起動札：M-A｜会話ID：C｜往復：1｜発信元：アムドット｜宛先：モネ'), 'reject:起動札の行が無い');
  assert.equal(flow.matchTicketRow(w, row('M-A') + '\n起動札：M-B｜会話ID：C｜往復：1｜発信元：アムドット｜宛先：モネ'), 'reject:起動札の行が無い');
  // 2026-12-08 の契約監査から、新方式 (strict) は最後の行のモネ宛てマークも要る (送り側と同じ)。
  assert.equal(flow.matchTicketRow(w, '起動札：M-A｜会話ID：C｜往復：1｜発信元：アムドット｜宛先：モネ\n本文\n✉️【モネ】🤖'), 'ok');
  assert.equal(flow.matchTicketRow(w, '起動札：M-A｜会話ID：C｜往復：1｜発信元：アムドット｜宛先：モネ\n本文'), 'reject:最後の行がモネ宛てのマークではない');
});

test('照合: from=constructor などでも落ちずに断る', () => {
  for (const f of ['constructor', '__proto__', 'toString']) assert.equal(flow.matchTicketRow({ from: f, id: 'M-A' }, row('M-A')), 'reject:発信元が合わない');
});

test('切り替え前に出た札が後でもう一度出ても取らない (受領の一覧が空でも)。報告には出す', async () => {
  const d = fake({ comments: [cm(90, 't0', 'M-A'), cm(101, 't1', 'M-A')] });
  const r = await flow.runClaim(d, { owner: O, cutoverId: CUT });
  assert.equal(r.state, 'none'); assert.deepEqual(r.precutover, ['M-A']); assert.equal(d.calls.reserve, 0);
});

test('予約が 200 だった合図は、残りの報告に戻らない', async () => {
  const d = fake({ comments: [cm(101, 't1', 'M-A'), cm(102, 't2', 'M-B'), cm(103, 't3', 'M-C')] });
  const real = d.reserve;
  d.reserve = async id => (id === 101 ? 200 : real(id));
  const r = await flow.runClaim(d, { owner: O, cutoverId: CUT });
  assert.equal(r.state, 'go'); assert.equal(r.wake.id, 'M-B'); assert.deepEqual(r.pending.map(w => w.id), ['M-C']);
});

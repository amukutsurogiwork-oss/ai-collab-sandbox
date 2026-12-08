'use strict';
// モネの扉 (案): 送り側 (起動用GASの候補 named-saved-row-entry) と受け側の契約をそろえる試験 (2026-12-08 の監査)。
// 送り側が READY にして合図を出す行は、受け側も ok にする。送り側が止める行は、受け側も受けない。
const test = require('node:test');
const assert = require('node:assert/strict');
const flow = require('../scripts/mone-door-flow');

const M = 'M-4A9C7E2B6D81';
const M2 = 'M-0123456789AB';
const CONV = 'CONV-AUDIT-0001';
const row = ({ t = M, conv = CONV, round = '2', from = 'アムChat', pre = '【回答原文】\n', body = '依頼の本文', mark = '✉️【モネ】🤖' } = {}) =>
  `${pre}起動札：${t}｜会話ID：${conv}｜往復：${round}｜発信元：${from}｜宛先：モネ\n${body}\n${mark}`;
const wake = (id = M, from = 'アムChat') => ({ id, from });

test('契約: 送り側が出す形 (見出し 【回答原文】/【発言原文】/なし) はどれも ok', () => {
  assert.equal(flow.matchTicketRow(wake(), row()), 'ok');
  assert.equal(flow.matchTicketRow(wake(), row({ pre: '【発言原文】\n' })), 'ok');
  assert.equal(flow.matchTicketRow(wake(), row({ pre: '' })), 'ok');
  assert.equal(flow.matchTicketRow(wake(M, 'amu'), row({ from: 'アムドット' })), 'ok');
});

test('契約: 最後の行がモネ宛てのマーク1つでなければ受けない (本人向けの表示・引用の誤起動を防ぐ)', () => {
  assert.equal(flow.matchTicketRow(wake(), row({ mark: '✉️【アムD】🤖' })), 'reject:最後の行がモネ宛てのマークではない');
  assert.equal(flow.matchTicketRow(wake(), row({ mark: '' })), 'reject:最後の行がモネ宛てのマークではない');
  assert.equal(flow.matchTicketRow(wake(), row({ body: '本文\n✉️【アムW】🤖' })), 'reject:名前付きマークが2つ以上');
  // 旧方式の互換 (strict でない) は、今までどおりマークを見ない
  assert.equal(flow.matchTicketRow(wake(), row({ mark: '' }), { strict: false }), 'ok');
});

test('契約: 別の札で同じ会話ID・往復が来たら、二重実行として受けない', () => {
  const other = row({ t: M2 });
  assert.equal(flow.matchTicketRow(wake(), row(), { rows: [other] }), 'reject:同じ会話ID・往復に別の札がある');
  // 往復が違えば別の依頼
  assert.equal(flow.matchTicketRow(wake(), row(), { rows: [row({ t: M2, round: '1' })] }), 'ok');
});

test('契約: 同じ会話ID・往復の受領がもうあれば (どの札でも) 受けない', () => {
  const rec = `受領：${M2}｜会話ID：${CONV}｜往復：2｜発信元：Claude (モネ)｜宛先：アムChat\n結果`;
  assert.equal(flow.matchTicketRow(wake(), row(), { rows: [rec] }), 'reject:同じ会話ID・往復はもう受領済み');
  const recOther = `受領：${M2}｜会話ID：${CONV}｜往復：1｜発信元：Claude (モネ)｜宛先：アムChat\n結果`;
  assert.equal(flow.matchTicketRow(wake(), row(), { rows: [recOther] }), 'ok');
});

test('契約: 取消の書き方は送り側と同じ (会話ID全体・その往復だけ・札)。別の往復の取消では止めない', () => {
  assert.equal(flow.matchTicketRow(wake(), row(), { rows: [`取消：${CONV}`] }), 'reject:取消された');
  assert.equal(flow.matchTicketRow(wake(), row(), { rows: [`取消：${CONV}｜往復：2`] }), 'reject:取消された');
  assert.equal(flow.matchTicketRow(wake(), row(), { rows: [`取消：${M}`] }), 'reject:取消された');
  assert.equal(flow.matchTicketRow(wake(), row(), { rows: [`取消：${CONV}｜往復：1`] }), 'ok');
  assert.equal(flow.matchTicketRow(wake(), row(), { rows: [`取消：${CONV}X`] }), 'ok');
});

test('契約: 起動札の行が先頭でない・引用で2つある行は、送り側と同じく受けない', () => {
  assert.equal(flow.matchTicketRow(wake(), row({ pre: '【回答原文】\n前置き\n' })), 'reject:起動札の行が無い');
  assert.equal(flow.matchTicketRow(wake(), row({ body: `引用：前の起動札：${M2} のつづき` })), 'reject:起動札の行が無い');
});

test('契約: 受領の行から会話ID・往復の受領済みを読む (送り側の ROUND_ALREADY_RECEIVED と同じ形)', () => {
  const r = flow.buildReceipt({ wake: wake(), ticketRow: row(), result: '結果', now: new Date('2026-12-08T09:40:00Z') });
  assert.equal(flow.matchTicketRow(wake(), row(), { rows: [r.record.text] }), 'reject:同じ会話ID・往復はもう受領済み');
});

// ---- 2026-12-08 本番読み合いの回帰 (AMANELIA-LIVE-PEER-REGRESSION-20261208-01): 受領は、その受け手の分だけを止める ----
// 送り側 namedV1ReceiptStop_ と同じ決まり。札の種類 (M- / D-) が受け手を表し、行の名義 (AI名) がその受け手であること。
const PEER = 'AMANELIA-LIVE-PEER-READ-20261208-01';
const pRow = (t = M) => row({ t, conv: PEER, round: '1' });
const pRec = (t, extra = '｜通知元：github-comment-1') => `【回答原文】\n受領：${t}｜会話ID：${PEER}｜往復：1${extra}\n結果`;

test('回帰: アムドットの受領 (D札) が先にあっても、同じ会話ID・往復のモネ宛ては受ける (順序逆)', () => {
  assert.equal(flow.matchTicketRow(wake(), pRow(), { rows: [{ aiName: 'アムドット (amu.)', text: pRec('D-MLHQ1ZY47HEW') }] }), 'ok');
  // 名義が分からない (本文だけ) でも、D札の受領はモネの受領ではない
  assert.equal(flow.matchTicketRow(wake(), pRow(), { rows: [pRec('D-MLHQ1ZY47HEW')] }), 'ok');
});

test('回帰: モネ自身の別の札の受領があれば止まる (本文だけで名義が分からないときも止める)', () => {
  const mine = pRec(M2, '｜発信元：Claude (モネ)｜宛先：アムChat');
  assert.equal(flow.matchTicketRow(wake(), pRow(), { rows: [{ aiName: 'Claude (モネ)', text: mine }] }), 'reject:同じ会話ID・往復はもう受領済み');
  assert.equal(flow.matchTicketRow(wake(), pRow(), { rows: [mine] }), 'reject:同じ会話ID・往復はもう受領済み');
});

test('回帰: モネの受領をほかの名義が書いていたら、本物とも偽物とも決めずに止める', () => {
  const fake = pRec(M2, '｜発信元：Claude (モネ)｜宛先：アムChat');
  assert.equal(flow.matchTicketRow(wake(), pRow(), { rows: [{ aiName: 'アムChat', text: fake }] }), 'reject:モネの受領がほかの名義で書かれている');
  assert.equal(flow.matchTicketRow(wake(), pRow(), { rows: [{ aiName: 'アムドット (amu.)', text: fake }] }), 'reject:モネの受領がほかの名義で書かれている');
});

test('回帰: 受け手の分からない受領・形の崩れた受領 (この会話ID・往復) は止める。別の往復は今までどおり見ない', () => {
  assert.equal(flow.matchTicketRow(wake(), pRow(), { rows: [pRec('W-0123456789AB')] }), 'reject:受領の照合ができない');
  assert.equal(flow.matchTicketRow(wake(), pRow(), { rows: [`受領： ${M2}｜会話ID：${PEER}｜往復：1\n結果`] }), 'reject:受領の照合ができない');
  assert.equal(flow.matchTicketRow(wake(), pRow(), { rows: [`受領：W-0123456789AB｜会話ID：${PEER}｜往復：2`] }), 'ok');
});

test('回帰: 1886→1888→1890 相当の流れを、受け側から見て通す', () => {
  // 1886: アムChat → モネ (M札)。ほかの行がまだ無い → ok
  const ask = pRow('M-5E8B2D7A4C91');
  assert.equal(flow.matchTicketRow(wake('M-5E8B2D7A4C91'), ask, { rows: [] }), 'ok');
  // 1888: モネ → アムドット の依頼 (D札、宛先アムドット) は、モネ宛ての同じ往復の「別の札」ではない
  const toDot = `【回答原文】\n起動札：D-MLHQ1ZY47HEW｜会話ID：${PEER}｜往復：1｜発信元：Claude (モネ)｜宛先：アムドット\n種別：技術相談\n✉️【アムD】🤖`;
  assert.equal(flow.matchTicketRow(wake('M-5E8B2D7A4C91'), ask, { rows: [{ aiName: 'Claude (モネ)', text: toDot }] }), 'ok');
  // 1889: モネの受領の形 (buildReceipt) は、同じ往復のモネ宛ての2回目を止める
  const r = flow.buildReceipt({ wake: wake('M-5E8B2D7A4C91'), ticketRow: ask, result: '結果', now: new Date('2026-12-08T09:47:42Z') });
  assert.equal(flow.matchTicketRow(wake(M2), pRow(M2), { rows: [{ aiName: r.record.aiName, text: r.record.text }] }), 'reject:同じ会話ID・往復はもう受領済み');
  // 1890: アムドットの受領 (D札) は、モネ宛てを止めない
  assert.equal(flow.matchTicketRow(wake('M-5E8B2D7A4C91'), ask, { rows: [{ aiName: 'Claude (モネ)', text: toDot }, { aiName: 'アムドット (amu.)', text: pRec('D-MLHQ1ZY47HEW') }] }), 'ok');
});

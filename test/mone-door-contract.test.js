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

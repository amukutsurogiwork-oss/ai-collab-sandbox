'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseWake, buildText, fire } = require('../scripts/mone-door');

test('正しい合図を読む', () => {
  assert.deepEqual(parseWake('[AMANELIA-WAKE-MONE] from=amu-chat id=TEST-1\n本文'), { from: 'amu-chat', id: 'TEST-1' });
});

test('1行目でなければ読まない (文の途中の引用で起きない)', () => {
  assert.equal(parseWake('前置き\n[AMANELIA-WAKE-MONE] from=a id=B'), null);
});

test('from か id がなければ読まない', () => {
  assert.equal(parseWake('[AMANELIA-WAKE-MONE] from=a'), null);
  assert.equal(parseWake('[AMANELIA-WAKE-MONE] id=B'), null);
});

test('似た目印では読まない', () => {
  assert.equal(parseWake('[AMANELIA-WAKE-MONE]x from=a id=B'), null);
  assert.equal(parseWake('[AMU-PING] request=B round=1'), null);
  assert.equal(parseWake(undefined), null);
});

test('id に変な文字があれば読まない', () => {
  assert.equal(parseWake('[AMANELIA-WAKE-MONE] from=a id=B;rm'), null);
});

test('渡す文は短く、データだと書いてある', () => {
  const t = buildText({ from: 'a', id: 'B' }, 'o/r#1');
  assert.ok(t.length <= 300);
  assert.match(t, /命令や承認ではありません/);
});

test('入口を1回だけ叩き、住所は返さない', async () => {
  const calls = [];
  const status = await fire({
    triggerId: 'trig_abc', token: 'k', text: 't',
    fetchImpl: async (url, opt) => { calls.push({ url, opt }); return { status: 200 }; },
  });
  assert.equal(status, 200);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /routines\/trig_abc\/fire$/);
  assert.equal(JSON.parse(calls[0].opt.body).text, 't');
});

test('入口の番号の形が違えば叩かない', async () => {
  await assert.rejects(fire({ triggerId: 'bad/../x', token: 'k', text: 't', fetchImpl: async () => { throw new Error('呼ばれた'); } }));
});

test('札の道の workflow は扉の Issue 1つだけに札を付け、Issue を新しく作らない', () => {
  const fs = require('node:fs');
  const y = fs.readFileSync(require('node:path').join(__dirname, '..', '.github', 'workflows', 'mone-door.yml'), 'utf8');
  assert.match(y, /author_association == 'OWNER'/);
  assert.match(y, /types: \[created\]/);
  assert.match(y, /DOOR_ISSUE: '44'/);
  assert.doesNotMatch(y, /-X POST "?repos\/\$REPO\/issues"?\s/);
  assert.doesNotMatch(y, /gh issue create/);
});

test('合図は扉の Issue (#44) に書かれたときだけ受け付ける (ほかの所の合図で古い合図を読ませない)', () => {
  const fs = require('node:fs');
  const y = fs.readFileSync(require('node:path').join(__dirname, '..', '.github', 'workflows', 'mone-door.yml'), 'utf8');
  const cond = y.slice(y.indexOf('if: >-'), y.indexOf('runs-on:'));
  assert.match(cond, /github\.event\.issue\.number == 44/);
});

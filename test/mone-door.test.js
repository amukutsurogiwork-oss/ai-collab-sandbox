'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseWake } = require('../scripts/mone-door');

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

test('使わなくなった API の道 (鍵で起こし口を叩く) は残っていない', () => {
  const m = require('../scripts/mone-door');
  assert.equal(m.fire, undefined);
  assert.equal(m.buildText, undefined);
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'scripts', 'mone-door.js'), 'utf8');
  assert.doesNotMatch(src, /api\.anthropic\.com|MONE_DOOR_TOKEN|MONE_DOOR_TRIGGER_ID/);
});

test('決まった使い方 (check・latest) のほかは何もしない', () => {
  const r = require('node:child_process').spawnSync(process.execPath,
    [require('node:path').join(__dirname, '..', 'scripts', 'mone-door.js')],
    { env: { ...process.env, COMMENT_BODY: '[AMANELIA-WAKE-MONE] from=a id=B' }, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /使い方/);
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

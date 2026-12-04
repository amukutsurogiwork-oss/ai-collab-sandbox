'use strict';
// AMANELIA の記録: モネが、GAS の受け口 (doPost, AMANELIA-V3) へ記録を1件送る。
//   send <id> <ファイル>: 扉で起きたモネの答え (mone-door-…)
//   chat <id> <ファイル>: ふつうの会話のモネの、1往復のまとめ (mone-chat-…)
// 送り先 (AMANELIA_GAS_URL) と合言葉 (AMANELIA_GAS_TOKEN) は、よしひろさんの非公開の設定
// (予定タスク・環境「モネクラウド」の環境変数) の中だけにある。
// ここ (公開のリポジトリ) にも、ログにも、書かない・出さない。
const { execFile } = require('child_process');
const fs = require('fs');

const AI_NAME = 'Claude (モネ)';
const MAX_TEXT = 49000; // GAS の上限と同じ

function jstStamp(now) {
  const t = new Date(now.getTime() + 9 * 3600 * 1000).toISOString(); // 日本時間
  return t.slice(0, 19).replace(/[-:T]/g, '');
}

const KINDS = { door: 'mone-door', chat: 'mone-chat' };

function buildRecord({ wakeId, text, now = new Date(), kind = 'door' }) {
  if (!KINDS[kind]) throw new Error('記録の種類が違います');
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(String(wakeId || ''))) throw new Error('合図の id の形が違います');
  if (typeof text !== 'string' || !text.trim()) throw new Error('記録の本文が空です');
  if (text.length > MAX_TEXT) throw new Error(`記録の本文が長すぎます (${MAX_TEXT}字まで)`);
  const recordId = `${KINDS[kind]}-${wakeId.replace(/\./g, '_')}-${jstStamp(now)}-a`;
  return { protocol: 'AMANELIA-V3', recordId, revision: 1, role: 'AI', aiName: AI_NAME, text };
}

function checkUrl(url) {
  return typeof url === 'string' && /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url);
}

// curl で送る (この環境の中継を通るため)。合言葉は標準入力で渡し、コマンドの引数に出さない。
// POST のあとの 302 は GET でたどる (GAS の Web アプリの決まった動き)。
function curlPost(url, body) {
  return new Promise((resolve, reject) => {
    const p = execFile('curl', ['-sS', '-L', '--max-time', '30', '-H', 'Content-Type: application/json',
      '--data-binary', '@-', url], { maxBuffer: 1 << 20 }, (err, stdout) => {
      if (err) return reject(new Error('送信に失敗しました (curl)'));
      resolve(String(stdout).trim());
    });
    p.stdin.end(body);
  });
}

async function send({ url, token, record, post = curlPost }) {
  url = typeof url === 'string' ? url.trim() : url;
  token = typeof token === 'string' ? token.trim() : token;
  if (!checkUrl(url)) throw new Error('送り先が GAS の Web アプリの形ではありません');
  if (!token) throw new Error('合言葉がありません');
  if (record.text.includes(token)) throw new Error('本文に合言葉が入っています。送りません');
  const reply = await post(url, JSON.stringify({ token, ...record }));
  return { ok: reply === 'OK-V3', reply: String(reply).slice(0, 80) };
}

async function main() {
  const [cmd, wakeId, file] = process.argv.slice(2);
  const kind = { send: 'door', chat: 'chat' }[cmd];
  if (!kind || !wakeId || !file) {
    console.error('使い方: node scripts/amanelia-log.js send|chat <id> <本文のファイル>');
    process.exitCode = 2; return;
  }
  const record = buildRecord({ wakeId, text: fs.readFileSync(file, 'utf8'), kind });
  const res = await send({ url: process.env.AMANELIA_GAS_URL, token: process.env.AMANELIA_GAS_TOKEN, record });
  console.log(res.ok ? `記録した: ${record.recordId}` : `記録できなかった (返事: ${res.reply})。やり直さずに報告する`);
  if (!res.ok) process.exitCode = 1;
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });
module.exports = { buildRecord, checkUrl, send, jstStamp };

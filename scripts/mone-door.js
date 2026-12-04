'use strict';
// モネの扉: 扉の Issue に書かれた合図「[AMANELIA-WAKE-MONE]」の形を確かめる (札の道)。
// 札は workflow が付け、予定タスク「モネの扉」が札でモネを起こす。鍵はいらない。
//   check : 合図の形を確かめる (workflow 用。COMMENT_BODY を読む)
//   latest: 起きたモネ用。Issue のコメント (gh api の JSON) から一番新しい合図を出す

const MARK = '[AMANELIA-WAKE-MONE]';

// 合図の1行目だけを読む。形が違えば null (何もしない)。
// 形: [AMANELIA-WAKE-MONE] from=<名前> id=<相談ID>
function parseWake(body) {
  if (typeof body !== 'string') return null;
  const first = body.split(/\r?\n/)[0].trim();
  if (!first.startsWith(MARK)) return null;
  const rest = first.slice(MARK.length);
  if (rest && !/^\s/.test(rest)) return null;
  const from = (rest.match(/(?:^|\s)from=([^\s]{1,40})(?=\s|$)/) || [])[1];
  const id = (rest.match(/(?:^|\s)id=([A-Za-z0-9._-]{1,80})(?=\s|$)/) || [])[1];
  if (!from || !id) return null;
  return { from, id };
}

// 扉の Issue のコメントから、持ち主が書いた一番新しい合図を拾う (札の知らせには from/id が入らないため)。
function pickLatestWake(comments) {
  let best = null;
  for (const c of (Array.isArray(comments) ? comments.flat() : [])) {
    if (!c || c.author_association !== 'OWNER') continue;
    const w = parseWake(c.body);
    if (!w) continue;
    if (!best || String(c.created_at) > best.at) best = { ...w, at: String(c.created_at) };
  }
  return best;
}

async function main() {
  // 起きたモネ用: gh api ... --paginate --slurp の結果を標準入力で受け取り、一番新しい合図を出す。
  if (process.argv[2] === 'latest') {
    const w = pickLatestWake(JSON.parse(require('fs').readFileSync(0, 'utf8') || '[]'));
    console.log(w ? `合図: from=${w.from} id=${w.id} at=${w.at}` : '合図は見つかりませんでした。');
    if (!w) process.exitCode = 1;
    return;
  }
  if (process.argv[2] === 'check') {
    const wake = parseWake(process.env.COMMENT_BODY || '');
    if (!wake) { console.log('合図の形ではないので、何もしません。'); process.exitCode = 1; return; }
    console.log(`合図: from=${wake.from} id=${wake.id}`);
    return;
  }
  console.log('使い方: node scripts/mone-door.js check | latest');
  process.exitCode = 1;
}

module.exports = { MARK, parseWake, pickLatestWake };
if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });

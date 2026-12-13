'use strict';
// モネの扉: 扉の Issue に書かれた合図「[AMANELIA-WAKE-MONE]」の形を確かめる (札の道)。
// 札は workflow が付け、予定タスク「モネの扉」が札でモネを起こす。鍵はいらない。
//   check : 合図の形を確かめる (workflow 用。COMMENT_BODY を読む)
//   latest: 起きたモネ用。Issue のコメント (gh api の JSON) から一番新しい合図を出す

const MARK = '[AMANELIA-WAKE-MONE]';

// 合図の1行目だけを読む。形が違えば null (何もしない)。
// 形: [AMANELIA-WAKE-MONE] from=<名前> id=<相談ID>
function firstWakeLine(body) {
  if (typeof body !== 'string') return null;
  const first = body.split(/\r?\n/)[0].trim();
  return first === MARK || (first.startsWith(MARK) && /^\s/.test(first.slice(MARK.length))) ? first : null;
}

function parseWake(body) {
  const first = firstWakeLine(body);
  if (!first) return null;
  const parts = first.slice(MARK.length).trim().split(/\s+/);
  const values = (key) => parts.filter((part) => part.startsWith(key + '=')).map((part) => part.slice(key.length + 1));
  const from = values('from');
  const id = values('id');
  if (from.length !== 1 || id.length !== 1 || !/^[^\s]{1,40}$/.test(from[0]) ||
      !/^[A-Za-z0-9._-]{1,80}$/.test(id[0]) || /^(?:undefined|null|nan)$/i.test(id[0])) return null;
  return { from: from[0], id: id[0] };
}

const validTime = (at) => typeof at === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(at) && Number.isFinite(Date.parse(at));

// 先に新着の所有者投稿を決める。不正な新着を飛ばして旧札を再実行しない。
function pickLatestWake(comments) {
  let newest = null;
  let tied = false;
  for (const c of (Array.isArray(comments) ? comments.flat() : [])) {
    if (!c || c.author_association !== 'OWNER' || !firstWakeLine(c.body)) continue;
    const at = c.created_at;
    if (!validTime(at)) return null;
    if (!newest || at > newest.created_at) { newest = c; tied = false; }
    else if (at === newest.created_at && ((newest.id ?? null) !== (c.id ?? null) || newest.body !== c.body)) tied = true;
  }
  if (!newest || tied || (newest.updated_at && newest.updated_at !== newest.created_at)) return null;
  const wake = parseWake(newest.body);
  return wake ? { ...wake, at: newest.created_at } : null;
}

// GitHubが通知した同じコメントを読み、現在も本文・スレッド・
// 所有者・未編集が一致するときだけ札を付ける。
function verifyCurrentWake(comment, expected) {
  const { body, id, repository, issue } = expected || {};
  if (typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id) ||
      typeof repository !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) ||
      typeof issue !== 'string' || !/^[1-9]\d{0,9}$/.test(issue)) return null;
  if (!comment || !Number.isSafeInteger(comment.id) || String(comment.id) !== id ||
      comment.author_association !== 'OWNER' || comment.in_reply_to_id != null ||
      comment.issue_url !== 'https://api.github.com/repos/' + repository + '/issues/' + issue ||
      comment.body !== body || !validTime(comment.created_at) || comment.created_at !== comment.updated_at) return null;
  return parseWake(body);
}

async function main() {
  // 起きたモネ用: gh api ... --paginate --slurp の結果を標準入力で受け取り、一番新しい合図を出す。
  if (process.argv[2] === 'latest') {
    const w = pickLatestWake(JSON.parse(require('fs').readFileSync(0, 'utf8') || '[]'));
    console.log(w ? `合図: from=${w.from} id=${w.id} at=${w.at}` : '合図は見つかりませんでした。');
    if (!w) process.exitCode = 1;
    return;
  }
  if (process.argv[2] === 'check-current') {
    const obj = JSON.parse(require('fs').readFileSync(0, 'utf8') || 'null');
    const wake = verifyCurrentWake(obj, { body: process.env.COMMENT_BODY, id: process.env.COMMENT_ID,
      repository: process.env.REPO, issue: process.env.DOOR_ISSUE });
    if (!wake) { console.log('実際の合図と一致しないので、起動しません。'); process.exitCode = 1; return; }
    console.log('実際の起動札を照合しました。');
    return;
  }
  if (process.argv[2] === 'check') {
    const wake = parseWake(process.env.COMMENT_BODY || '');
    if (!wake) { console.log('合図の形ではないので、何もしません。'); process.exitCode = 1; return; }
    console.log(`合図: from=${wake.from} id=${wake.id}`);
    return;
  }
  console.log('使い方: node scripts/mone-door.js check | check-current | latest');
  process.exitCode = 1;
}

module.exports = { MARK, parseWake, pickLatestWake, verifyCurrentWake };
if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });

'use strict';
// モネの扉: 扉の Issue に書かれた合図「[AMANELIA-WAKE-MONE]」の形を確かめる (札の道)。
// 札は workflow が付け、予定タスク「モネの扉」が札でモネを起こす。鍵はいらない。
//   check : 合図の形を確かめる (workflow 用。COMMENT_BODY を読む)
//   latest: 起きたモネ用。Issue のコメント (gh api の JSON) から一番新しい合図を出す (旧方式・互換用)
//   next  : 起きたモネ用 (案)。まだ予約されていない一番古い合図を出す (A/B 同時到着の取りこぼし対策)
//
// 予約の考え方 (案): 札の知らせ (labeled) には、どのコメントで起きたかが入らない。
// そこで「どの札で起きたか」を当てにせず、起きたモネは1回に1枚だけ、
// まだ予約されていない一番古い合図を取る。予約はコメントへの印 (リアクション) で、
// 同じ人が同じ印を2回付けると GitHub は 201 ではなく 200 を返すので、201 を取れた1人だけが進む。
// (2026-12-08 実地: 閉じた試験 Issue #16 の bot コメントで2本同時に付けて3回とも 201 と 200 が1本ずつ、印は1つ。
//  3回の試験であり、どんな混み具合でも必ず1人とまでは言えない。)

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
// 旧方式へ戻したとき用の重複防止 (任意): owner を渡すと新方式で予約済みの合図を、
// received (受信ログで受領済みの札) を渡すとその札を飛ばす。何も渡さなければ今までどおり。
function pickLatestWake(comments, { owner, received = [] } = {}) {
  let best = null;
  for (const c of (Array.isArray(comments) ? comments.flat() : [])) {
    if (!c || c.author_association !== 'OWNER') continue;
    const w = parseWake(c.body);
    if (!w) continue;
    if (owner && isReserved(c, owner)) continue;
    if (received.includes(w.id)) continue;
    if (!best || String(c.created_at) > best.at) best = { ...w, at: String(c.created_at) };
  }
  return best;
}

const RESERVE_MARK = 'rocket';

// 予約済みか: 持ち主 (owner) が RESERVE_MARK の印を付けているか。
function isReserved(c, owner) {
  const list = Array.isArray(c && c.reservedBy) ? c.reservedBy : [];
  return list.includes(owner);
}

// まだ予約されていない一番古い合図。cutoverId より前 (旧方式で処理した分) は見ない。
// 同じ id の合図が2回あれば、2回目は重複として飛ばす (二重実行の防止)。
function pickNextWake(comments, { owner, cutoverId = 0, cancelled = [], received = [] } = {}) {
  const seen = new Set();
  const cand = [];
  const list = (Array.isArray(comments) ? comments.flat() : [])
    .filter(c => c && c.author_association === 'OWNER')
    .sort((a, b) => (String(a.created_at) < String(b.created_at) ? -1 : String(a.created_at) > String(b.created_at) ? 1 : Number(a.id) - Number(b.id)));
  for (const c of list) {
    const w = parseWake(c.body);
    if (!w) continue;
    if (Number(c.id) <= Number(cutoverId)) continue; // 切り替え前は見ない (同じ札の判定にも数えない)
    if (seen.has(w.id)) continue; // 同じ札の2回目は飛ばす
    seen.add(w.id);
    if (cancelled.includes(w.id)) continue;
    if (received.includes(w.id)) continue; // 受信ログで受領済み (旧方式などで処理済み) は二重にしない
    if (isReserved(c, owner)) continue;
    cand.push({ ...w, at: String(c.created_at), commentId: c.id });
  }
  return cand[0] || null;
}

// 予約の結果を読む: 201 = 自分が取れた / 200 = もう誰かが取っていた / ほか = 分からない (止める)
function readReserve(status) {
  if (status === 201) return 'mine';
  if (status === 200) return 'taken';
  return 'unknown';
}

// 切り替え点は必ず決める。未設定 (0・空・数字でない) なら、過去の合図を全部やり直してしまうので止める。
function requireCutover(v) {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error('DOOR_CUTOVER_ID が未設定です (過去の合図を再実行しないため止めます)');
  return n;
}

// 取消の札: 環境変数 (カンマ区切り) から読む。空なら無し。
function parseCancelled(v) {
  return String(v || '').split(',').map(x => x.trim()).filter(x => /^[A-Za-z0-9._-]{1,80}$/.test(x));
}

// 1回の起動で1枚だけ取る。200 (誰かが先に取った) なら、その合図を予約済みとして次を見る
// (同時に A を選んだ負けた側が B を残して終わらないため)。分からない結果は止め、やり直さない。
// reserveFn(commentId) は HTTP の状態番号を返す (投げたら「分からない」)。
async function claimNext(comments, opts, reserveFn, maxTries = 5) {
  opts = { ...opts, cutoverId: requireCutover(opts && opts.cutoverId) };
  const work = (Array.isArray(comments) ? comments.flat() : []).map(c => ({ ...c, reservedBy: [...(c.reservedBy || [])] }));
  for (let i = 0; i < maxTries; i++) {
    const w = pickNextWake(work, opts);
    if (!w) return { state: 'none' };
    let status;
    try { status = await reserveFn(w.commentId); } catch (e) { status = undefined; }
    const r = readReserve(status);
    if (r === 'mine') return { state: 'mine', wake: w };
    if (r === 'unknown') return { state: 'unknown', wake: w, status };
    work.find(c => c.id === w.commentId).reservedBy.push(opts.owner); // taken: 次へ
  }
  return { state: 'gaveup' };
}

// 予約したのに受信ログに「受領」が無い合図 (予約後に止まった取りこぼし)。自動のやり直しはせず、報告だけ。
function findOrphans(comments, { owner, cutoverId, received = [] }) {
  const out = [];
  for (const c of (Array.isArray(comments) ? comments.flat() : [])) {
    if (!c || c.author_association !== 'OWNER' || Number(c.id) <= Number(cutoverId)) continue;
    const w = parseWake(c.body);
    if (w && isReserved(c, owner) && !received.includes(w.id)) out.push({ ...w, commentId: c.id });
  }
  return out;
}

// 起動が1回しか届かなかったときの残り: 切り替え点より後で、予約も取消も受領もされていない合図 (古い順)。
// 報告用。自動で起こし直したり、扉へ合図を書き足したりはしない。
function findPending(comments, { owner, cutoverId, cancelled = [], received = [] }) {
  const out = [];
  const work = (Array.isArray(comments) ? comments.flat() : []).map(c => ({ ...c, reservedBy: [...((c && c.reservedBy) || [])] }));
  for (;;) {
    const w = pickNextWake(work, { owner, cutoverId, cancelled });
    if (!w) return out;
    if (!received.includes(w.id)) out.push(w);
    work.find(c => c.id === w.commentId).reservedBy.push(owner); // 見たものとして次へ
  }
}

// 予約の主体の一致: 印を付ける人 (実行環境の GitHub の名義) が DOOR_OWNER と違えば止める。
// 違う名義の印は予約に数えないので、そのまま進むと二重実行になる。
function requireSameReserver(login, owner) {
  if (!owner) throw new Error('DOOR_OWNER が未設定です');
  if (String(login || '') !== String(owner)) throw new Error(`予約の名義 (${login || '不明'}) が DOOR_OWNER と違うので止めます`);
  return true;
}

// 予約のあと、実行の直前に最新の取消を読み直す。取れた後に取消された札は実行しない (印は残す・報告だけ)。
function recheckCancelled(wake, latestCancelled) {
  if (!wake) return 'none';
  return parseCancelled(Array.isArray(latestCancelled) ? latestCancelled.join(',') : latestCancelled).includes(wake.id) ? 'cancelled' : 'go';
}

// GitHub の印を付ける (本物の HTTP)。base は試験で差し替えられる。
function makeReserve({ repo, token, base = 'https://api.github.com' }) {
  return async commentId => {
    const res = await fetch(`${base}/repos/${repo}/issues/comments/${commentId}/reactions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: RESERVE_MARK }),
    });
    return res.status;
  };
}

async function main() {
  // 起きたモネ用: gh api ... --paginate --slurp の結果を標準入力で受け取り、一番新しい合図を出す。
  if (process.argv[2] === 'latest') {
    // 切り戻し時の重複防止: DOOR_RECEIVED (受領済みの札、カンマ区切り) と DOOR_OWNER があれば使う。無ければ今までどおり。
    const w = pickLatestWake(JSON.parse(require('fs').readFileSync(0, 'utf8') || '[]'),
      { owner: process.env.DOOR_OWNER || undefined, received: parseCancelled(process.env.DOOR_RECEIVED) });
    console.log(w ? `合図: from=${w.from} id=${w.id} at=${w.at}` : '合図は見つかりませんでした。');
    if (!w) process.exitCode = 1;
    return;
  }
  if (process.argv[2] === 'next') {
    // 入力: [{id, created_at, author_association, body, reservedBy:[login...]}] (コメントと印を合わせたもの)
    if (!process.env.DOOR_OWNER) throw new Error('DOOR_OWNER が未設定です');
    const w = pickNextWake(JSON.parse(require('fs').readFileSync(0, 'utf8') || '[]'),
      { owner: process.env.DOOR_OWNER, cutoverId: requireCutover(process.env.DOOR_CUTOVER_ID),
        cancelled: parseCancelled(process.env.DOOR_CANCELLED), received: parseCancelled(process.env.DOOR_RECEIVED) });
    console.log(w ? `次の合図: from=${w.from} id=${w.id} comment=${w.commentId}` : 'まだ予約されていない合図はありません。');
    if (!w) process.exitCode = 1;
    return;
  }
  if (process.argv[2] === 'check') {
    const wake = parseWake(process.env.COMMENT_BODY || '');
    if (!wake) { console.log('合図の形ではないので、何もしません。'); process.exitCode = 1; return; }
    console.log(`合図: from=${wake.from} id=${wake.id}`);
    return;
  }
  console.log('使い方: node scripts/mone-door.js check | latest | next');
  process.exitCode = 1;
}

module.exports = { MARK, RESERVE_MARK, parseWake, pickLatestWake, pickNextWake, readReserve,
  requireCutover, parseCancelled, claimNext, findOrphans, findPending, requireSameReserver, recheckCancelled, makeReserve };
if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });

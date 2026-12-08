'use strict';
// モネの扉 (案): 起きたモネの受け取りを、一続きの流れにする (独立レビュー (3) の直し)。
//   名義の確認 → 印から予約を作る → claimNext → 取消の読み直し → (モネが実行) → 受領の記録 → 保存の照合
// 順番を手順書に頼らず、runClaim の中で固定する。どこかで分からなくなったら止める (やり直さない)。
//
// 送り側の契約 (受け側から見た要求。送り側の非公開の作りそのものは、ここに書かない):
//   - モネ宛ての合図を自動で書くのは、発信元アムドット (from=amu) の行だけ。
//   - 受信ログの「起動札：〈札〉｜会話ID：…｜往復：…｜発信元：…｜宛先：モネ」の独立した1行と、合図の id・from が合うこと。
//   - 保存の証明は、新しい保存 (revision 1)・本文全体の SHA-256・recordId・札の一致。
// 発信元が合わない行 (例: 合図は from=amu、行はアムChat) は、新方式では受けない (名前を取り違えて受けない)。
// 旧方式 (今の手動の起こし方) との互換のため、strict を外すと「legacy-mismatch」として報告だけ返す。
const crypto = require('crypto');
const { execFile } = require('child_process');
const fs = require('fs');
const door = require('./mone-door');
const log = require('./amanelia-log');

// 合図の from と、受信ログの発信元の対応 (新方式)。ここに無い組み合わせは受けない。
// アムChat が書く合図は from=アムChat とする (from=amu を名乗らない。アムドットと取り違えないため)。
const SOURCE_MAP = { amu: ['アムドット', 'amudot', 'AMUDOT', 'amu.'], 'アムChat': ['アムChat'] };
// 1回の起動で続けて受け取る上限 (起動が1回しか届かないときの残りを減らす。無条件には続けない)。
const DRAIN_LIMIT = 3;

// 受信ログの本文から、起動札の行を読む。無い・形が違うときは null。
// 取り違え防止: 起動札の行は先頭 (「【回答原文】」の見出しがあればその次) の1行だけを認める。
// 本文の中で別の札の行を引用していても、それは使わない。起動札の行が2つ以上・同じ欄が2回あれば受けない。
function parseTicketLine(text) {
  const lines = String(text || '').split(/\r?\n/).filter(l => l.trim() !== '');
  if (lines.filter(l => l.includes('起動札：')).length !== 1) return null;
  const head = /^【(?:回答|発言)原文】$/.test(lines[0].trim()) ? lines[1] : lines[0];
  if (!head || !head.startsWith('起動札：')) return null;
  const f = Object.create(null);
  for (const part of head.split('｜')) {
    const m = part.match(/^([^：]+)：(.*)$/);
    if (!m) return null;
    const k = m[1].trim();
    if (k in f) return null; // 同じ欄が2回
    f[k] = m[2].trim();
  }
  if (!f['起動札']) return null;
  return { ticket: f['起動札'], convId: f['会話ID'] || '', round: f['往復'] || '', from: f['発信元'] || '', to: f['宛先'] || '' };
}

// 名前付きマークの行 (送り側 NAMED_V1_MARK_LINE_ と同じ形)。
const MARK_LINE = /^✉️【[^【】\r\n]{1,20}】🤖$/u;
const MONE_MARK = '✉️【モネ】🤖';

// 取消の行 (送り側 namedV1CancelHits_ と同じ決まり):
//   取消：<札> / 取消：<会話ID> (会話全体) / 取消：<会話ID>｜往復：<n> (その往復だけ。別の往復は止めない)
function cancelHits(line, t) {
  const l = String(line);
  if (l === `取消：${t.ticket}` || l.startsWith(`取消：${t.ticket}｜`)) return true;
  const c = `取消：${t.convId}`;
  if (l === c) return true;
  if (!l.startsWith(`${c}｜`)) return false;
  const m = /^｜往復：([1-9][0-9]{0,3})(?:｜|$)/.exec(l.slice(c.length));
  return !m || m[1] === String(t.round);
}

// 受領の受け手 (2026-12-08 本番読み合いの回帰。送り側 namedV1ReceiptStop_ と同じ決まり)。
// 札の種類が受け手を表し、行の名義 (受信ログの AI名) がその受け手であること。モネの受け側が数えるのは M- の札だけ。
const RECEIPT_OWNER = { M: 'Claude (モネ)', D: 'アムドット (amu.)' };
const MONE_COLUMN = RECEIPT_OWNER.M;

// rows の1件は、本文の文字列 (名義が分からない) か { aiName, text }。
function rowParts(r) {
  if (r && typeof r === 'object') return { aiName: typeof r.aiName === 'string' ? r.aiName : null, text: String(r.text || '') };
  return { aiName: null, text: String(r || '') };
}

// この会話ID・往復の受領の行を照らす。モネの受領なら止める。ほかの受け手 (アムドットなど) の受領は数えない。
// 受け手の分からない受領・形の崩れた受領・モネの受領をほかの名義が書いた行は、決めつけずに止める。
function receiptConflict(t, aiName, lines) {
  const rec = `｜会話ID：${t.convId}｜往復：${t.round}`;
  for (const l of lines) {
    const s = l.trim();
    if (!s.startsWith('受領：') || !(s.includes(`${rec}｜`) || s.endsWith(rec))) continue;
    const m = /^受領：([A-Z])-[A-Z0-9]{12}(｜.*)$/.exec(s);
    if (!m || !(m[2] === rec || m[2].startsWith(`${rec}｜`))) return 'reject:受領の照合ができない';
    if (!Object.prototype.hasOwnProperty.call(RECEIPT_OWNER, m[1])) return 'reject:受領の照合ができない';
    if (RECEIPT_OWNER[m[1]] !== MONE_COLUMN) continue; // ほかのメンバーの受領 (正規の引継ぎを止めない)
    if (aiName === null || aiName === MONE_COLUMN) return 'reject:同じ会話ID・往復はもう受領済み';
    return 'reject:モネの受領がほかの名義で書かれている';
  }
  return null;
}

// ほかの保存済みの行 (rows) と照らす: 取消・同じ会話ID/往復/宛先の別の札・同じ会話ID/往復のモネの受領。無ければ null。
function roundConflict(t, rows) {
  for (const r of (Array.isArray(rows) ? rows : [])) {
    const { aiName, text } = rowParts(r);
    const lines = text.split(/\r?\n/);
    if (lines.some(l => cancelHits(l, t))) return 'reject:取消された';
    for (const l of lines) {
      const o = /^起動札：([^｜]+)｜会話ID：([^｜]+)｜往復：([^｜]+)｜発信元：[^｜]+｜宛先：([^｜]+)$/.exec(l);
      if (o && o[1] !== t.ticket && o[2] === t.convId && o[3] === t.round && o[4] === t.to) return 'reject:同じ会話ID・往復に別の札がある';
    }
    const rc = receiptConflict(t, aiName, lines);
    if (rc) return rc;
  }
  return null;
}

// 合図と受信ログの行を照らし合わせる。'ok' | 'legacy-mismatch' (strict でないときだけ) | 'reject:<理由>'
// rows: 受信ログの末尾のほかの行 (任意。本文の文字列か { aiName, text })。渡すと、取消・別の札での二重・受領済みを送り側と同じ決まりで止める。
function matchTicketRow(wake, rowText, { strict = true, rows } = {}) {
  const t = parseTicketLine(rowText);
  if (!wake || !t) return 'reject:起動札の行が無い';
  if (t.ticket !== wake.id) return 'reject:札が違う';
  if (t.to !== 'モネ') return 'reject:宛先がモネではない';
  if (!t.convId || !t.round) return 'reject:会話IDか往復が無い';
  if (strict) {
    // 送り側と同じく、最後の行がモネ宛てのマーク1つだけの行しか受けない (本人向けの表示・引用・ほかの宛先を取り違えない)。
    const body = String(rowText || '').split(/\r?\n/).filter(l => l.trim() !== '');
    if ((body[body.length - 1] || '').trim() !== MONE_MARK) return 'reject:最後の行がモネ宛てのマークではない';
    if (body.filter(l => MARK_LINE.test(l.trim())).length !== 1) return 'reject:名前付きマークが2つ以上';
  }
  const conflict = roundConflict(t, rows);
  if (conflict) return conflict;
  const allowed = Object.prototype.hasOwnProperty.call(SOURCE_MAP, wake.from) ? SOURCE_MAP[wake.from] : [];
  if (allowed.includes(t.from)) return 'ok';
  return strict ? 'reject:発信元が合わない' : 'legacy-mismatch';
}

function sha256(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

// 受領の記録を作る。1行目に受領の行を置き、札・会話ID・往復で元の行とつなぐ。
function buildReceipt({ wake, ticketRow, result, now = new Date() }) {
  const t = parseTicketLine(ticketRow);
  if (!t || t.ticket !== wake.id) throw new Error('起動札の行が合図と合いません');
  const text = `受領：${wake.id}｜会話ID：${t.convId}｜往復：${t.round}｜発信元：Claude (モネ)｜宛先：${t.from}\n${String(result || '').trim()}`;
  const record = log.buildRecord({ wakeId: wake.id, text, now, kind: 'door' });
  return { record, sha256: sha256(record.text), ticket: wake.id };
}

// 保存の照合: 受信ログから読み戻した行が、送った記録と同じか。
function verifySaved(sent, saved) {
  const reasons = [];
  if (!saved) return { ok: false, reasons: ['読み戻せない (検索未完了。不存在とはしない)'] };
  if (saved.recordId !== sent.record.recordId) reasons.push('recordId が違う');
  if (saved.revision !== 1 && saved.revision !== '1') reasons.push('新しい保存ではない (revision が 1 でない)');
  if (sha256(saved.text) !== sent.sha256) reasons.push('本文の SHA-256 が違う');
  const t = String(saved.text || '').split(/\r?\n/)[0];
  if (!t.startsWith(`受領：${sent.ticket}｜`)) reasons.push('受領の行 (札) が合わない');
  return { ok: reasons.length === 0, reasons };
}

// 一続きの受け取り。deps は外の世界 (GitHub・受信ログ) を差し替えられるようにする。
//   getLogin() / listComments() / listReactors(commentId) / reserve(commentId) / readCancelled() / readReceived()
async function runClaim(deps, { owner, cutoverId, dryRun = false } = {}) {
  cutoverId = door.requireCutover(cutoverId);
  let login;
  try { login = await deps.getLogin(); } catch (e) { return { state: 'unknown', step: 'login' }; }
  door.requireSameReserver(login, owner); // 違えば投げる (止める)

  let comments;
  try { comments = await deps.listComments(); } catch (e) { return { state: 'unknown', step: 'comments' }; }
  const work = [];
  const before = new Set(); // 切り替え点より前に出た札 (旧方式で扱った分)
  for (const c of (Array.isArray(comments) ? comments.flat() : [])) {
    if (!c || c.author_association !== 'OWNER') continue;
    const pw = door.parseWake(c.body);
    if (!pw) continue;
    if (Number(c.id) <= cutoverId) { before.add(pw.id); continue; }
    let who;
    try { who = await deps.listReactors(c.id); } catch (e) { return { state: 'unknown', step: 'reactions', commentId: c.id }; }
    // 持ち主の名義の印だけを予約に数える (ほかの人の印では予約にならない)。
    work.push({ id: c.id, created_at: c.created_at, author_association: c.author_association, body: c.body,
      reservedBy: (Array.isArray(who) ? who : []).filter(x => x === owner) });
  }

  let received, cancelled;
  try { received = await deps.readReceived(); cancelled = await deps.readCancelled(); } catch (e) { return { state: 'unknown', step: 'log' }; }
  // 切り替え前に出た札が後でもう一度出ても、取らない (二重実行の防止)。黙って捨てず、報告に出す。
  const precutover = [...new Set(work.map(c => door.parseWake(c.body).id).filter(id => before.has(id) && !(received || []).includes(id)))];
  const opts = { owner, cutoverId, cancelled, received: [...(received || []), ...before] };

  if (dryRun) {
    const pending = door.findPending(work, opts);
    return { state: 'dry', next: pending[0] || null, pending, precutover };
  }

  // 200 (もう誰かが取っていた) の合図は、残りの報告に戻さないよう、ここでも予約済みにする。
  const reserve = async id => {
    const st = await deps.reserve(id);
    if (st === 200) { const c = work.find(x => x.id === id); if (c) c.reservedBy.push(owner); }
    return st;
  };
  const r = await door.claimNext(work, opts, reserve);
  if (r.state !== 'mine') return { ...r, precutover };

  // 取れたあと、実行の直前に取消を読み直す。
  let latest;
  try { latest = await deps.readCancelled(); } catch (e) { return { state: 'unknown', step: 'recheck', wake: r.wake }; }
  if (door.recheckCancelled(r.wake, latest) === 'cancelled') return { state: 'cancelled', wake: r.wake, precutover };

  const rest = work.map(c => (c.id === r.wake.commentId ? { ...c, reservedBy: [...c.reservedBy, owner] } : c));
  return { state: 'go', wake: r.wake, pending: door.findPending(rest, opts), precutover };
}

// ---- 本物の外の世界 (gh api を使う。鍵はコマンドに出さない) ----
function gh(args) {
  return new Promise((resolve, reject) => {
    execFile('gh', ['api', ...args], { maxBuffer: 1 << 24 }, (err, stdout) => {
      if (err) return reject(new Error('gh api に失敗しました'));
      resolve(String(stdout));
    });
  });
}

async function ghPaged(path) {
  const out = [];
  for (let page = 1; page <= 50; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const list = JSON.parse(await gh([`${path}${sep}per_page=100&page=${page}`]));
    out.push(...list);
    if (list.length < 100) return out;
  }
  throw new Error('ページが多すぎます (取得未完了)');
}

function ghDeps({ repo, issue, cancelledFile, received }) {
  const readList = () => (cancelledFile ? door.parseCancelled(fs.readFileSync(cancelledFile, 'utf8').replace(/\s+/g, ',')) : []);
  return {
    getLogin: async () => JSON.parse(await gh(['user'])).login,
    listComments: () => ghPaged(`repos/${repo}/issues/${issue}/comments`),
    listReactors: async id => (await ghPaged(`repos/${repo}/issues/comments/${id}/reactions?content=${door.RESERVE_MARK}`)).map(x => x.user && x.user.login),
    reserve: async id => {
      // gh api -i で状態番号を読む (201 = 自分が取れた / 200 = もう付いていた)
      const raw = await gh(['-i', '-X', 'POST', `repos/${repo}/issues/comments/${id}/reactions`, '-f', `content=${door.RESERVE_MARK}`]);
      const m = raw.match(/^HTTP\/[\d.]+\s+(\d{3})/m);
      return m ? Number(m[1]) : undefined;
    },
    readCancelled: async () => readList(),
    readReceived: async () => received,
  };
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'claim') {
    const dryRun = process.argv.includes('--dry-run');
    const deps = ghDeps({ repo: process.env.DOOR_REPO || 'amukutsurogiwork-oss/ai-collab-sandbox', issue: process.env.DOOR_ISSUE || '44',
      cancelledFile: process.env.DOOR_CANCELLED_FILE, received: door.parseCancelled(process.env.DOOR_RECEIVED) });
    const r = await runClaim(deps, { owner: process.env.DOOR_OWNER, cutoverId: process.env.DOOR_CUTOVER_ID, dryRun });
    const w = r.wake || r.next;
    console.log(`状態: ${r.state}${w ? ` from=${w.from} id=${w.id} comment=${w.commentId}` : ''}${r.step ? ` (止まった所: ${r.step})` : ''}${r.pending ? ` 残り: ${r.pending.length}` : ''}${r.precutover && r.precutover.length ? ` 切り替え前と同じ札 (取らない): ${r.precutover.length}` : ''}`);
    if (r.state !== 'go' && r.state !== 'dry') process.exitCode = 1;
    return;
  }
  if (cmd === 'match') {
    // 入力: 合図 (from, id) と受信ログの本文ファイル。新方式は strict。--legacy で互換の報告。
    const [, , , from, id, file] = process.argv;
    console.log(matchTicketRow({ from, id }, fs.readFileSync(file, 'utf8'), { strict: !process.argv.includes('--legacy') }));
    return;
  }
  console.log('使い方: node scripts/mone-door-flow.js claim [--dry-run] | match <from> <id> <本文のファイル> [--legacy]');
  process.exitCode = 1;
}

module.exports = { SOURCE_MAP, DRAIN_LIMIT, MONE_MARK, RECEIPT_OWNER, parseTicketLine, cancelHits, receiptConflict, roundConflict, matchTicketRow, sha256, buildReceipt, verifySaved, runClaim, ghDeps };
if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });

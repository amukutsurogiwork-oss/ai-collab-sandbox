"use strict";
// 2026-11-29: 新しい枠で「前の案件の続きをお願い」と言われたモネが、amone-core を追加する前に古い記録から
// 終わった案件 (4,000字の直し) を選んだ。よしひろさん「新しい枠に移動した時、簡単に続き始めれるようにして」。
// この CLAUDE.md は新しい枠で必ず読まれるので、再開の手順をここに置く。
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const t = fs.readFileSync(path.join(__dirname, "..", "CLAUDE.md"), "utf8");
test("CLAUDE.md holds the resume steps: add amone-core first, then status.js, never pick from old records", () => {
  for (const w of ["前の案件の続き", "先に amone-core を追加", "node scripts/status.js", "モネの判断待ち", "答え待ち",
    "git の履歴・ブランチ・古い文書・会話の要約から案件を選ばない", "候補が2つ以上", "選ぶだけで答えられる質問",
    "【モネ指示の終わり 第2版】", "目的・今決めること・どこまで確認できたか"]) {
    assert.ok(t.includes(w), `CLAUDE.md must mention ${w}`);
  }
});

// 2026-11-29 よしひろさん「前の案件の続きをお願いと言わなくても続けれるように」
test("the first reply in a new window checks the open cases whatever the first message says", () => {
  for (const w of ["新しい枠の最初の返事", "最初のひと言が何でも", "新しい頼みごとがあれば、そちらを先", "1行だけ添える"]) {
    assert.ok(t.includes(w), `CLAUDE.md must mention ${w}`);
  }
});

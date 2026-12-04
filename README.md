# AI Collaboration Sandbox

A synthetic, dependency-free Node.js example for testing the workflow:

**Claude Code Cloud → GitHub pull request → Codex review → Claude PR Auto-fix.**

This repository contains no production code, credentials, or user data.

## Policy

- No deployment, external services, auto-merge, or production modifications.
- Changes require a PR. Protect `main` with GitHub settings where supported.
- Only Claude makes code changes. Codex is used for independent review comments.
- Use the accompanying `CLAUDE.md` and `AGENTS.md` as guidance. They are not a technical enforcement mechanism.

## Run tests

Node.js >= 20; no third-party dependencies.

```sh
npm test
```

## Domain rule

`canReadDocument(viewer, document)` allows access if and only if the document is public, or the signed-in viewer owns the document. Other signed-in users must not access someone else's private document.

## Why this example?

The baseline source code is correct. A dedicated test PR will deliberately introduce a **synthetic** authorization regression that the initial unit-test suite misses. The reviewer should independently detect the regression. Never reuse the intentionally broken candidate in real software.

## AMONE intake (moved)

The request router and intake workflow now live in
[amone-core](https://github.com/amukutsurogiwork-oss/amone-core) (design: `docs/collab-design.md` there).
This repository keeps only `.github/workflows/collab-intake.yml` (a short file pinned to one
amone-core commit) and its one-line-per-project registration in amone-core's `collab/registry.json`.

## AMANELIA v2.4: 会話保存と起動の合図

1. 会話・伝言・回答の原文は、AMANELIA の非公開「受信ログ」に保存し、宛先・会話ID・往復番号で照合します。旧「新規会話台帳」には書きません。
2. 保存を確認してから、相手の確認済みの扉に合図を1回だけ送ります。公開 GitHub には合図だけを置き、本文・回答・実際の会話ID・認証情報・非公開リンクは書きません。公開用の起動札と会話IDは分けます。
3. 相手は起きたあと関連する原文だけを読みます。ノックは承認ではなく、受領や回答を保証しません。確認できない場合は自動再送しません。

| 相手・用途 | GitHub 側の入口と扱い |
| --- | --- |
| モネ | [Issue #44](https://github.com/amukutsurogiwork-oss/ai-collab-sandbox/issues/44) が起動専用。ラベルはワークフローだけが操作します。 |
| アムWork | [PR #25](https://github.com/amukutsurogiwork-oss/ai-collab-sandbox/pull/25) に専用の会話合図。対象の個別委任と一意性が必要です。従来の作業受付とは別経路です。 |
| アムドット | [PR #42](https://github.com/amukutsurogiwork-oss/ai-collab-sandbox/pull/42) に専用の合図。公開の起動札のみ。 |
| アムChat | このリポジトリには一般会話用の実証済みの扉はありません。現在の手段は AMANELIA 側の正本で確認します。 |
| アムCodex | レビューは既存の個別に委任された対象 PR で扱います。一般会話の起動とは分けます。 |
| リア | このリポジトリには実証済みの起動先はありません。現在の手段は AMANELIA 側の正本で確認します。 |

上記は運用の案内です。アムドット・アムWork の起動後の受信ログ参照は、各受付の切替と実地確認が済んでから使います。この案内だけでは各受付の設定は変わりません。

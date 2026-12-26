# agent-skills

仕事で使う AI エージェント用の skill。Claude Code のプラグインとして導入する。

## skill の一覧

| 分類 | skill | できること |
|---|---|---|
| knowledge（知る） | [evidence-research](knowledge/evidence-research/README.md) | 原文の引用で確かめた情報だけを根拠に結論を出す調査 |

## 導入

```bash
claude plugin marketplace add ktgwShota/agent-skills
claude plugin install evidence-research@ktgw
```

## 構成

```text
agent-skills/
├── .claude-plugin/marketplace.json   導入できる skill の一覧
└── {分類}/{skill 名}/
    ├── README.md                     人向けの説明とデータフロー図
    ├── SKILL.md                      エージェント向けの手順
    └── .claude-plugin/plugin.json
```

分類は「一番欲しいものは何か」で決める。

| 分類 | 欲しいもの |
|---|---|
| knowledge | 知りたいことの答え |
| planning | やることの計画 |
| development | 動くコード |
| writing | 人に渡す文章 |
| operations | 日々の運用作業 |

# evidence-research

知りたいことを調べ、原文の引用で確かめた情報だけを根拠に結論を出す。

## 導入

Node.js が要る。

```bash
claude plugin marketplace add ktgwShota/agent-skills
claude plugin install evidence-research@ktgw
```

## こんなときに使う

- 技術やライブラリを選びたい
- 不具合の原因を突き止めたい
- 仕様や制約を正確に知りたい

## データフロー

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 320, "nodeSpacing": 70, "rankSpacing": 55, "curve": "linear"}}}%%
flowchart TD
    user(["<b>依頼者</b>"])
    plan["<b>1. ヒアリングと計画</b><br>メインのモデル"]
    source[("<b>情報源</b><br>資料・インターネット")]
    collect["<b>2. 収集</b><br>Sonnet（調査項目ごとに1体）"]
    match["<b>3. 照合</b>：引用は原文にあるか<br>スクリプト"]
    verify["<b>4. 検証</b>：引用は主張を支えているか<br>Opus（別のエージェント）"]
    conclude["<b>5. 結論</b><br>メインのモデル"]
    unknown["<b>未確認</b><br>根拠に使わない"]
    report(["<b>報告</b>"])

    user <-->|依頼・質問・回答| plan
    plan -->|調査項目| collect
    source -->|原文| collect
    collect -->|主張・引用・原文| match
    match -->|ある| verify
    verify -->|支えている| conclude
    match -->|ない| unknown
    verify -->|不十分| unknown
    unknown -.->|2回まで再調査| collect
    unknown -->|2回で未解決なら| conclude
    conclude -->|結論・引用・不明点| report

    classDef human fill:#1f2933,stroke:#1f2933,color:#fff
    classDef work fill:#e3eefb,stroke:#3b76b8,color:#14293f
    classDef gate fill:#c91f14,stroke:#c91f14,color:#fff
    classDef hold fill:#fff3d1,stroke:#c28a00,color:#3d2c00
    classDef data fill:#eef0f2,stroke:#7b8794,color:#1f2933
    class user,report human
    class plan,collect,conclude work
    class match,verify gate
    class unknown hold
    class source data
```

- 赤は、間違いを止める関門
- 調査項目が5個以上のときと、予算が無制限のときは、1 の後に承認を求める
- 結論を出すのに新しい調査項目が必要なら、予算が残っている範囲で 1 に戻る

## 渡すもの

| 項目 | 必須 | 例 |
|---|---|---|
| 決めたいこと | ○ | ライブラリ A を採用するか |
| 何が分かれば終わりか | ○ | Node.js 24 で動くか |
| 調査対象 | | 資料のみ / インターネットのみ / 両方 |
| 資料の場所 | 資料を使うとき | `./docs/tech-selection.md` |
| 予算 | | 3ドルまで / 30分まで / 無制限 |
| 条件や前提 | | 対象のバージョン、譲れない条件 |

予算の7割を使うと新しい調査を止め、残りを検証とまとめに使う。動き出した担当は途中で止めないので、上限を少し超えることがある。1ドル未満の上限では、調べきれないことが多い。

条件がない項目は「なし」と書く。書かれていない項目は、必要なら調査前に質問される。

## 返ってくるもの

- 結論（証拠が足りなければ「結論なし」）
- 根拠になる引用と出典
- 調査のために置いた仮定
- 分からなかったことと、次に調べること

取得した原文と検証の記録は `~/.claude/evidence-research/runs/` に残る。

## 依頼の例

```text
/evidence-research:evidence-research
決めたいこと: ライブラリ A を採用するか
何が分かれば終わりか: Node.js 24 で動くか、直近1年で保守されているか
調査対象: 両方（資料は ./docs/tech-selection.md）
予算: 3ドルまで
ライセンスの制約: なし
```

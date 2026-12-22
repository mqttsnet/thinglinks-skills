<div align="center">

# ThingLinks Skills

**[ThingLinks](https://github.com/mqttsnet/thinglinks) IoT プラットフォーム開発のための Agent Skills。**

あらゆる AI エージェント(Claude Code · Codex · Cursor)を ThingLinks エキスパートに変える、構造化・オンデマンドのナレッジパック。

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](./LICENSE)
[![Skills](https://img.shields.io/badge/skills-7-brightgreen.svg)](#-skills)
[![Powered by skills.sh](https://img.shields.io/badge/powered%20by-skills.sh-7c3aed.svg)](https://skills.sh/)
[![ThingLinks](https://img.shields.io/badge/platform-ThingLinks-0960bd.svg)](https://github.com/mqttsnet/thinglinks)

[English](./README.md) · [简体中文](./README.zh-CN.md) · **日本語** · [한국어](./README.ko.md)

</div>

---

## ✨ Agent Skills とは

Agent Skills は、特定ドメインの **深いオンデマンドコンテキスト** を AI エージェントに与える構造化ナレッジパックです。各 skill は小さな `SKILL.md` インデックス + 集中した `references/*.md`(段階的開示)+ コピペ用 `assets/` で構成されます。エージェントは現在のタスクに必要な分だけを読み込むため、コンテキストは軽いまま、回答は推測ではなく **実コード** に基づきます。

本リポジトリは **[ThingLinks](https://github.com/mqttsnet/thinglinks)** IoT プラットフォーム(Java パッケージ `com.mqttsnet.thinglinks`)の公式 skill を集約します。**skill 名はプラットフォームのリポジトリと 1:1 対応** —— どのコードベースを扱う skill か一目で分かります。

## 📦 Skills

| Skill | リポジトリ | できること |
| --- | --- | --- |
| [`thinglinks-cloud`](./skills/thinglinks-cloud/) | クラウド基盤 — **システム基盤** / **IoT** / **動画** | **3 ドメイン。** *IoT:* ルールスクリプト、プロトコル封筒、TopicHandler、下り、物モデル、TDengine+シャドウ、ACL、WS 下り(ノード登録 + Redis Stream)、シーン連動。*システム:* WebFlux、Sa-Token、未登録 API の既定拒否、内部 API とサービス間署名(商用版)、DATASOURCE_COLUMN とデータ範囲、製品マニフェスト、Nacos/Seata デプロイ、XXL-Job。*動画:* GB28181 とカスケード、ONVIF、RTSP、JT/T 1078(ZLMediaKit)、ノード単位の Hook 認証情報、デバイス死活。 |
| [`thinglinks-edge`](./skills/thinglinks-edge/) | 独立 Edge 製品 — Manager + Node-RED | 19 の組み込みプロトコルテンプレートと試読、ポイント設定、Cloud モデル対応付け、ポイントアラームと異常検知、自動診断、読み取り専用の Edge MCP、データ・状態・コマンドの診断、インスタンス保守、アップグレードとバックアップ復元。 |
| [`thinglinks-util`](./skills/thinglinks-util/) | フレームワーク基盤 — プロトコル / スクリプト / キャッシュ / メッセージング / core | プロトコルコーデック、Groovy の実行と安全境界、typed cache-aside とロック、Kafka/RocketMQ、ブリッジ SPI、機密フィールド暗号化、core ユーティリティ、ビルド/リリース規則。 |
| [`thinglinks-web`](./skills/thinglinks-web/) | フロントコンソール — Vue3 + Vben | IoT・動画ページ、defHttp API、ルーティング/権限と API 登録、共有コンポーネント、シーン連動とルール通知、製品マニフェスト/ビルドゲート、ブラウザ設定の安全性、i18n と規約。 |
| [`bifromq-plugin`](./skills/bifromq-plugin/) | BifroMQ ブローカープラグイン — `bifromq-plugin-pro` / monorepo `bifromq-plugin/` | 認証/ACL、Kafka イベント契約、setting/スロットリングの実装境界、実行時設定とログ安全性、互換バージョン、パッケージング、デプロイ。 |
| [`thinglinks-workspace`](./skills/thinglinks-workspace/) | ワークスペース構成 — オープンソース版 monorepo ↔ 商用版の各リポジトリ | **リポジトリ/パス特定。** リポジトリ対応表、ガバナンスファイル配置、独立**バージョンライン** + `bump-version.sh`、`changelogs/` 方式、Nacos テンプレートの**プレースホルダ規則**、コミット禁止ファイル、コミット規約、**セキュリティベースライン**(必須チェックリスト)。 |
| [`thinglinks-ai`](./skills/thinglinks-ai/) | AI サービス — MCP のツール選択と実行時ガードレール | **MCP を使いこなす/作る。** どの質問にどのツール、連携順序、返却フィールドの本当の意味、決して言ってはいけないこと(読み取り専用・サーバ側で注入される identity・組織レベルのデータ範囲は設定しない限り掛からない点、認証情報のスコープ)、シナリオ別ワークフロー、ツール追加のサーバ側ルール。 |

## 🚀 インストール

[Skills CLI](https://skills.sh/) 経由で、必要な skill だけを:

```bash
# グローバル(-g);-g を外すと現在のプロジェクトのみ
npx skills add mqttsnet/thinglinks-skills@thinglinks-cloud -g
npx skills add mqttsnet/thinglinks-skills@thinglinks-edge -g
npx skills add mqttsnet/thinglinks-skills@thinglinks-util  -g
npx skills add mqttsnet/thinglinks-skills@thinglinks-web   -g
npx skills add mqttsnet/thinglinks-skills@bifromq-plugin   -g
npx skills add mqttsnet/thinglinks-skills@thinglinks-workspace -g
npx skills add mqttsnet/thinglinks-skills@thinglinks-ai        -g
```

インストール後、関連する話題(ThingLinks、規則脚本、設備上行/下行、物モデル、デバイスシャドウ、BifroMQ auth/ACL、`mqs` / `rule` / `link` / `broker` モジュール等)に触れると skill が **自動起動** します。

## 🧱 skill の構成

```
<skill>/
├── SKILL.md           # インデックス:アーキ概要 + References Index + 反ハルシネーション
├── references/*.md    # サブトピックごとの集中ドキュメント(オンデマンド読込)
├── assets/            # コピペ用スターター(必要な場合)
└── agents/openai.yaml # クロスツールインターフェース(Codex / OpenAI agents)
```

**まず公式ドキュメント。** 概念・操作・設定・デプロイは [thinglinks.mqttsnet.com](https://thinglinks.mqttsnet.com) にあり、エージェントが直接読めます(一覧は [`/llms.txt`](https://thinglinks.mqttsnet.com/llms.txt)、各ページは URL に `.md` を付けると Markdown)。skill には、ドキュメントにないコードの場所・エディション差・既知の不具合・実装時の注意点だけを書きます。

## 🤝 コントリビュート

[CONTRIBUTING.md](./CONTRIBUTING.md) を参照。原則:**実コードに基づく** · **1 skill = 1 リポジトリ** · `SKILL.md` を肥大化させず references に分割 · `description:` は具体的に。PR 前に `node scripts/validate.mjs` を実行してください。

## 📄 ライセンス

[Apache-2.0](./LICENSE) © [mqttsnet](https://github.com/mqttsnet)

# SwitchDesk プロジェクト現状・構成ドキュメント

最終更新: 2026-12-31

---

## 1. 現在の稼働・公開ステータス

| 項目 | 値 / 状態 |
| --- | --- |
| **GitHub リポジトリ** | https://github.com/kakusan0/switchdesk （Public） |
| **配信用 Web サイト** | https://switchdesk-web.infoapp.org （Cloudflare Workers カスタムドメイン） |
| **最新リリース** | `v1.2.0`（https://github.com/kakusan0/switchdesk/releases/tag/v1.2.0） |
| **配布バイナリ** | `SwitchDesk.exe`（`36,511,232 bytes` / `34.8 MiB`） |
| **SHA-256 (`v1.2.0`)** | `F3363269AD83649F066EB027E9AA3DB752A07FA0E4CCA349499CC40BF6797C38` |
| **自動更新署名** | RSA-3072 + SHA-256（GitHub Secret `SWITCHDESK_SIGNING_KEY_XML` ↔ `win/public.xml`） |
| **CI ワークフロー** | `.github/workflows/build-release.yml`（`windows-latest`、初回 Run `#52940806776` 成功） |

※ 以前の検証用配信先 `https://switchdesk-tsjm93cf.qr-orderinfoapporg.workers.dev`（v1.1.0）も Cloudflare アカウント上に残存しています。今後の正式配信・自動更新先は `switchdesk-web.qr-orderinfoapporg.workers.dev` に一本化しています。

---

## 2. ビルド・配信アーキテクチャ

```mermaid
flowchart LR
  Dev["Codex / Antigravity<br/>ローカル開発 & git push"] -->|"tag vX.Y.Z / workflow_dispatch"| GHA["GitHub Actions<br/>(windows-latest)"]
  GHA -->|"1. npm ci & test.cjs<br/>2. win/build.ps1<br/>3. RSA-3072 署名 & --verify"| GHR["GitHub Releases<br/>(SwitchDesk.exe / latest.signed / latest.json)"]
  GHR -->|"自動連動 (60s edge cache)"| CFW["Cloudflare Workers<br/>switchdesk-web"]
  CFW -->|"GET / & /api/release"| UserWeb["ユーザーブラウザ<br/>(ダウンロードWebページ)"]
  CFW -->|"GET /latest.signed<br/>GET /SwitchDesk.exe"| App["SwitchDesk.exe<br/>(自動更新・署名検証)"]
  App -->|"USBシリアル COM4 (9600bps)"| SW["Cisco Catalyst 3750G<br/>(WS-C3750G-24T-E)"]
```

### Cloudflare Workers エンドポイント（`web/src/worker.js`）
- `GET /` — 静的配信ページ（最新バージョン・サイズ・ビルド日時・SHA-256 を `/api/release` から動的表示）
- `GET /api/release` — GitHub Releases 最新版の `latest.json` を取得して JSON 返却（60秒キャッシュ）
- `GET /latest.signed` — 自動アップデーター用の RSA-3072 署名付きマニフェストを配信
- `GET|HEAD /SwitchDesk.exe` — GitHub Releases 最新版の `SwitchDesk.exe` をストリーミング配信

---

## 3. 対象実機の前提環境（テスト環境）

- **スイッチ機種**: Cisco Catalyst 3750G（`WS-C3750G-24T-E`）
- **IOS バージョン**: `12.2(55)SE11`（IP Services K9、ブートローダー `12.2(44)SE5`）
- **VTP モード**: `Transparent`
- **フラッシュ**: 総容量 `15.26 MiB` / 空き `2.83 MiB`（旧 IOS `12.2(25)SEE4` フォルダーはバックアップ検証後に削除済み）
- **接続**: USB コンソール `COM4`（`9600 bps`）
- **自宅ルーター**: TP-Link Archer AX10（`192.168.0.1`、LAN側任意VLAN非対応のため 3750G 側で L3/VLAN 管理を行う構成を想定）

---

## 4. 実装済み機能一覧

- [x] 日本語デスクトップ UI（WebView2 + Node.js、COM ポート自動検出・切替、COM 自動解放）
- [x] タスクトレイ常駐 & リンクダウン・温度異常・未登録端末の Windows トースト通知
- [x] 24ポートのリアルタイム状態表示・送受信通信量グラフ・ポート別ラベル（`description`）編集
- [x] VLAN 作成・変更・削除、アクセスポート割り当て、ポート有効化/無効化、VTP モード変更
- [x] L3 管理（IP ルーティング、VLAN 別 SVI、静的ルート、送信元指定 Ping 疎通確認）
- [x] 高度設定タブ（DHCP サーバー・除外・リース表示 / VLAN間 ACL 隔離プリセット＆SVI適用 / 802.1Q トランク / ポートセキュリティ＆ストーム制御 / LACP EtherChannel / ポートミラーリング SPAN）
- [x] 機器診断（CPU / 処理用・I/O・ドライバー用メモリー / フラッシュ / TCAM / ファン・温度 / ポートエラー）
- [x] 接続端末管理（MAC アドレスへのラベル登録・未登録端末検知）＆ 通信量・CPU/メモリー長期推移グラフ
- [x] 変更前自動バックアップ・手動バックアップ・復元・設定テキスト出力・世代 Diff 比較表示
- [x] 運用ツールタブ（USB シリアル / LAN SSHv2 接続切替・SSHv2 有効化ウィザード / NTP 時刻同期・Syslog 検索ビューアー / 内蔵 IOS CLI コンソール / ネットワーク構成図 SVG 自動生成 / 自宅おすすめ構成ウィザード / HTML・JSON 診断レポート出力）
- [x] 追加制御・UX（STP/RSTP・PortFast・BPDU Guard / MLS QoS 優先制御 / DHCP Snooping・DAI / ポート時間スケジュール / Wake-on-LAN 遠隔起動 / ダークモード / バックアップ自動保持数管理・一括出力）
- [x] GitHub Actions での前バージョン差分比較・自動ビルド・署名・改ざん検証・Release 公開
- [x] Cloudflare Workers による専用 exe 配信 Web サイト（`switchdesk-web`：リリースノート自動表示・画面プレビュー・導入ガイド）および `web/` 自動デプロイワークフロー
- [x] 自作ファームウェア **SwitchCore v0.7**（`firmware/switchcore/`：802.1Q・ACL・帯域制限・IPv4/ARP・QoS・RSTP・LACP・LLDP・ポートセキュリティ・自動隔離・管理API、PowerPC 405 + WebAssembly CI 自動ビルド＆検証）

---

## 5. 今後の拡張候補（バックログ）

1. **自宅ネットワーク実測**
   - Archer AX10 ↔ 3750G（1番ポート）直結後の静的ルート・NAT 実測と VLAN 本番適用
2. **運用強化（任意）**
   - GitHub Secrets へ `CLOUDFLARE_API_TOKEN` を登録し、`web/` 変更時の完全自動デプロイを有効化
   - 必要に応じたカスタムドメイン設定

# SwitchDesk

Cisco Catalyst 3750G (`WS-C3750G-24T-E`) 向けの日本語 Windows デスクトップ管理アプリです。

## 主な機能
- 24ポートのリンク状態・速度・VLAN割り当て・送受信通信量グラフ
- VLAN 作成・変更・削除、ポート有効化/無効化、VTPモード切替
- L3（SVI・静的ルーティング・Ping疎通確認）管理
- 機器診断（CPU・メモリー・フラッシュ・TCAM・ファン/温度・MACアドレステーブル）
- 設定変更前の自動バックアップと復元
- 署名付き自動アップデート機能（RSA-3072 + SHA-256 検証）

## 構成
- `src/switchdesk/`: SwitchDesk コア（Node.js + Web UI）
- `win/`: Windows デスクトップ版（.NET Framework 4.8 + WebView2）のパッケージング・署名スクリプト
- `web/`: Cloudflare Workers による exe 配信用 Web サイト（GitHub Releases と自動連動）
- `.github/workflows/build-release.yml`: GitHub Actions による自動ビルド・署名・リリース作成

## リリース手順
タグ `vX.Y.Z` を push するか、GitHub Actions の `Build and Release SwitchDesk` を手動実行（`workflow_dispatch`）すると、`windows-latest` 上で `SwitchDesk.exe` をビルド・署名して GitHub Releases に公開します。配信用 Web サイトは最新リリースを自動反映します。

> 独立開発の管理ツールです。Cisco の公式製品ではなく、Cisco IOS は含まれません。

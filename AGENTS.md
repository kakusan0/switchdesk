# AGENTS.md — SwitchDesk 共同開発ガイド（Codex / Antigravity 共通）

このファイルは、**Codex** および **Antigravity** を含む開発エージェント・開発者が、共通の前提とルールで `SwitchDesk` プロジェクトを継続開発するためのガイドです。

---

## 1. プロジェクト概要

**SwitchDesk** は、Cisco Catalyst 3750G（`WS-C3750G-24T-E`）を USB シリアルコンソール（`COM4` / `9600 bps`）経由で安全に管理するための **日本語 Windows デスクトップアプリ（WebView2 + Node.js）** と、**Cloudflare Workers + GitHub Actions** による自動ビルド・自動更新配信基盤です。

- **GitHub リポジトリ**: https://github.com/kakusan0/switchdesk （Public）
- **配信用 Web サイト**: https://switchdesk-web.infoapp.org （Cloudflare Workers カスタムドメイン）
- **ローカル作業ディレクトリ**: `C:\Users\Owner\.gemini\antigravity\scratch\switchdesk`

---

## 2. ディレクトリ構成

```text
switchdesk/
├── AGENTS.md                           # 本ファイル（Codex / Antigravity 共通ルール）
├── README.md                           # リポジトリ概要
├── docs/
│   └── PROJECT_STATUS.md               # 構成図・現在地・ロードマップ・実機前提
├── .github/
│   └── workflows/
│       └── build-release.yml           # Windows exe ビルド・RSA署名・GitHub Release 公開
├── src/
│   └── switchdesk/                     # SwitchDesk 本体（Node.js + HTML/JS UI）
│       ├── server.cjs                  # コア処理・コマンド生成・ジョブ管理・リソース取得
│       ├── device.cjs                  # COM4 シリアル通信（serialport）
│       ├── l3.cjs                      # L3（IPルーティング / SVI / 静的ルート）制御
│       ├── index.html                  # 管理画面レイアウト
│       ├── ui.js                       # 基本UI・ポート/VLAN/バックアップ操作
│       ├── network.js                  # L3 / 機器診断（CPU・メモリー・フラッシュ・TCAM）UI
│       ├── test.cjs                    # 単体テスト（実機不要・モック検証）
│       ├── package.json / package-lock.json
│       └── 使い方.txt
├── win/                                # Windows デスクトップ版パッケージング
│   ├── Desktop.cs                      # .NET Framework 4.8 + WebView2 ホスト（--selftest / --verify 対応）
│   ├── Update.cs                       # RSA-3072 + SHA-256 署名検証付き自動アップデーター
│   ├── adapt.cjs                       # src/switchdesk をデスクトップ向け（panel.html / desktop.cjs）へ変換
│   ├── bind.js / bridge.js / pipe.js   # 初回端末シリアル登録・WebView2 IPC ブリッジ
│   ├── build.ps1                       # CI / ローカル共通ビルド＆署名スクリプト
│   └── public.xml                      # RSA-3072 公開鍵（自動更新の署名検証用）
└── web/                                # Cloudflare Workers 配信用 Web サイト
    ├── wrangler.jsonc                  # Worker 名: switchdesk-web（ASSETS バインディング）
    ├── src/worker.js                   # /api/release, /latest.signed, /SwitchDesk.exe を GitHub Releases から配信
    └── public/                         # 静的フロントエンド（index.html / style.css / app.js）
└── firmware/
    └── switchcore/                     # 自作スイッチファームウェア SwitchCore v0.7（C / PowerPC 405 + Wasm）
        ├── include/switchcore.h        # freestanding C API 定義
        ├── src/core.c / hal_stub.c     # L2/L3/QoS/RSTP/LACP/PortSec エンジン本体と PPC405 HAL スタブ
        ├── build.sh / test.cjs         # PowerPC 405 + Wasm ビルドと 35+ 項目自動テスト
        └── README.md                   # ロードマップ（v0.1〜v1.0）と仕様
```

---

## 3. 必須ガードレール（厳守事項）

### セキュリティ・プライバシー（Public リポジトリ前提）
1. **個人情報・端末固有情報を絶対にコミットしない**
   - スイッチの製造番号（シリアル番号）、自宅ネットワークの設定バックアップ、`%LOCALAPPDATA%\SwitchDesk\` の中身は絶対にリポジトリへ含めないこと。
   - 端末紐づけは `win/bind.js` による実行時の初回登録（ローカル `%LOCALAPPDATA%\SwitchDesk\target.txt`）で行う。
2. **秘密鍵・トークンを絶対にコミットしない**
   - リリース署名用の RSA-3072 秘密鍵は GitHub Actions Secret `SWITCHDESK_SIGNING_KEY_XML` のみに保管する。
   - `win/public.xml`（公開鍵）を変更する場合は、必ず `SWITCHDESK_SIGNING_KEY_XML` とペアで更新すること（不一致時は `win/build.ps1` がエラー停止する）。
3. **Cisco IOS バイナリを配布・コミットしない**
   - `.bin` / `.tar` 等のファームウェアファイルはリポジトリおよび Cloudflare に一切置かないこと。

### 実機（Cisco 3750G / COM4）操作の安全ルール
- **COM4 は排他利用**: `SwitchDesk.exe` 起動中は他プロセスから `COM4` に接続できない。実機テスト時は既存プロセスを終了するか、終了後に COM4 が解放されていることを確認する。
- **破壊的設定変更は確認フロー必須**: VLAN・ポート・L3 などの実機設定変更は、変更コマンドのプレビュー確認と変更前自動バックアップを経由する設計を維持する。
- **Windows PowerShell 5.1 注意**: `npm` / `npx` は実行ポリシーで `.ps1` がブロックされる場合があるため、自動化コマンドでは `npm.cmd` / `npx.cmd` を使用する。

---

## 4. 開発・テスト・リリース手順

### 単体テスト（変更時は必須）
```powershell
cd src\switchdesk
npm.cmd ci
node test.cjs
```
期待出力: `OK` および `L3 OK`（終了コード `0`）

### ローカルでの Windows `.exe` ビルド確認（署名なしテストビルド）
```powershell
.\win\build.ps1 -Version "1.2.1.0" -OutDir "$PWD\dist"
```
※ `SWITCHDESK_SIGNING_KEY_XML` 未設定時は警告を出して未署名ビルド（`dist/SwitchDesk.exe` と `dist/latest.json`）を生成します。

### GitHub Actions による公式ビルド・署名・リリース公開
- **自動差分リリース（推奨・`main` プッシュ連動）**:
  - `src/switchdesk/**` または `win/**` に変更を含めて `main` へプッシュすると、ワークフローが前リリース（`releases/latest`）とソースハッシュ／差分を自動比較します。
  - **前バージョンと異なる場合のみ** パッチバージョンを自動インクリメント（例: `v1.2.0` → `v1.2.1`）して `SwitchDesk.exe` をビルド・RSA-3072 署名し、GitHub Releases へ自動公開します。差分がなければビルド・リリースをスキップします。
- **明示バージョン指定（タグプッシュ／手動実行）**:
  - メジャー／マイナーバージョンを上げたい場合は `git tag v1.3.0 && git push origin v1.3.0` を実行するか、GitHub Actions の **Build and Release SwitchDesk** から `workflow_dispatch` を実行します（`force_release=true` で差分なしでも強制ビルド可）。
- リリース公開後、`switchdesk-web`（Cloudflare Workers）にも最大60秒キャッシュ後に自動反映されます（Worker の再デプロイは不要）。

### 配信用 Web サイト（`web/`）の更新デプロイ
`web/` 配下（HTML / CSS / JS / `worker.js`）を変更した場合のみ Cloudflare Workers へデプロイします。
```powershell
cd web
npx.cmd wrangler deploy --dry-run
npx.cmd wrangler deploy
```

---

## 5. Codex / Antigravity 間の引き継ぎ運用ルール

1. **作業開始時**: まず `git status` と `git fetch origin` / `git merge origin/main`（または `git pull --rebase origin main`）で最新状態を確認し、`docs/PROJECT_STATUS.md` を読む。
2. **作業完了・プッシュ時（マージ同時実施）**:
   - `node src/switchdesk/test.cjs` を通過させる。
   - 構成・URL・バージョン・完了タスクが変わった場合は `docs/PROJECT_STATUS.md` を更新する。
   - 公開リポジトリに機密情報（シリアル番号・秘密鍵・ローカル設定）が混入していないか `git diff` で確認する。
   - **プッシュと同時にマージまで完了させる**:
     - `main` 上で作業している場合: `git fetch origin` → `git merge origin/main` でリモートの最新変更をマージしてから `git push origin main` を実行する。
     - 作業ブランチ（例: `feat/...`, `fix/...`）で作業している場合: ブランチをプッシュするだけでなく、`main` へ最新を取り込んで作業ブランチをマージし、`git push origin main` まで一連で完了させる（PR を作った場合もテスト通過後にそのままマージまで実施し、未マージのブランチを放置しない）。
     - 競合が発生した場合は安全に解消し、再度 `node src/switchdesk/test.cjs` を通過させてからマージ・プッシュする。

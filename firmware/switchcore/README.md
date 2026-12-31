# SwitchCore v0.7 — 自作スイッチファームウェア・エンジン（研究・試作）

> **重要**: SwitchCore は Cisco Catalyst 3750G（PowerPC 405）向けに freestanding C で開発している独自スイッチングエンジンです。専用 ASIC ドライバーおよびブートローダー連携（v0.8〜v1.0）が未実装のため、**実機の flash には書き込まないでください**。

## 実装済みロードマップ（v0.1 〜 v0.7）
| バージョン | 実装内容 | 状態 |
| --- | --- | --- |
| **v0.1** | 24ポート MAC 学習・エージング（300秒）・VLAN 分離・基本転送 | ✅ 完了 |
| **v0.2** | IEEE 802.1Q トランクタグ処理・IPv4 L3/L4 ACL・トークンバケット帯域制限 | ✅ 完了 |
| **v0.3** | IPv4 SVI・最長一致静的ルーティング・ARP テーブル解決 | ✅ 完了 |
| **v0.4** | QoS 4クラス優先分類（DSCP EF / 802.1p / ゲーム・VoIP UDP 優先キュー） | ✅ 完了 |
| **v0.5** | RSTP ポート状態（Discarding/Learning/Forwarding）・LACP LAG ハッシュ分散・LLDP 受信 | ✅ 完了 |
| **v0.6** | ポートセキュリティ（最大MAC数・自動隔離 VLAN）・ブロードキャストストーム制御 | ✅ 完了 |
| **v0.7** | SwitchDesk 連携用テレメトリ・管理 API（カウンタ・FDB・経路検索） | ✅ 完了 |
| **v0.8** | PowerPC 405 向け起動処理（ブートスタブ・UART・メモリ初期化）の研究 | 🔜 次の段階 |
| **v0.9** | ASIC・PHY ドライバーの研究 | 🔜 予定 |
| **v1.0** | 実機動作を目標とした統合版 | 🔜 目標 |

## ビルド & テスト（Linux / GitHub Actions）
```sh
cd firmware/switchcore
sh build.sh        # switchcore.wasm + switchcore-ppc405.o + hal-ppc405.o を生成
node test.cjs      # PowerPC 405 ELF 検証 + WebAssembly 35項目テストを実行
```

## 構成
- `include/switchcore.h`: freestanding C 公開 API 定義
- `src/core.c`: 24ポート L2/L3 パケット処理エンジン本体（libc 非依存）
- `src/hal_stub.c`: PowerPC 405 ハードウェア抽象化（HAL）スタブ
- `build.sh`: Clang による `wasm32` & `powerpc-none-elf (-mcpu=405)` 同時ビルド
- `test.cjs`: Node.js 自動テストスイート

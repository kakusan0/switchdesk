# Catalyst 3750G 専用 ASIC ドライバー技術調査（v0.8 / v0.9）

## 1. 実機ハードウェア構成（WS-C3750G-24T-E）
| 構成要素 | チップ / 仕様 | 公開資料・OSS状況 |
| --- | --- | --- |
| **CPU / ルートプロセッサ** | Cisco **Yeti SoC**（IBM PowerPC 405 コア） | PowerPC 405 ISA は公開。Yeti 周辺バスマップは非公開 |
| **スイッチング ASIC** | Cisco **Sasquatch** ファミリ | **完全非公開**（レジスタマップ・DMA・割り込み仕様なし） |
| **外部 TCAM** | Renesas 系検索エンジン（ACL / L3 / QoS） | **完全非公開**（命令フォーマット非公開） |
| **GbE PHY** | 24ポート Gigabit Ethernet PHY | IEEE 802.3 Clause 22 MDIO 基本レジスタは標準仕様 |
| **RAM / Flash** | 128 MiB RAM / 16 MiB Flash | 起動は Cisco ROMMON（ブートローダー）経由 |

## 2. SwitchCore v0.9 で実装したドライバー層
実機 ASIC の非公開仕様を推測で叩くのではなく、将来的に実機バックエンドへ差し替え可能な **3層ドライバー構成** を実装しています。

1. **HAL 抽象化インターフェース（`include/asic_hal.h`）**
   - `asic_init` / `asic_mdio_read` / `asic_mdio_write` / `asic_port_set_admin`
   - `asic_fdb_sync` / `asic_tcam_sync`（ソフトウェア FDB・ACL からハードウェアテーブルへのオフロード口）
   - `asic_dma_rx_push` / `asic_dma_rx_poll` / `asic_dma_tx_send`（DMA パケットリング抽象化）
2. **IEEE 802.3 Clause 22 標準 MDIO PHY ドライバー（`src/phy_mdio.c`）**
   - `BMCR` / `BMSR` / `ID1` / `ID2` / `ANLPAR` / `GBSR` レジスタによるリンク判定・10/100/1000Mbps 速度判定・デュプレックス判定・電源制御・リセット
3. **仮想 ASIC バックエンド（`src/asic_sim.c`）＋ PowerPC 405 実行 ELF（`src/ppc405_boot.c` + `linker_ppc405.ld`）**
   - 24ポート PHY レジスタ・DMA リング・ハードウェア FDB/TCAM をソフトウェア模擬し、PowerPC 405 単体 ELF（`switchcore-ppc405.elf`）および WebAssembly でエンドツーエンド検証可能。

## 3. 実機（Sasquatch ASIC）で動かすために必要な未解決項目
実機でフレーム転送まで動かすには、以下のいずれかによるハードウェア仕様の特定が必要です：
- JTAG デバッガまたは実機メモリダンプによる **Yeti SoC メモリマップ（UART / MDIO / DMA ベースアドレス）** の特定
- Cisco IOS バイナリ解析による **Sasquatch ASIC 初期化シーケンス・DMA 記述子構造・TCAM 書き込み手順** の解析
- ROMMON からの RAM ブート検証（flash を書き換えずに RAM 上でのみテスト実行）

これらが特定でき次第、`src/asic_sim.c` と同じ `asic_hal.h` インターフェースで `src/asic_sasquatch.c` を実装するだけで、SwitchCore エンジン本体（L2/L3/ACL/QoS/RSTP/LACP/PortSec）をそのまま実機へ接続できます。

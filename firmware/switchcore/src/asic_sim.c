/* Virtual 3750G ASIC Backend (Sasquatch-model HAL simulation)
 * Implements MDIO PHY registers, DMA RX/TX rings, and hardware FDB/TCAM mirror tables.
 * Safe for WebAssembly / QEMU / PowerPC 405 testing without touching real hardware registers.
 */
#include "../include/asic_hal.h"

typedef struct {
  u32 active;
  u32 vid;
  u8  mac[6];
  u32 port;
} HwFdbEntry;

typedef struct {
  u32 active;
  u32 action;
  u32 src_ip;
  u32 dst_ip;
} HwTcamEntry;

static u16 g_phy_regs[SC_PORTS][32];
static DmaFrame g_rx_ring[ASIC_DMA_RING_SIZE];
static u32 g_rx_head = 0, g_rx_tail = 0, g_rx_count = 0;
static u32 g_tx_total = 0;
static HwFdbEntry  g_hw_fdb[SC_FDB_SIZE];
static HwTcamEntry g_hw_tcam[SC_MAX_ACLS];

static void copy_bytes(u8 *dst, const u8 *src, u32 n) {
  for (u32 i = 0; i < n; i++) dst[i] = src[i];
}

int asic_init(void) {
  g_rx_head = g_rx_tail = g_rx_count = g_tx_total = 0;
  for (int i = 0; i < SC_FDB_SIZE; i++) g_hw_fdb[i].active = 0;
  for (int i = 0; i < SC_MAX_ACLS; i++) g_hw_tcam[i].active = 0;
  for (int p = 0; p < SC_PORTS; p++) {
    for (int r = 0; r < 32; r++) g_phy_regs[p][r] = 0;
    g_phy_regs[p][PHY_REG_BMCR]   = PHY_BMCR_ANENABLE;
    g_phy_regs[p][PHY_REG_BMSR]   = (u16)(PHY_BMSR_LINK | PHY_BMSR_ANEGCOMP);
    g_phy_regs[p][PHY_REG_ID1]    = 0x0141u; /* Generic GbE PHY ID */
    g_phy_regs[p][PHY_REG_ID2]    = 0x0CC2u;
    g_phy_regs[p][PHY_REG_ANLPAR] = 0x01E1u;
    g_phy_regs[p][PHY_REG_GBSR]   = 0x0800u; /* 1000BASE-T Full Duplex */
  }
  sc_reset();
  return 1;
}

/* Virtual Sasquatch-Sim Chip ID: 0x37500001 */
u32 asic_chip_id(void) { return 0x37500001u; }

int asic_mdio_read(u32 phy_addr, u32 reg, u16 *out_val) {
  if (phy_addr >= SC_PORTS || reg >= 32 || !out_val) return 0;
  *out_val = g_phy_regs[phy_addr][reg];
  return 1;
}

int asic_mdio_write(u32 phy_addr, u32 reg, u16 val) {
  if (phy_addr >= SC_PORTS || reg >= 32) return 0;
  if (reg == PHY_REG_BMCR) {
    /* Self-clearing reset bit; power-down drops link */
    val = (u16)(val & ~PHY_BMCR_RESET);
    if (val & PHY_BMCR_PDOWN) g_phy_regs[phy_addr][PHY_REG_BMSR] &= (u16)~PHY_BMSR_LINK;
    else                      g_phy_regs[phy_addr][PHY_REG_BMSR] |= PHY_BMSR_LINK;
  }
  g_phy_regs[phy_addr][reg] = val;
  return 1;
}

int asic_port_set_admin(u32 port, u32 up) {
  return phy_set_power(port, up);
}

int asic_fdb_sync(u32 vid, const u8 mac[6], u32 port) {
  if (!vid || vid > 4094 || !port || port > SC_PORTS) return 0;
  int free_i = -1;
  for (int i = 0; i < SC_FDB_SIZE; i++) {
    if (g_hw_fdb[i].active && g_hw_fdb[i].vid == vid) {
      int same = 1;
      for (int k = 0; k < 6; k++) if (g_hw_fdb[i].mac[k] != mac[k]) same = 0;
      if (same) { g_hw_fdb[i].port = port; return 1; }
    }
    if (!g_hw_fdb[i].active && free_i < 0) free_i = i;
  }
  if (free_i < 0) free_i = 0;
  g_hw_fdb[free_i].active = 1;
  g_hw_fdb[free_i].vid = vid;
  g_hw_fdb[free_i].port = port;
  copy_bytes(g_hw_fdb[free_i].mac, mac, 6);
  return 1;
}

int asic_tcam_sync(u32 idx, u32 active, u32 action, u32 src_ip, u32 dst_ip) {
  if (idx >= SC_MAX_ACLS) return 0;
  g_hw_tcam[idx].active = active ? 1u : 0u;
  g_hw_tcam[idx].action = action;
  g_hw_tcam[idx].src_ip = src_ip;
  g_hw_tcam[idx].dst_ip = dst_ip;
  return 1;
}

int asic_dma_rx_push(u32 port, const u8 *frame, u32 len) {
  if (!port || port > SC_PORTS || !frame || len < 60 || len > SC_MAX_FRAME) return 0;
  if (g_rx_count >= ASIC_DMA_RING_SIZE) return 0;
  DmaFrame *slot = &g_rx_ring[g_rx_tail];
  slot->port = port;
  slot->len = len;
  copy_bytes(slot->data, frame, len);
  g_rx_tail = (g_rx_tail + 1u) % ASIC_DMA_RING_SIZE;
  g_rx_count++;
  return 1;
}

int asic_dma_rx_poll(DmaFrame *out_frame) {
  if (!out_frame || g_rx_count == 0) return 0;
  DmaFrame *slot = &g_rx_ring[g_rx_head];
  out_frame->port = slot->port;
  out_frame->len = slot->len;
  copy_bytes(out_frame->data, slot->data, slot->len);
  g_rx_head = (g_rx_head + 1u) % ASIC_DMA_RING_SIZE;
  g_rx_count--;
  return 1;
}

int asic_dma_tx_send(u32 egress_mask, const u8 *frame, u32 len) {
  (void)frame; (void)len;
  if (!egress_mask) return 0;
  for (int p = 0; p < SC_PORTS; p++) {
    if (egress_mask & (1u << p)) g_tx_total++;
  }
  return 1;
}

u32 asic_dma_tx_count(void) { return g_tx_total; }

u32 asic_fdb_hw_count(void) {
  u32 n = 0;
  for (int i = 0; i < SC_FDB_SIZE; i++) if (g_hw_fdb[i].active) n++;
  return n;
}

u32 asic_tcam_hw_count(void) {
  u32 n = 0;
  for (int i = 0; i < SC_MAX_ACLS; i++) if (g_hw_tcam[i].active) n++;
  return n;
}

/* Helper exports for Wasm/C driver integration testing */
u32 asic_process_one(u32 now) {
  DmaFrame rx;
  if (!asic_dma_rx_poll(&rx)) return 0;
  u8 *core_buf = sc_frame();
  copy_bytes(core_buf, rx.data, rx.len);
  u32 mask = sc_forward(rx.port, rx.len, now);
  if (mask) {
    asic_dma_tx_send(mask, rx.data, rx.len);
    asic_fdb_sync(1, rx.data + 6, rx.port);
  }
  return mask;
}

u32 asic_phy_speed(u32 port) {
  PhyStatus st;
  if (!phy_poll_status(port, &st)) return 0;
  return st.link_up ? st.speed_mbps : 0;
}

int asic_inject_from_core_buf(u32 port, u32 len) {
  return asic_dma_rx_push(port, sc_frame(), len);
}

#ifndef SWITCHCORE_ASIC_HAL_H
#define SWITCHCORE_ASIC_HAL_H

#include "switchcore.h"

/* IEEE 802.3 Clause 22 Standard PHY Registers */
#define PHY_REG_BMCR      0x00  /* Basic Mode Control Register */
#define PHY_REG_BMSR      0x01  /* Basic Mode Status Register */
#define PHY_REG_ID1       0x02  /* PHY Identifier 1 */
#define PHY_REG_ID2       0x03  /* PHY Identifier 2 */
#define PHY_REG_ANAR      0x04  /* Auto-Negotiation Advertisement */
#define PHY_REG_ANLPAR    0x05  /* Auto-Negotiation Link Partner Ability */
#define PHY_REG_GBCR      0x09  /* 1000BASE-T Control */
#define PHY_REG_GBSR      0x0A  /* 1000BASE-T Status */

#define PHY_BMCR_RESET    0x8000u
#define PHY_BMCR_ANENABLE 0x1000u
#define PHY_BMCR_PDOWN    0x0800u
#define PHY_BMSR_LINK     0x0004u
#define PHY_BMSR_ANEGCOMP 0x0020u

/* DMA Ring configuration */
#define ASIC_DMA_RING_SIZE 16

typedef struct {
  u32 link_up;
  u32 speed_mbps;   /* 0, 10, 100, 1000 */
  u32 full_duplex;
  u32 phy_id;
} PhyStatus;

typedef struct {
  u32 port;
  u32 len;
  u8  data[SC_MAX_FRAME];
} DmaFrame;

/* Hardware Abstraction Layer (implemented by asic_sim.c or future real ASIC driver) */
int  asic_init(void);
u32  asic_chip_id(void);
int  asic_mdio_read(u32 phy_addr, u32 reg, u16 *out_val);
int  asic_mdio_write(u32 phy_addr, u32 reg, u16 val);
int  asic_port_set_admin(u32 port, u32 up);
int  asic_fdb_sync(u32 vid, const u8 mac[6], u32 port);
int  asic_tcam_sync(u32 idx, u32 active, u32 action, u32 src_ip, u32 dst_ip);
int  asic_dma_rx_push(u32 port, const u8 *frame, u32 len);
int  asic_dma_rx_poll(DmaFrame *out_frame);
int  asic_dma_tx_send(u32 egress_mask, const u8 *frame, u32 len);
u32  asic_dma_tx_count(void);
u32  asic_fdb_hw_count(void);
u32  asic_tcam_hw_count(void);

/* Standard IEEE 802.3 Clause 22 PHY driver (phy_mdio.c) */
int  phy_reset(u32 port);
int  phy_set_power(u32 port, u32 enable);
int  phy_poll_status(u32 port, PhyStatus *st);

/* Integrated poll loop step: pulls 1 frame from DMA RX -> sc_forward -> DMA TX */
u32  asic_process_one(u32 now);

#endif /* SWITCHCORE_ASIC_HAL_H */

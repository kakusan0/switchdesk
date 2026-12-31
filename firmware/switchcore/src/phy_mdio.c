/* IEEE 802.3 Clause 22 Standard MDIO PHY Driver
 * Uses asic_mdio_read / asic_mdio_write provided by the active ASIC HAL backend.
 */
#include "../include/asic_hal.h"

int phy_reset(u32 port) {
  if (!port || port > SC_PORTS) return 0;
  return asic_mdio_write(port - 1, PHY_REG_BMCR, (u16)(PHY_BMCR_RESET | PHY_BMCR_ANENABLE));
}

int phy_set_power(u32 port, u32 enable) {
  if (!port || port > SC_PORTS) return 0;
  u16 bmcr = 0;
  if (!asic_mdio_read(port - 1, PHY_REG_BMCR, &bmcr)) return 0;
  if (enable) bmcr = (u16)((bmcr & ~PHY_BMCR_PDOWN) | PHY_BMCR_ANENABLE);
  else        bmcr = (u16)(bmcr | PHY_BMCR_PDOWN);
  return asic_mdio_write(port - 1, PHY_REG_BMCR, bmcr);
}

int phy_poll_status(u32 port, PhyStatus *st) {
  if (!port || port > SC_PORTS || !st) return 0;
  u16 bmsr = 0, id1 = 0, id2 = 0, anlpar = 0, gbsr = 0;
  if (!asic_mdio_read(port - 1, PHY_REG_BMSR, &bmsr)) return 0;
  asic_mdio_read(port - 1, PHY_REG_ID1, &id1);
  asic_mdio_read(port - 1, PHY_REG_ID2, &id2);
  asic_mdio_read(port - 1, PHY_REG_ANLPAR, &anlpar);
  asic_mdio_read(port - 1, PHY_REG_GBSR, &gbsr);

  st->phy_id = ((u32)id1 << 16) | id2;
  st->link_up = (bmsr & PHY_BMSR_LINK) ? 1u : 0u;
  if (!st->link_up) {
    st->speed_mbps = 0;
    st->full_duplex = 0;
    return 1;
  }
  if (gbsr & 0x0C00u) {
    st->speed_mbps = 1000u;
    st->full_duplex = (gbsr & 0x0800u) ? 1u : 0u;
  } else if (anlpar & 0x0180u) {
    st->speed_mbps = 100u;
    st->full_duplex = (anlpar & 0x0100u) ? 1u : 0u;
  } else {
    st->speed_mbps = 10u;
    st->full_duplex = (anlpar & 0x0040u) ? 1u : 0u;
  }
  return 1;
}

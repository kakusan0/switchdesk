/* SwitchCore v0.8/v0.9 PowerPC 405 Entry & Main Loop Scaffolding
 * Links with core.o + phy_mdio.o + asic_sim.o into a standalone PowerPC 405 ELF.
 * Research target only — do NOT flash to real Cisco 3750G hardware.
 */
#include "../include/asic_hal.h"

extern u8 _bss_start[];
extern u8 _bss_end[];

static void clear_bss(void) {
  for (u8 *p = _bss_start; p < _bss_end; p++) *p = 0;
}

int switchcore_main(void) {
  asic_init();
  for (u32 p = 1; p <= SC_PORTS; p++) {
    sc_port_config(p, SC_MODE_ACCESS, 1);
    phy_reset(p);
  }
  u32 tick = 0;
  for (;;) {
    asic_process_one(tick++);
    if (tick == 0xFFFFFFFFu) break;
  }
  return 0;
}

void _start(void) {
  clear_bss();
  (void)switchcore_main();
  for (;;) {}
}

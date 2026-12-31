/* SwitchCore PowerPC 405 Hardware Abstraction Layer (HAL) Stub
 * Research scaffolding for Catalyst 3750G (PowerPC 405 + proprietary ASIC).
 * Does NOT access flash or live hardware registers.
 */
#include "../include/switchcore.h"

typedef struct {
  u32 cpu_hz;
  u32 ram_bytes;
  u32 flash_bytes;
  u32 port_count;
} ScBoardInfo;

static const ScBoardInfo g_board_3750g = {
  266000000u, /* PowerPC 405 @ ~266 MHz */
  134217728u, /* 128 MiB RAM */
  16777216u,  /* 16 MiB Flash */
  24u         /* 24x 1GbE */
};

const ScBoardInfo *sc_hal_board_info(void) {
  return &g_board_3750g;
}

/* Future v0.8/v0.9 hooks: UART console TX, ASIC DMA RX/TX, PHY MDIO */
void sc_hal_uart_putc(u8 ch) { (void)ch; }
int  sc_hal_asic_init(void)  { sc_reset(); return 0; }

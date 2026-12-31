#!/bin/sh
set -eu
CC=${CC:-clang}
LD=${LD:-ld.lld}
mkdir -p build

EXPORTS="--export=sc_reset --export=sc_version --export=sc_frame \
 --export=sc_port_config --export=sc_trunk_allow \
 --export=sc_acl_set --export=sc_acl_clear --export=sc_rate_limit \
 --export=sc_svi_set --export=sc_route_set --export=sc_arp_set --export=sc_route_lookup \
 --export=sc_qos_enable --export=sc_qos_queue_count --export=sc_last_qos_queue \
 --export=sc_stp_state --export=sc_lag_assign --export=sc_lldp_rx_count \
 --export=sc_portsec_set --export=sc_storm_limit --export=sc_port_quarantined \
 --export=sc_forward --export=sc_counter --export=sc_fdb_count \
 --export=asic_init --export=asic_chip_id --export=asic_port_set_admin \
 --export=asic_tcam_sync --export=asic_dma_tx_count --export=asic_fdb_hw_count \
 --export=asic_tcam_hw_count --export=asic_process_one --export=asic_phy_speed \
 --export=asic_inject_from_core_buf --export=phy_reset --export-memory"

# 1. Build integrated WebAssembly module (core + MDIO PHY + virtual ASIC HAL)
"$CC" --target=wasm32 -O2 -Wall -Wextra -Werror -ffreestanding -nostdlib \
  -Wl,--no-entry $(echo "$EXPORTS" | sed 's/ /,/g; s/^/-Wl,/; s/,-Wl,//g') \
  src/core.c src/phy_mdio.c src/asic_sim.c -o build/switchcore.wasm

# 2. Cross-compile PowerPC 405 freestanding objects
PPC_FLAGS="--target=powerpc-none-elf -mcpu=405 -msoft-float -O2 -Wall -Wextra -Werror -ffreestanding -fno-stack-protector"
"$CC" $PPC_FLAGS -c src/core.c       -o build/switchcore-ppc405.o
"$CC" $PPC_FLAGS -c src/phy_mdio.c   -o build/phy-mdio-ppc405.o
"$CC" $PPC_FLAGS -c src/asic_sim.c   -o build/asic-sim-ppc405.o
"$CC" $PPC_FLAGS -c src/ppc405_boot.c -o build/boot-ppc405.o

# 3. Link standalone 32-bit Big-Endian PowerPC 405 ELF executable
"$LD" -T linker_ppc405.ld --gc-sections \
  build/boot-ppc405.o build/switchcore-ppc405.o build/phy-mdio-ppc405.o build/asic-sim-ppc405.o \
  -o build/switchcore-ppc405.elf

ls -lh build/

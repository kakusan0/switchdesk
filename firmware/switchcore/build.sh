#!/bin/sh
set -eu
CC=${CC:-clang}
mkdir -p build

EXPORTS="--export=sc_reset --export=sc_version --export=sc_frame \
 --export=sc_port_config --export=sc_trunk_allow \
 --export=sc_acl_set --export=sc_acl_clear --export=sc_rate_limit \
 --export=sc_svi_set --export=sc_route_set --export=sc_arp_set --export=sc_route_lookup \
 --export=sc_qos_enable --export=sc_qos_queue_count --export=sc_last_qos_queue \
 --export=sc_stp_state --export=sc_lag_assign --export=sc_lldp_rx_count \
 --export=sc_portsec_set --export=sc_storm_limit --export=sc_port_quarantined \
 --export=sc_forward --export=sc_counter --export=sc_fdb_count --export-memory"

"$CC" --target=wasm32 -O2 -Wall -Wextra -Werror -ffreestanding -nostdlib \
  -Wl,--no-entry $(echo "$EXPORTS" | sed 's/ /,/g; s/^/-Wl,/; s/,-Wl,//g') \
  src/core.c -o build/switchcore.wasm

"$CC" --target=powerpc-none-elf -mcpu=405 -msoft-float -O2 -Wall -Wextra -Werror \
  -ffreestanding -fno-stack-protector -c src/core.c -o build/switchcore-ppc405.o

"$CC" --target=powerpc-none-elf -mcpu=405 -msoft-float -O2 -Wall -Wextra -Werror \
  -ffreestanding -fno-stack-protector -c src/hal_stub.c -o build/hal-ppc405.o

ls -lh build/

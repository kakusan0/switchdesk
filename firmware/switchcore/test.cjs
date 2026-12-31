const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

process.chdir(__dirname);

let pass = 0;
function check(label, actual, expected) {
  assert.equal(actual, expected, label);
  console.log(`OK ${String(++pass).padStart(2, '0')} ${label}`);
}

// 1. Verify PowerPC 405 big-endian 32-bit ELF objects & linked executable
for (const objName of ['build/switchcore-ppc405.o', 'build/phy-mdio-ppc405.o', 'build/asic-sim-ppc405.o', 'build/switchcore-ppc405.elf']) {
  const o = fs.readFileSync(objName);
  check(`ELF magic (${objName})`, o.subarray(0, 4).toString('binary'), '\x7fELF');
  check(`ELF32 Big-Endian (${objName})`, o[4] === 1 && o[5] === 2, true);
  check(`ELF PowerPC e_machine=20 (${objName})`, o.readUInt16BE(18), 20);
}
const elfExec = fs.readFileSync('build/switchcore-ppc405.elf');
check('Linked ELF type is ET_EXEC (2)', elfExec.readUInt16BE(16), 2);

// 2. Load WebAssembly build of SwitchCore v0.7
const sc = new WebAssembly.Instance(
  new WebAssembly.Module(fs.readFileSync('build/switchcore.wasm'))
).exports;

const buf = new Uint8Array(sc.memory.buffer, sc.sc_frame(), 1518);
const ip4 = (a, b, c, d) => (((a << 24) | (b << 16) | (c << 8) | d) >>> 0);

function makeFrame({ dst, src, vlan = 0, pcp = 0, ethType = 0x0800, proto = 6, srcIp = 0, dstIp = 0, dstPort = 0, dscp = 0 }) {
  buf.fill(0);
  buf.set(dst, 0);
  buf.set(src, 6);
  let off = 12;
  if (vlan) {
    buf[off++] = 0x81; buf[off++] = 0x00;
    const tci = ((pcp & 7) << 13) | (vlan & 0x0fff);
    buf[off++] = tci >> 8; buf[off++] = tci & 0xff;
  }
  buf[off++] = ethType >> 8; buf[off++] = ethType & 0xff;
  if (ethType === 0x0800) {
    buf[off + 0] = 0x45; // IPv4, IHL=5 (20 bytes)
    buf[off + 1] = (dscp & 0x3f) << 2;
    buf[off + 9] = proto;
    buf[off + 12] = (srcIp >>> 24) & 255; buf[off + 13] = (srcIp >>> 16) & 255;
    buf[off + 14] = (srcIp >>> 8) & 255;  buf[off + 15] = srcIp & 255;
    buf[off + 16] = (dstIp >>> 24) & 255; buf[off + 17] = (dstIp >>> 16) & 255;
    buf[off + 18] = (dstIp >>> 8) & 255;  buf[off + 19] = dstIp & 255;
    if (proto === 6 || proto === 17) {
      buf[off + 22] = (dstPort >> 8) & 255;
      buf[off + 23] = dstPort & 255;
    }
  }
  return vlan ? 64 : 60;
}

const MAC = (n) => [0x02, 0x00, 0x00, 0x00, 0x00, n];
const ROUTER_MAC = [0x02, 0x37, 0x50, 0x00, 0x00, 0x01];
const BCAST = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff];

// === v0.1: Basic L2 Learning & VLAN Isolation ===
sc.sc_reset();
check('v0.7 version', sc.sc_version(), 0x00000007);
for (let i = 1; i <= 3; i++) sc.sc_port_config(i, 1, 10); // Access VLAN 10
for (let i = 4; i <= 6; i++) sc.sc_port_config(i, 1, 20); // Access VLAN 20

let len = makeFrame({ dst: MAC(2), src: MAC(1) });
check('v0.1 unknown unicast floods VLAN 10', sc.sc_forward(1, len, 1), 0b110);
len = makeFrame({ dst: MAC(1), src: MAC(2) });
check('v0.1 learned unicast forwards only to port 1', sc.sc_forward(2, len, 2), 0b001);
check('v0.1 FDB count is 2', sc.sc_fdb_count(), 2);
len = makeFrame({ dst: MAC(1), src: MAC(4) });
check('v0.1 VLAN 20 isolated from VLAN 10', sc.sc_forward(4, len, 3), 0b110000);
len = makeFrame({ dst: MAC(1), src: MAC(2) });
check('v0.1 FDB aging after 300s floods again', sc.sc_forward(2, len, 305), 0b101);

// === v0.2: 802.1Q Trunk, ACL, Token-Bucket Rate Limiting ===
sc.sc_port_config(24, 2, 1); // Trunk native 1
sc.sc_trunk_allow(24, 10, 1);
sc.sc_trunk_allow(24, 20, 1);
len = makeFrame({ dst: MAC(99), src: MAC(88), vlan: 10 });
check('v0.2 802.1Q tagged VLAN 10 from trunk reaches ports 1..3', sc.sc_forward(24, len, 310), 0b111);
len = makeFrame({ dst: MAC(99), src: MAC(88), vlan: 30 });
check('v0.2 802.1Q disallowed VLAN 30 dropped on trunk', sc.sc_forward(24, len, 311), 0);

// ACL: deny 192.168.30.0/24 -> 192.168.10.0/24
sc.sc_acl_set(0, 0, 0, ip4(192,168,30,0), ip4(255,255,255,0), ip4(192,168,10,0), ip4(255,255,255,0), 0);
len = makeFrame({ dst: MAC(2), src: MAC(1), srcIp: ip4(192,168,30,5), dstIp: ip4(192,168,10,10) });
check('v0.2 ACL denies IoT->HOME traffic', sc.sc_forward(1, len, 312), 0);
check('v0.2 ACL drop counter incremented', sc.sc_counter(1, 2), 1);
sc.sc_acl_clear(0);

// Token-bucket rate limiting: 100 B/s, burst 100 B
sc.sc_rate_limit(1, 100, 100);
len = makeFrame({ dst: MAC(2), src: MAC(1) });
check('v0.2 Rate limit permits first 60B frame', sc.sc_forward(1, len, 400) > 0, true);
check('v0.2 Rate limit drops second 60B frame in same second', sc.sc_forward(1, len, 400), 0);
check('v0.2 Rate drop counter incremented', sc.sc_counter(1, 3), 1);
check('v0.2 Rate limit refills next second', sc.sc_forward(1, len, 401) > 0, true);
sc.sc_rate_limit(1, 0, 0);

// === v0.3: IPv4 Inter-VLAN Routing & ARP ===
sc.sc_svi_set(0, 10, ip4(192,168,10,1), ip4(255,255,255,0));
sc.sc_svi_set(1, 20, ip4(192,168,20,1), ip4(255,255,255,0));
sc.sc_route_set(0, 0, 0, ip4(192,168,10,254), 10);
sc.sc_arp_set(ip4(192,168,20,50), 20, 5, 0x020000, 0x000050, 410);
check('v0.3 route lookup connected VLAN 20', sc.sc_route_lookup(ip4(192,168,20,50)), 20);
check('v0.3 route lookup default route -> VLAN 10', sc.sc_route_lookup(ip4(8,8,8,8)), 10);
len = makeFrame({ dst: ROUTER_MAC, src: MAC(1), srcIp: ip4(192,168,10,10), dstIp: ip4(192,168,20,50) });
check('v0.3 L3 routed frame reaches ARP port 5', sc.sc_forward(1, len, 411), 1 << 4);
check('v0.3 routed counter incremented', sc.sc_counter(1, 6), 1);

// === v0.4: QoS Priority Classification ===
sc.sc_qos_enable(1);
len = makeFrame({ dst: MAC(2), src: MAC(1), proto: 17, srcIp: ip4(192,168,20,2), dstIp: ip4(1,1,1,1), dstPort: 3074 });
sc.sc_forward(1, len, 412);
check('v0.4 Gaming UDP 3074 classified to highest queue 3', sc.sc_last_qos_queue(), 3);
len = makeFrame({ dst: MAC(2), src: MAC(1), proto: 6, dscp: 46, srcIp: ip4(192,168,10,2), dstIp: ip4(1,1,1,1), dstPort: 443 });
sc.sc_forward(1, len, 413);
check('v0.4 DSCP EF(46) classified to highest queue 3', sc.sc_last_qos_queue(), 3);
check('v0.4 QoS queue 3 counter >= 2', sc.sc_qos_queue_count(3) >= 2, true);

// === v0.5: RSTP, LACP (LAG), LLDP ===
sc.sc_stp_state(3, 1); // Port 3 = DISCARDING
len = makeFrame({ dst: BCAST, src: MAC(1) });
check('v0.5 RSTP discarding port 3 excluded from flood', (sc.sc_forward(1, len, 414) & (1 << 2)), 0);
sc.sc_stp_state(3, 3); // Restore FORWARDING

sc.sc_port_config(15, 1, 20);
sc.sc_port_config(16, 1, 20);
sc.sc_lag_assign(15, 1);
sc.sc_lag_assign(16, 1);
len = makeFrame({ dst: BCAST, src: MAC(4) });
const lagMask = sc.sc_forward(4, len, 415);
const lagHits = ((lagMask >> 14) & 1) + ((lagMask >> 15) & 1);
check('v0.5 LACP LAG forwards to exactly 1 member of LAG 1', lagHits, 1);

len = makeFrame({ dst: [0x01, 0x80, 0xc2, 0x00, 0x00, 0x0e], src: MAC(7), ethType: 0x88cc });
check('v0.5 LLDP frame intercepted (not flooded)', sc.sc_forward(1, len, 416), 0);
check('v0.5 LLDP RX counter incremented', sc.sc_lldp_rx_count(1), 1);

// === v0.6: Port Security, Auto-Quarantine VLAN, Storm Control ===
sc.sc_port_config(10, 1, 10);
sc.sc_port_config(11, 1, 999); // Quarantine listener
sc.sc_portsec_set(10, 1, 3, 999); // max 1 MAC, violation=QUARANTINE -> VLAN 999
len = makeFrame({ dst: MAC(2), src: MAC(70) });
check('v0.6 PortSec allows first MAC on port 10', sc.sc_forward(10, len, 420) > 0, true);
len = makeFrame({ dst: BCAST, src: MAC(71) });
check('v0.6 PortSec moves rogue 2nd MAC to Quarantine VLAN 999 (port 11)', sc.sc_forward(10, len, 421), 1 << 10);
check('v0.6 Port 10 marked quarantined', sc.sc_port_quarantined(10), 1);

sc.sc_storm_limit(2, 2);
len = makeFrame({ dst: BCAST, src: MAC(2) });
check('v0.6 Storm allows bcast #1', sc.sc_forward(2, len, 500) > 0, true);
check('v0.6 Storm allows bcast #2', sc.sc_forward(2, len, 500) > 0, true);
check('v0.6 Storm drops bcast #3 in same second', sc.sc_forward(2, len, 500), 0);
check('v0.6 Storm drop counter incremented', sc.sc_counter(2, 5), 1);

// === v0.9: ASIC HAL, IEEE 802.3 MDIO PHY, DMA RX/TX Ring, HW FDB/TCAM Sync ===
check('v0.9 asic_init succeeds', sc.asic_init(), 1);
check('v0.9 virtual Sasquatch chip ID', sc.asic_chip_id(), 0x37500001);
check('v0.9 MDIO PHY port 1 reports 1000 Mbps', sc.asic_phy_speed(1), 1000);
sc.asic_port_set_admin(1, 0);
check('v0.9 MDIO PHY power-down drops link (0 Mbps)', sc.asic_phy_speed(1), 0);
sc.asic_port_set_admin(1, 1);
check('v0.9 MDIO PHY power-up restores 1000 Mbps', sc.asic_phy_speed(1), 1000);

sc.sc_port_config(1, 1, 1);
sc.sc_port_config(2, 1, 1);
len = makeFrame({ dst: BCAST, src: MAC(55) });
check('v0.9 DMA RX push succeeds', sc.asic_inject_from_core_buf(1, len), 1);
check('v0.9 DMA poll->sc_forward->DMA TX forwards to port 2', sc.asic_process_one(600), 1 << 1);
check('v0.9 DMA TX count incremented', sc.asic_dma_tx_count(), 1);
check('v0.9 HW FDB synced from driver', sc.asic_fdb_hw_count(), 1);
sc.asic_tcam_sync(0, 1, 0, ip4(192,168,30,0), ip4(192,168,10,0));
check('v0.9 HW TCAM entry synced', sc.asic_tcam_hw_count(), 1);

console.log(`\nALL ${pass} SWITCHCORE v0.9 TESTS PASSED!`);

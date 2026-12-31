/* SwitchCore v0.7: Freestanding 24-port L2/L3 Switch Engine
 * Targets: PowerPC 405 (Catalyst 3750G) & WebAssembly (PC simulation/tests)
 * Zero libc dependencies. No direct ASIC/flash writes.
 */
#include "../include/switchcore.h"

typedef struct {
  u8  mac[6];
  u16 vid;
  u32 port;
  u32 seen;
} FdbEntry;

typedef struct {
  u32 mode;            /* SC_MODE_* */
  u32 pvid;            /* Native / Access VLAN */
  u32 stp_state;       /* SC_STP_* */
  u32 lag_id;          /* 0=none, 1..6 */
  u32 rate_bps;        /* 0=unlimited */
  u32 rate_burst;
  u32 tokens;
  u32 last_refill;
  u32 sec_max_mac;     /* 0=disabled */
  u32 sec_viol;        /* SC_VIOL_* */
  u32 quarantine_vid;
  u32 quarantined;
  u32 storm_max_pps;   /* 0=disabled */
  u32 storm_sec;
  u32 storm_cnt;
  u32 lldp_rx;
  u32 allowed_hi[128]; /* 4096-bit VLAN bitmap for trunk mode */
} PortCfg;

typedef struct {
  u32 active;
  u32 action;   /* 0=deny, 1=permit */
  u32 proto;    /* 0=any, 1=ICMP, 6=TCP, 17=UDP */
  u32 src_ip;
  u32 src_mask;
  u32 dst_ip;
  u32 dst_mask;
  u32 dst_port; /* 0=any */
} AclRule;

typedef struct {
  u32 active;
  u32 vid;
  u32 ip;
  u32 mask;
} SviEntry;

typedef struct {
  u32 active;
  u32 dest;
  u32 mask;
  u32 nexthop;
  u32 out_vid;
} RouteEntry;

typedef struct {
  u32 active;
  u32 ip;
  u32 vid;
  u32 port;
  u8  mac[6];
  u32 seen;
} ArpEntry;

static FdbEntry   g_fdb[SC_FDB_SIZE];
static PortCfg    g_port[SC_PORTS];
static AclRule    g_acl[SC_MAX_ACLS];
static SviEntry   g_svi[SC_MAX_SVIS];
static RouteEntry g_route[SC_MAX_ROUTES];
static ArpEntry   g_arp[SC_MAX_ARP];

static u32 g_cnt[SC_PORTS][7];
static u32 g_qos_enabled = 0;
static u32 g_qos_counts[SC_QOS_QUEUES];
static u32 g_last_qos = 1;
static u8  g_buf[SC_MAX_FRAME];

/* Router MAC for SVI L3 routing: 02:37:50:00:00:01 */
static const u8 g_router_mac[6] = { 0x02, 0x37, 0x50, 0x00, 0x00, 0x01 };

static int mac_eq(const u8 *a, const u8 *b) {
  for (int i = 0; i < 6; i++) if (a[i] != b[i]) return 0;
  return 1;
}

static int mac_is_bcast(const u8 *m) {
  return (m[0] & m[1] & m[2] & m[3] & m[4] & m[5]) == 0xFF;
}

static int mac_is_zero(const u8 *m) {
  return !(m[0] | m[1] | m[2] | m[3] | m[4] | m[5]);
}

static u32 read_be16(const u8 *p) { return ((u32)p[0] << 8) | p[1]; }
static u32 read_be32(const u8 *p) { return ((u32)p[0] << 24) | ((u32)p[1] << 16) | ((u32)p[2] << 8) | p[3]; }

static void zero_mem(void *ptr, u32 n) {
  u8 *p = (u8 *)ptr;
  for (u32 i = 0; i < n; i++) p[i] = 0;
}

static int vlan_allowed(const PortCfg *pc, u32 vid) {
  if (!vid || vid > 4094) return 0;
  if (pc->mode == SC_MODE_ACCESS) return pc->pvid == vid;
  if (pc->mode == SC_MODE_TRUNK)  return (pc->allowed_hi[vid >> 5] >> (vid & 31)) & 1u;
  return 0;
}

void sc_reset(void) {
  zero_mem(g_fdb, sizeof(g_fdb));
  zero_mem(g_port, sizeof(g_port));
  zero_mem(g_acl, sizeof(g_acl));
  zero_mem(g_svi, sizeof(g_svi));
  zero_mem(g_route, sizeof(g_route));
  zero_mem(g_arp, sizeof(g_arp));
  zero_mem(g_cnt, sizeof(g_cnt));
  zero_mem(g_qos_counts, sizeof(g_qos_counts));
  g_qos_enabled = 0;
  g_last_qos = 1;
  for (int i = 0; i < SC_PORTS; i++) {
    g_port[i].stp_state = SC_STP_FORWARDING;
  }
}

u32 sc_version(void) { return (SC_VERSION_MAJOR << 16) | SC_VERSION_MINOR; }
u8 *sc_frame(void) { return g_buf; }

int sc_port_config(u32 port, u32 mode, u32 pvid) {
  if (!port || port > SC_PORTS || mode > SC_MODE_TRUNK || pvid > 4094) return 0;
  PortCfg *pc = &g_port[port - 1];
  if (pc->pvid != pvid || pc->mode != mode) {
    for (int j = 0; j < SC_FDB_SIZE; j++) if (g_fdb[j].port == port) g_fdb[j].port = 0;
  }
  pc->mode = mode;
  pc->pvid = pvid;
  pc->quarantined = 0;
  if (mode == SC_MODE_TRUNK && pvid) {
    pc->allowed_hi[pvid >> 5] |= (1u << (pvid & 31));
  }
  return 1;
}

int sc_trunk_allow(u32 port, u32 vid, u32 allow) {
  if (!port || port > SC_PORTS || !vid || vid > 4094) return 0;
  PortCfg *pc = &g_port[port - 1];
  if (allow) pc->allowed_hi[vid >> 5] |= (1u << (vid & 31));
  else       pc->allowed_hi[vid >> 5] &= ~(1u << (vid & 31));
  return 1;
}

int sc_acl_set(u32 idx, u32 action, u32 proto, u32 src_ip, u32 src_mask, u32 dst_ip, u32 dst_mask, u32 dst_port) {
  if (idx >= SC_MAX_ACLS || action > SC_ACL_PERMIT) return 0;
  g_acl[idx].active = 1;
  g_acl[idx].action = action;
  g_acl[idx].proto = proto;
  g_acl[idx].src_ip = src_ip;
  g_acl[idx].src_mask = src_mask;
  g_acl[idx].dst_ip = dst_ip;
  g_acl[idx].dst_mask = dst_mask;
  g_acl[idx].dst_port = dst_port;
  return 1;
}

int sc_acl_clear(u32 idx) {
  if (idx >= SC_MAX_ACLS) return 0;
  g_acl[idx].active = 0;
  return 1;
}

int sc_rate_limit(u32 port, u32 bytes_per_sec, u32 burst_bytes) {
  if (!port || port > SC_PORTS) return 0;
  PortCfg *pc = &g_port[port - 1];
  pc->rate_bps = bytes_per_sec;
  pc->rate_burst = burst_bytes ? burst_bytes : bytes_per_sec;
  pc->tokens = pc->rate_burst;
  pc->last_refill = 0;
  return 1;
}

int sc_svi_set(u32 idx, u32 vid, u32 ip, u32 mask) {
  if (idx >= SC_MAX_SVIS || !vid || vid > 4094) return 0;
  g_svi[idx].active = ip ? 1 : 0;
  g_svi[idx].vid = vid;
  g_svi[idx].ip = ip;
  g_svi[idx].mask = mask;
  return 1;
}

int sc_route_set(u32 idx, u32 dest, u32 mask, u32 nexthop, u32 out_vid) {
  if (idx >= SC_MAX_ROUTES || out_vid > 4094) return 0;
  g_route[idx].active = out_vid ? 1 : 0;
  g_route[idx].dest = dest;
  g_route[idx].mask = mask;
  g_route[idx].nexthop = nexthop;
  g_route[idx].out_vid = out_vid;
  return 1;
}

int sc_arp_set(u32 ip, u32 vid, u32 port, u32 mac_hi, u32 mac_lo, u32 now) {
  if (!ip || !port || port > SC_PORTS || !vid || vid > 4094) return 0;
  int free_i = -1;
  for (int i = 0; i < SC_MAX_ARP; i++) {
    if (g_arp[i].active && g_arp[i].ip == ip && g_arp[i].vid == vid) { free_i = i; break; }
    if (!g_arp[i].active && free_i < 0) free_i = i;
  }
  if (free_i < 0) free_i = 0;
  ArpEntry *a = &g_arp[free_i];
  a->active = 1; a->ip = ip; a->vid = vid; a->port = port; a->seen = now;
  a->mac[0] = (u8)(mac_hi >> 16); a->mac[1] = (u8)(mac_hi >> 8); a->mac[2] = (u8)mac_hi;
  a->mac[3] = (u8)(mac_lo >> 16); a->mac[4] = (u8)(mac_lo >> 8); a->mac[5] = (u8)mac_lo;
  return 1;
}

u32 sc_route_lookup(u32 dst_ip) {
  /* 1. Direct connected SVI */
  for (int i = 0; i < SC_MAX_SVIS; i++) {
    if (g_svi[i].active && ((dst_ip & g_svi[i].mask) == (g_svi[i].ip & g_svi[i].mask))) {
      return g_svi[i].vid;
    }
  }
  /* 2. Longest prefix match static route */
  u32 best_vid = 0;
  u32 best_mask = 0;
  int found = 0;
  for (int i = 0; i < SC_MAX_ROUTES; i++) {
    if (!g_route[i].active) continue;
    if ((dst_ip & g_route[i].mask) == (g_route[i].dest & g_route[i].mask)) {
      if (!found || g_route[i].mask >= best_mask) {
        found = 1;
        best_mask = g_route[i].mask;
        best_vid = g_route[i].out_vid;
      }
    }
  }
  return best_vid;
}

int sc_qos_enable(u32 enabled) { g_qos_enabled = enabled ? 1 : 0; return 1; }
u32 sc_qos_queue_count(u32 queue) { return queue < SC_QOS_QUEUES ? g_qos_counts[queue] : 0; }
u32 sc_last_qos_queue(void) { return g_last_qos; }

int sc_stp_state(u32 port, u32 state) {
  if (!port || port > SC_PORTS || state > SC_STP_FORWARDING) return 0;
  g_port[port - 1].stp_state = state;
  return 1;
}

int sc_lag_assign(u32 port, u32 lag_id) {
  if (!port || port > SC_PORTS || lag_id > SC_MAX_LAGS) return 0;
  g_port[port - 1].lag_id = lag_id;
  return 1;
}

u32 sc_lldp_rx_count(u32 port) { return (port && port <= SC_PORTS) ? g_port[port - 1].lldp_rx : 0; }

int sc_portsec_set(u32 port, u32 max_mac, u32 violation, u32 quarantine_vid) {
  if (!port || port > SC_PORTS || violation > SC_VIOL_QUARANTINE || quarantine_vid > 4094) return 0;
  PortCfg *pc = &g_port[port - 1];
  pc->sec_max_mac = max_mac;
  pc->sec_viol = violation;
  pc->quarantine_vid = quarantine_vid;
  pc->quarantined = 0;
  return 1;
}

int sc_storm_limit(u32 port, u32 max_bcast_pps) {
  if (!port || port > SC_PORTS) return 0;
  g_port[port - 1].storm_max_pps = max_bcast_pps;
  g_port[port - 1].storm_cnt = 0;
  return 1;
}

u32 sc_port_quarantined(u32 port) { return (port && port <= SC_PORTS) ? g_port[port - 1].quarantined : 0; }

static int check_acl(u32 proto, u32 src_ip, u32 dst_ip, u32 dst_port) {
  for (int i = 0; i < SC_MAX_ACLS; i++) {
    const AclRule *r = &g_acl[i];
    if (!r->active) continue;
    if (r->proto && r->proto != proto) continue;
    if ((src_ip & r->src_mask) != (r->src_ip & r->src_mask)) continue;
    if ((dst_ip & r->dst_mask) != (r->dst_ip & r->dst_mask)) continue;
    if (r->dst_port && r->dst_port != dst_port) continue;
    return r->action == SC_ACL_PERMIT ? 1 : 0;
  }
  return 1; /* Default permit if no rule matched */
}

static u32 classify_qos(u32 pcp, u32 proto, u32 dscp, u32 dst_port) {
  if (!g_qos_enabled) return 1;
  /* Priority 3 (highest): EF/CS5 DSCP (40,46), 802.1p >= 5, or common gaming/VoIP UDP ports */
  if (dscp == 46 || dscp == 40 || pcp >= 5) return 3;
  if (proto == 17 && (dst_port == 3074 || dst_port == 3478 || dst_port == 3479 || dst_port == 5060)) return 3;
  /* Priority 2 (high): AF/CS3-4 or 802.1p 3..4 */
  if (dscp >= 24 || pcp >= 3) return 2;
  /* Priority 0 (low): CS1 scavenger */
  if (dscp == 8 || pcp == 1) return 0;
  return 1;
}

static u32 apply_lag_dedup(u32 mask, const u8 *dst, const u8 *src) {
  u32 hash = (u32)(dst[5] ^ src[5] ^ dst[4] ^ src[4]);
  for (u32 lag = 1; lag <= SC_MAX_LAGS; lag++) {
    u32 lag_ports[SC_PORTS];
    u32 count = 0;
    for (int i = 0; i < SC_PORTS; i++) {
      if ((mask & (1u << i)) && g_port[i].lag_id == lag) {
        lag_ports[count++] = (u32)i;
        mask &= ~(1u << i);
      }
    }
    if (count > 0) {
      mask |= (1u << lag_ports[hash % count]);
    }
  }
  return mask;
}

u32 sc_forward(u32 in_port, u32 len, u32 now) {
  if (!in_port || in_port > SC_PORTS || len < 60 || len > SC_MAX_FRAME) return 0;
  PortCfg *pc = &g_port[in_port - 1];
  if (pc->mode == SC_MODE_DISABLED || pc->stp_state == SC_STP_DISABLED || pc->stp_state == SC_STP_DISCARDING) return 0;

  const u8 *dst = g_buf;
  const u8 *src = g_buf + 6;
  if ((src[0] & 1) || mac_is_zero(src)) return 0;

  /* v0.5: Intercept LLDP (01:80:c2:00:00:0e, EtherType 0x88CC) */
  u32 eth_off = 12;
  u32 eth_type = read_be16(g_buf + eth_off);
  if (eth_type == 0x88CC && dst[0] == 0x01 && dst[1] == 0x80 && dst[2] == 0xC2 && dst[5] == 0x0E) {
    pc->lldp_rx++;
    return 0;
  }
  /* Drop reserved STP/L2 control frames 01:80:c2:00:00:00..0f */
  if (dst[0] == 0x01 && dst[1] == 0x80 && dst[2] == 0xC2 && !dst[3] && !dst[4] && dst[5] < 16) return 0;

  /* v0.2: IEEE 802.1Q Tag handling */
  u32 vid = pc->pvid;
  u32 pcp = 0;
  if (eth_type == 0x8100) {
    if (pc->mode != SC_MODE_TRUNK || len < 64) return 0;
    u32 tci = read_be16(g_buf + 14);
    pcp = (tci >> 13) & 7u;
    vid = tci & 0x0FFFu;
    if (!vid) vid = pc->pvid;
    eth_off = 16;
    eth_type = read_be16(g_buf + eth_off);
  } else if (eth_type == 0x88A8 || eth_type == 0x9100) {
    return 0; /* QinQ not enabled */
  }
  if (!vlan_allowed(pc, vid)) return 0;
  g_cnt[in_port - 1][0]++; /* rx */

  /* v0.6: Broadcast Storm Control */
  if (pc->storm_max_pps && mac_is_bcast(dst)) {
    if (pc->storm_sec != now) { pc->storm_sec = now; pc->storm_cnt = 0; }
    if (++pc->storm_cnt > pc->storm_max_pps) {
      g_cnt[in_port - 1][5]++; /* drop_storm */
      return 0;
    }
  }

  /* v0.2: Token-Bucket Rate Limiting */
  if (pc->rate_bps) {
    if (now > pc->last_refill) {
      u32 elapsed = now - pc->last_refill;
      u32 add = elapsed > 10 ? pc->rate_burst : elapsed * pc->rate_bps;
      pc->tokens = (pc->tokens + add > pc->rate_burst) ? pc->rate_burst : (pc->tokens + add);
      pc->last_refill = now;
    }
    if (pc->tokens < len) {
      g_cnt[in_port - 1][3]++; /* drop_rate */
      return 0;
    }
    pc->tokens -= len;
  }

  /* v0.6: Port Security & Auto-Quarantine VLAN */
  if (pc->sec_max_mac) {
    int already = 0;
    u32 learned_on_port = 0;
    for (int j = 0; j < SC_FDB_SIZE; j++) {
      if (!g_fdb[j].port) continue;
      if (now - g_fdb[j].seen >= SC_FDB_TTL) { g_fdb[j].port = 0; continue; }
      if (g_fdb[j].port == in_port) {
        learned_on_port++;
        if (mac_eq(g_fdb[j].mac, src)) already = 1;
      }
    }
    if (!already && learned_on_port >= pc->sec_max_mac) {
      g_cnt[in_port - 1][4]++; /* drop_sec */
      if (pc->sec_viol == SC_VIOL_SHUTDOWN) {
        pc->mode = SC_MODE_DISABLED;
        return 0;
      }
      if (pc->sec_viol == SC_VIOL_QUARANTINE && pc->quarantine_vid) {
        pc->quarantined = 1;
        vid = pc->quarantine_vid;
      } else {
        return 0; /* protect / restrict */
      }
    }
  } else if (pc->quarantined && pc->quarantine_vid) {
    vid = pc->quarantine_vid;
  }

  /* L3/L4 Inspection (IPv4 ACL + QoS + Routing) */
  u32 ip_proto = 0, src_ip = 0, dst_ip = 0, dst_port = 0, dscp = 0;
  int is_ipv4 = (eth_type == 0x0800 && len >= eth_off + 2 + 20);
  if (is_ipv4) {
    const u8 *ip = g_buf + eth_off + 2;
    u32 ihl = (ip[0] & 0x0Fu) * 4u;
    if (ihl >= 20 && len >= eth_off + 2 + ihl) {
      dscp = (ip[1] >> 2) & 0x3Fu;
      ip_proto = ip[9];
      src_ip = read_be32(ip + 12);
      dst_ip = read_be32(ip + 16);
      if ((ip_proto == 6 || ip_proto == 17) && len >= eth_off + 2 + ihl + 4) {
        dst_port = read_be16(ip + ihl + 2);
      }
      if (!check_acl(ip_proto, src_ip, dst_ip, dst_port)) {
        g_cnt[in_port - 1][2]++; /* drop_acl */
        return 0;
      }
    }
  }

  /* v0.4: QoS classification */
  u32 q = classify_qos(pcp, ip_proto, dscp, dst_port);
  g_last_qos = q;
  g_qos_counts[q]++;

  /* FDB MAC Learning (allowed in LEARNING & FORWARDING states) */
  FdbEntry *slot = 0, *match = 0;
  u32 known = 0, age = 0;
  for (int j = 0; j < SC_FDB_SIZE; j++) {
    FdbEntry *e = &g_fdb[j];
    u32 delta = now - e->seen;
    if (e->port && delta >= SC_FDB_TTL) e->port = 0;
    if (!e->port) { slot = e; age = SC_FDB_TTL; continue; }
    if (!slot || delta > age) { slot = e; age = delta; }
    if (e->vid != vid) continue;
    if (mac_eq(e->mac, src)) match = e;
    if (mac_eq(e->mac, dst)) known = e->port;
  }
  if (match) slot = match;
  slot->vid = (u16)vid; slot->port = in_port; slot->seen = now;
  for (int j = 0; j < 6; j++) slot->mac[j] = src[j];

  /* If STP state is LEARNING only, do not forward */
  if (pc->stp_state == SC_STP_LEARNING) return 0;

  /* v0.3: IPv4 Inter-VLAN Routing when destined to Router SVI MAC */
  if (is_ipv4 && mac_eq(dst, g_router_mac)) {
    u32 out_vid = sc_route_lookup(dst_ip);
    if (!out_vid) return 0;
    u32 out_mask = 0;
    /* Check ARP table first for unicast egress port */
    for (int i = 0; i < SC_MAX_ARP; i++) {
      if (g_arp[i].active && g_arp[i].ip == dst_ip && g_arp[i].vid == out_vid) {
        u32 p = g_arp[i].port;
        if (p != in_port && g_port[p - 1].stp_state == SC_STP_FORWARDING && vlan_allowed(&g_port[p - 1], out_vid)) {
          out_mask = 1u << (p - 1);
        }
        break;
      }
    }
    if (!out_mask) {
      for (int i = 0; i < SC_PORTS; i++) {
        if ((u32)(i + 1) != in_port && g_port[i].stp_state == SC_STP_FORWARDING && vlan_allowed(&g_port[i], out_vid)) {
          out_mask |= (1u << i);
        }
      }
    }
    out_mask = apply_lag_dedup(out_mask, dst, src);
    if (out_mask) {
      g_cnt[in_port - 1][6]++; /* routed */
      for (int j = 0; j < SC_PORTS; j++) if (out_mask & (1u << j)) g_cnt[j][1]++;
    }
    return out_mask;
  }

  /* L2 Forwarding within VLAN */
  u32 members = 0;
  for (int i = 0; i < SC_PORTS; i++) {
    if ((u32)(i + 1) == in_port) continue;
    if (pc->lag_id && g_port[i].lag_id == pc->lag_id) continue; /* Split horizon on same LAG */
    if (g_port[i].stp_state != SC_STP_FORWARDING) continue;
    if (vlan_allowed(&g_port[i], vid)) members |= (1u << i);
  }

  if (mac_eq(dst, src)) members = 0;
  else if (known) members &= (1u << (known - 1));

  members = apply_lag_dedup(members, dst, src);
  for (int j = 0; j < SC_PORTS; j++) if (members & (1u << j)) g_cnt[j][1]++;
  return members;
}

u32 sc_counter(u32 port, u32 kind) {
  if (!port || port > SC_PORTS || kind >= 7) return 0;
  return g_cnt[port - 1][kind];
}

u32 sc_fdb_count(void) {
  u32 n = 0;
  for (int j = 0; j < SC_FDB_SIZE; j++) if (g_fdb[j].port) n++;
  return n;
}

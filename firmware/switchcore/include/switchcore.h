#ifndef SWITCHCORE_H
#define SWITCHCORE_H

typedef unsigned char      u8;
typedef unsigned short     u16;
typedef unsigned int       u32;

#define SC_VERSION_MAJOR   0
#define SC_VERSION_MINOR   7
#define SC_PORTS           24
#define SC_FDB_SIZE        256
#define SC_FDB_TTL         300
#define SC_MAX_ACLS        32
#define SC_MAX_ROUTES      32
#define SC_MAX_SVIS        16
#define SC_MAX_ARP         64
#define SC_MAX_LAGS        6
#define SC_MAX_FRAME       1518

/* Port modes */
#define SC_MODE_DISABLED   0
#define SC_MODE_ACCESS     1
#define SC_MODE_TRUNK      2

/* RSTP port states */
#define SC_STP_DISABLED    0
#define SC_STP_DISCARDING  1
#define SC_STP_LEARNING    2
#define SC_STP_FORWARDING  3

/* ACL actions */
#define SC_ACL_DENY        0
#define SC_ACL_PERMIT      1

/* Port security violation actions */
#define SC_VIOL_PROTECT    0
#define SC_VIOL_RESTRICT   1
#define SC_VIOL_SHUTDOWN   2
#define SC_VIOL_QUARANTINE 3

/* QoS priority queues (0=low, 1=normal, 2=high, 3=gaming/voice) */
#define SC_QOS_QUEUES      4

/* Management / control exports */
void sc_reset(void);
u32  sc_version(void);
u8  *sc_frame(void);

/* v0.1 & v0.2: Port VLAN / 802.1Q Trunk */
int  sc_port_config(u32 port, u32 mode, u32 pvid);
int  sc_trunk_allow(u32 port, u32 vid, u32 allow);

/* v0.2: ACL & Rate Limiting (Token Bucket, bytes/sec) */
int  sc_acl_set(u32 idx, u32 action, u32 proto, u32 src_ip, u32 src_mask, u32 dst_ip, u32 dst_mask, u32 dst_port);
int  sc_acl_clear(u32 idx);
int  sc_rate_limit(u32 port, u32 bytes_per_sec, u32 burst_bytes);

/* v0.3: IPv4 SVI, Static Routing, ARP */
int  sc_svi_set(u32 idx, u32 vid, u32 ip, u32 mask);
int  sc_route_set(u32 idx, u32 dest, u32 mask, u32 nexthop, u32 out_vid);
int  sc_arp_set(u32 ip, u32 vid, u32 port, u32 mac_hi, u32 mac_lo, u32 now);
u32  sc_route_lookup(u32 dst_ip);

/* v0.4: QoS (DSCP / 802.1p / Gaming UDP priority) */
int  sc_qos_enable(u32 enabled);
u32  sc_qos_queue_count(u32 queue);
u32  sc_last_qos_queue(void);

/* v0.5: RSTP, LACP (LAG), LLDP */
int  sc_stp_state(u32 port, u32 state);
int  sc_lag_assign(u32 port, u32 lag_id);
u32  sc_lldp_rx_count(u32 port);

/* v0.6: Port Security, Auto-Quarantine VLAN, Storm Control */
int  sc_portsec_set(u32 port, u32 max_mac, u32 violation, u32 quarantine_vid);
int  sc_storm_limit(u32 port, u32 max_bcast_pps);
u32  sc_port_quarantined(u32 port);

/* Core forwarding entry point: returns 24-bit egress port bitmask */
u32  sc_forward(u32 in_port, u32 len, u32 now);

/* v0.7: Management / Telemetry counters */
u32  sc_counter(u32 port, u32 kind); /* 0=rx, 1=tx, 2=drop_acl, 3=drop_rate, 4=drop_sec, 5=drop_storm, 6=routed */
u32  sc_fdb_count(void);

#endif /* SWITCHCORE_H */

#!/bin/sh
set -eu
gateway=$(ip -4 route show default | awk '$1=="default" && $2=="via" {print $3; exit}')
# Refuse non-private gateways, including a host-networked configuration
# with a public gateway. Only Compose's dedicated bridge is supported.
case "$gateway" in
    10.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*|192.168.*) ;;
    *) echo 'Expected a private Docker bridge gateway' >&2; exit 1 ;;
esac

# Atomic install; do not flush unrelated tables (Docker DNS uses NAT).
nft -f - <<EOF_RULES
table inet lobsterlink {
    chain input {
        type filter hook input priority filter; policy drop;
        iifname "lo" accept
        meta nfproto ipv6 drop
        ct state established,related accept
        ip saddr $gateway tcp dport 19222 accept
    }
    chain output {
        type filter hook output priority filter; policy drop;
        oifname "lo" accept
        meta nfproto ipv6 drop
        ct state established,related accept
        ip daddr {
            0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8,
            168.63.129.16, 169.254.0.0/16, 172.16.0.0/12,
            192.0.0.0/24, 192.0.2.0/24, 192.88.99.0/24, 192.168.0.0/16,
            198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24, 224.0.0.0/3
        } counter reject
        meta nfproto ipv4 accept
    }
}
EOF_RULES
exec tail -f /dev/null

FROM alpine:3.23
RUN apk add --no-cache nftables iproute2-minimal
COPY firewall.sh /firewall.sh
ENTRYPOINT ["/bin/sh", "/firewall.sh"]

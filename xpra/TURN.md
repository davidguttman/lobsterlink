# TURN for Xpra handoffs

The v2 controller defaults to Rambly. It fetches one hour-long grant from
https://api.rambly.app/turn-credentials per invitation and offers both sides
UDP and TCP on turn.spa.sh:3478 alongside direct ICE. No signing key or DNS
setup on the VPS. If the endpoint fails, automatic mode tries direct only.
Standalone demos default to direct; explicit configuration overrides either.

Use the same protected turn.json location and permissions described below.
Set `{"provider":"direct"}` to disable TURN, or `{"provider":"rambly"}` for
explicit automatic mode. Adding `"relayOnly":true` to the Rambly object
forces both peers through TURN and fails closed. A one-sided forced relay
passed a browser handoff; forcing both through this same relay timed out in
testing. Keep automatic mode for the pilot. No TLS/443 fallback is advertised.

## Optional self-managed coturn

1. Configure a dedicated coturn realm with `use-auth-secret` and
   `static-auth-secret` set to a cryptographically random value (e.g. 32
   random bytes rendered as 64 hex characters). Use that exact **text** on
   both servers. Keep it in private files, never in command lines, browser
   assets, source control or logs. Sync the clocks. Enable UDP and, for
   restrictive firewalls, TURN over TCP/TLS on a reachable port with a
   publicly trusted certificate. Open the relay UDP port range too; set
   external address mapping if behind NAT.
2. Protect the service: disable anonymous access and the management CLI,
   restrict peer destinations (including private, loopback, link-local,
   metadata and multicast addresses for IPv4 and IPv6), enforce equivalent
   egress firewall rules, limit allocations/bandwidth and monitor usage.
   Do not enable loopback peers in production.
3. Under the **relay controller's account** create
   `~/.config/lobsterlink/turn.json` in an owner-only directory (0700).
   Use `umask 077` before creating it and mode 0600. The file must be a
   regular non-symlink owned by that user, at most 4 KiB. **The shared
   browser must be isolated from this account and its files.** Mode 0600
   does not protect against a browser running as the same user, including
   the standalone demo. Use only throwaway secrets for such tests.

   ```json
   {
     "urls": [
       "turn:turn.example.org:3478?transport=udp",
       "turns:turn.example.org:443?transport=tcp"
     ],
     "secret": "REPLACE_WITH_RANDOM_SECRET",
     "relayOnly": false
   }
   ```

   Replace the placeholder (intentionally too short) with 32–256 printable
   non-space ASCII characters. Supply 1–4 URLs (DNS name or IPv4, explicit
   port, optional UDP/TCP transport, no embedded credentials). All URLs must
   accept the same REST secret. `relayOnly` defaults to false: ICE gathers
   relay and direct candidates concurrently; TURN may incur charges even
   if a direct route wins. True requires TURN on both peers.

Each new `relay({ browser, url, password })` reads this file automatically.
Remove it to restore defaults. Invalid configuration blocks new invites;
an explicit test setup callback bypasses the file. To check parsing without
printing credentials, run from the project root:

```sh
node -e "console.log(require('./xpra/turn.cjs').loadTurn() ? 'configured' : 'direct')"
```

## Trust and lifetime

For self-managed coturn, Node mints independent usernames (`expiry:random`) and passwords
(base64 HMAC-SHA1 over the username) for each side. Only the viewer's
temporary grant rides in the private URL fragment, base64url encoded, **not
encrypted**. The viewer removes the fragment before loading Xpra. ICE needs
the grant before the authenticated DataChannel exists. Never log the URL,
enable Playwright traces or share the link publicly. Open only invitations
from trusted senders: they specify which TURN servers the browser contacts.

No REST key goes to either browser. No invitation key or TURN password is
sent via PeerJS signaling. Signaling can observe ICE candidates, interfere
with connectivity or cause allocations, but the existing DTLS fingerprint
proofs still gate Xpra access. The trusted viewer site can read the link.
TURN sees network metadata and encrypted traffic, not plaintext Xpra.

The invitation still expires after five minutes unused. The independent
TURN credentials expire after 30 minutes (self-managed) or one hour (Rambly), not on disconnect.
They are reusable until expiry by anyone who obtains them. There is no
mid-session credential renewal; long handoffs can lose relay connectivity.
Rotate a compromised signing secret on coturn and the controller.

## Verify

- Run `npm run test:run -- test/xpra-rtc.test.js test/xpra-turn.test.js`.
- For a real network check use a disposable self-managed config with `"relayOnly": true`
  and a reachable test TURN service. With Playwright available as in
  [the Xpra instructions](README.md), run
  `NODE_PATH="$deps/node_modules" node test/xpra-turn-smoke.cjs`.
  This uses two Chromium contexts and the production relay config path,
  simulates signaling and Xpra, checks both sides advertise only relay
  candidates, checks signaling for secrets and verifies password delivery
  and fragment removal. It uses real TURN allocations. The normal offline
  `arch rtc-test` deliberately bypasses TURN.
- Test an actual handoff across the intended networks before relying on
  availability. Restore `relayOnly` to false for automatic fallback.

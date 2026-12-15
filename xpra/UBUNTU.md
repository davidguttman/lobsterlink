> To keep your existing OpenClaw browser, use [existing-profile mode](EXISTING.md) instead.

# Ubuntu 24.04 amd64 pilot (opt in)

Use a **fresh disposable, single-tenant Ubuntu Server VM** with systemd,
Universe enabled, sudo, outbound HTTPS, and a private agent home (ideally
0700). Take a snapshot first. Do not use a customer machine. This installer
assumes standard root-controlled /usr/local paths and no existing Xpra,
Chrome, pilot account or repositories. Review the checkout and scripts;
the installation runs as root and adds third-party package sources. By
installing Google Chrome you accept its terms. No OpenClaw configuration,
skill, v1 browser or extension changes are made.

## Isolation and limits

* The agent must be non-root. The installer grants that invoking user only
  the additional sudo command shown below. Do not grant the browser user
  sudo or additional groups. Prefer removing the agent's general admin
  rights after setup. Keep secrets under its private home, not elsewhere
  on the VM. Installation and launch refuse a readable/traversable agent
  home. This does not audit bind mounts, ACLs elsewhere or local services.
* The headed Google Chrome Stable uses its normal Linux sandbox, not the
  Ubuntu chromium snap or a sandbox-disabling switch. Don't weaken AppArmor
  or user namespace policy to fix startup. The viewer can control **every
  tab**, read files accessible to this user (including its own profile),
  start downloads and visit internal addresses. Keep other data, privileged
  sockets, cloud credentials and mounted shares off this VM. Block metadata,
  private networks and unnecessary egress externally before use. Xpra's
  clipboard, command and file-transfer switches are not a security boundary.
* Loopback is shared. Never publish, proxy or tunnel 14500 (Xpra), 19222
  (agent CDP gate) or 19223 (real CDP). Any local process reaching the
  underlying debugger can bypass pause. The agent-side Playwright relay is
  separate and must also be trusted. Use synthetic data and test accounts;
  protect the profile, invitation links, logs and VM snapshots.

## Install and verify

From the reviewed repository root as the actual agent user (not a root
shell), run:

```sh
sudo ./xpra/install-ubuntu --pilot
lobsterlink-v2 start
lobsterlink-v2 status
curl --noproxy '*' -fsS http://127.0.0.1:19222/json/version >/dev/null
ss -ltn | grep -E ':(14500|19222|19223) '
lobsterlink-v2 stop
```

Expect agent mode, three **127.0.0.1** listeners and no listeners after
stop. Stop on any mismatch. Check chrome://sandbox in the headed browser
and confirm the renderer sandbox is active before any human trial. Check
[the pilot procedure](PILOT.md) for handoff, TURN and manual integration.

The installer pins Xpra 6.4.x from the signed Noble repository, masks
xpra-server.socket and xpra-server.service **before** package installation
(the socket otherwise binds port 14500 system-wide), installs Xvfb and
dependencies, and installs Chrome from Google's signed stable repository.
Keys are fingerprint-checked and scoped with signed-by. HTML5 v20, Node
24.24.0 and Playwright 1.64.1 are checksum-verified and private to this
installation; no global npm install. Apply security updates and review
pinned versions before reuse. If verification fails, don't bypass it.

* /usr/local/lib/lobsterlink contains the root-owned xpra and lib runtime,
  node_modules and HTML5 files. /usr/local/bin/lobsterlink-v2 links to
  xpra/control.cjs there. The CLI and relay run as the agent, never root.
* /etc/sudoers.d/lobsterlink-browser permits only
  `sudo -n -u lobsterlink-browser /usr/local/lib/lobsterlink/start-browser`
  with no arguments. The controller supplies stdin; EOF stops the host.
  The launcher clears the environment and fixes all browser settings.
* /var/lib/lobsterlink-browser/profile is persistent under a private 0700
  home for a non-login system user. Stopping does **not** erase cookies.
  No autostart. The host's temporary runtime, X authority and random Xpra
  password are removed on normal exit.
* For isolated developer tests only, direct xpra/host accepts absolute
  LL_CHROME (default /usr/bin/chromium) and LL_PROFILE paths, LL_CDP_PORT
  (default 19223), and LL_STOP_ON_EOF=1. Setting LL_PROFILE opens
  about:blank, enables loopback CDP and disables server idle shutdown.
  Without it the temporary demo has no CDP. Never run direct mode as the
  agent on a machine with secrets.

## Roll back

Prefer restoring the clean VM snapshot. Otherwise stop as the agent, undo
only manual pilot configuration/skill changes per PILOT.md, then from the
same trusted checkout:

```sh
lobsterlink-v2 stop  # skip if not running
sudo ./xpra/uninstall-ubuntu --purge-profile
```

This also handles partial installs after the installation marker was
created. It **deletes the browser profile and account**, launcher, sudo
rule, CLI and private runtime. Review APT's proposed purge before confirming:
it targets pilot Chrome and Xpra packages. It removes the two masks, pilot
APT source, keys and pin file, and Chrome repo defaults. Shared dependencies
and system updates remain; do not blindly autoremove. Check ports again,
remove any separately added TURN configuration, and discard test credentials
and snapshots. A fresh VM is the supported upgrade path.

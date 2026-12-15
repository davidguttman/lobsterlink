> To keep your existing OpenClaw browser, use [existing-profile mode](EXISTING.md) instead.

# LobsterLink v2 — reversible Compose trial

This runs **another browser**, not the extension or the browser OpenClaw
already uses. No migration, DNS changes, inbound firewall openings, host APT
changes, sudo rule, agent skill or Gateway restart required for a manual trial.
Do not run the native Ubuntu installer as well.

Use a trusted single-tenant Linux amd64 test host with current Docker Engine
(28+ for loopback publishing), Docker Compose v2, a standard bridge network,
and support for Chromium's user namespace sandbox. If Docker isn't already
there, installing it is a separate system change. Do not disable AppArmor,
seccomp or Chrome's sandbox to work around a startup failure.

## Try it without installing anything into OpenClaw

Use a reviewed checkout of the xpra-handoff branch. From the repo root:

```sh
cd xpra/container
docker compose config --quiet
docker compose up -d --build --wait
docker compose exec -T browser node xpra/control.cjs status
```

First ensure project name `lobsterlink-v2`, its volume and host port 19222
are unused. Do not reuse another pilot's project. Expect `agent` (the control
port is available, **not** an indication OpenClaw is connected).

Run in a private terminal, never a build log:

```sh
docker compose exec -T browser node xpra/control.cjs share
```

Send the full one-time URL privately to the intended tester. Use synthetic data.
Try a harmless page, type some text, and use **End sharing**. Check status:
it should be `paused`. To invalidate a link or disconnect, run
`docker compose exec -T browser node xpra/control.cjs revoke`. Only after
explicit hand-back run `docker compose exec -T browser node xpra/control.cjs resume`.
Don't restart to bypass a pause: each new start allows agent control.

## Remove

From that same directory and Compose project:

```sh
# Keep the browser profile for another session:
docker compose down
# OR discard the trial, including all logins and downloaded profile data:
docker compose down -v --rmi local
```

The second command removes the project's containers, network, named profile
volume and locally built untagged service images. It does **not** erase the
checkout, shared base images, build cache, backups, link history or any
separately installed Docker software. Don't run a global Docker prune.
Verify the project has no containers, networks or volumes left:

```sh
docker compose ps -a
docker network ls --filter label=com.docker.compose.project=lobsterlink-v2
docker volume ls --filter label=com.docker.compose.project=lobsterlink-v2
```

## Boundaries

- The browser has a dedicated profile volume. No agent home, host browser
  data or Docker socket is mounted. The separate network service sets rules
  inside the project's network namespace, not the host firewall. Public
  internet access is still possible, including public addresses of your own
  services. This is not a VM or a safe place for hostile viewers or real secrets.
- Only the pausable agent gate is published, on host IPv4 loopback port
  19222. Local processes are trusted. Xpra and Chrome's underlying debugger
  stay inside the stack. Never forward those ports. The human controls every
  tab and can access files and services available inside the browser container.
- To test automation later, use **only** the optional named attach-only
  profile in [PILOT.md](PILOT.md). Keep the operator in charge of the Compose
  commands above. The native installer CLI and skill are not installed by
  Compose. Never grant an agent Docker access just to run these commands.
  Remove any manually added profile separately. Leave v1 and the default
  browser unchanged.

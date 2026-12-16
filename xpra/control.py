"""Linux session owner. Private, serialized control; loopback Chrome, gated agent access."""
import asyncio
import fcntl
import http.client
import json
import os
from pathlib import Path
import re
import signal
import socket
import sys

HERE = Path(__file__).resolve().parent
IP = '127.0.0.1'
GATE, BACKEND = 19222, 19223
SHARE_LIMIT = 20 * 60  # includes invitation time; independent of browser timers
LAUNCH = ('sudo', '-n', '-u', 'lobsterlink-browser', '/usr/local/lib/lobsterlink/start-browser')
PIPE = asyncio.subprocess.PIPE


def discovery():
    # Chrome constructs its websocket URLs from the HTTP Host, not the
    # listening port. Verify this contract before passing HTTP/WS unchanged.
    conn = http.client.HTTPConnection(IP, BACKEND, timeout=1)
    try:
        conn.request('GET', '/json/version', headers={'Host': f'{IP}:{GATE}'})
        url = json.loads(conn.getresponse().read(65536))['webSocketDebuggerUrl']
        prefix = f'ws://{IP}:{GATE}/devtools/browser/'
        if not url.startswith(prefix):
            raise ValueError('Unexpected CDP endpoint')
        return url.replace(prefix, f'ws://{IP}:{BACKEND}/devtools/browser/', 1)
    finally:
        conn.close()


async def pump(reader, writer):
    while data := await reader.read(65536):
        writer.write(data)
        await writer.drain()


class Gate:
    def __init__(self, address):
        self.address = address
        self.server = None
        self.connections = set()
        self.blocked = False

    async def open(self):
        self.server = await asyncio.start_server(self.accept, self.address, GATE)

    def accept(self, reader, writer):
        # Never reuse a Gate: late accepts from an old listener stay denied.
        if not self.server:
            writer.transport.abort()
            return
        # Select at accept time: a denied connection can never become a tunnel.
        handler = self.deny if self.blocked else self.forward
        task = asyncio.create_task(handler(reader, writer))
        self.connections.add(task)
        task.add_done_callback(self.connections.discard)
        task.add_done_callback(lambda _: writer.transport.abort())

    async def deny(self, reader, writer):
        # Keep the managed port occupied without exposing any browser state.
        # OpenClaw probes /json/version before trying a local launch. HTTP up
        # but no debugger URL means busy, not a failed launch + cooldown.
        try:
            headers = await asyncio.wait_for(reader.readuntil(b'\r\n\r\n'), 2)
            if headers.startswith((b'GET /json/version HTTP/', b'GET /json/version/ HTTP/')):
                status, body = b'200 OK', b'{"Browser":"LobsterLink sharing"}'
            else:
                status, body = b'503 Service Unavailable', b'{}'
            writer.write(b'HTTP/1.1 ' + status + b'\r\nConnection: close\r\n'
                         b'Cache-Control: no-store\r\nContent-Type: application/json\r\n'
                         b'Content-Length: ' + str(len(body)).encode() + b'\r\n\r\n' + body)
            await writer.drain()
            writer.close()
            await writer.wait_closed()
        except (OSError, asyncio.TimeoutError, asyncio.IncompleteReadError, asyncio.LimitOverrunError):
            pass

    async def block(self):
        self.blocked = True
        active = list(self.connections)
        for task in active:
            task.cancel()
        await asyncio.gather(*active, return_exceptions=True)

    async def forward(self, reader, writer):
        tasks = []
        upstream = None
        try:
            source, upstream = await asyncio.open_connection(IP, BACKEND)
            tasks = [asyncio.create_task(pump(reader, upstream)),
                     asyncio.create_task(pump(source, writer))]
            await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        except OSError:
            pass
        finally:
            writer.transport.abort()
            if upstream:
                upstream.transport.abort()
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)

    async def close(self):
        server, self.server = self.server, None
        if server:
            server.close()
            await self.block()
            await server.wait_closed()


async def spawn(*args):
    return await asyncio.create_subprocess_exec(*args, stdin=PIPE, stdout=PIPE,
                                                stderr=asyncio.subprocess.DEVNULL)


class Session:
    def __init__(self, node, mode):
        self.node, self.user = node, mode in ("--user", "--container")
        self.existing = mode == '--user' and 'LL_EXISTING_GATE' in os.environ
        self.browser_url = None
        self.address = IP
        if mode == "--container":
            # Only the pausable gate crosses the private Docker bridge.
            # The sidecar restricts ingress to the gateway; host publish is loopback.
            if not Path("/.dockerenv").exists():
                raise RuntimeError("Container mode requires Docker")
            self.address = "0.0.0.0"
        self.gate = self.host = self.worker = None
        self.lock = asyncio.Lock()
        self.stopping = asyncio.Event()
        self.finished = asyncio.Event()

    async def start(self):
        # Refuse to attach to an unrelated existing debugger.
        for port in (GATE, BACKEND):
            with socket.socket() as probe:
                probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                probe.bind((self.address if port == GATE else IP, port))
        if self.existing:
            self.gate = Gate(self.address)
            self.gate.blocked = True
            await self.gate.open()
        if self.user:
            if not os.path.isabs(os.environ.get('LL_PROFILE', '')):
                raise ValueError('Need an absolute LL_PROFILE')
            os.environ.update(LL_STOP_ON_EOF="1", LL_CDP_PORT=str(BACKEND))
            self.host = await spawn(HERE / 'host')
        else:
            self.host = await spawn(*LAUNCH)
        url = (await self.host.stdout.readline()).decode().removeprefix('Viewer: ').strip()
        password = (await self.host.stdout.readline()).decode().removeprefix('Password: ').strip()
        if not re.fullmatch(r'http://127\.0\.0\.1:\d{1,5}/', url) or not re.fullmatch('[a-f0-9]{64}', password):
            raise ValueError('Invalid host output')
        self.credentials = json.dumps(dict(url=url, password=password)).encode() + b'\n'
        while self.host.returncode is None:
            try:
                await self.resume()
                return
            except (OSError, http.client.HTTPException):
                await asyncio.sleep(.2)
        raise RuntimeError('Host stopped')

    async def resume(self):
        url = await asyncio.to_thread(discovery)
        if self.existing:
            if self.browser_url and self.browser_url != url:
                raise ValueError('Browser changed during handoff')
            self.browser_url = url
            self.gate.blocked = False
        else:
            gate = Gate(self.address)
            await gate.open()
            self.gate = gate

    async def pause(self):
        if self.existing:
            await self.gate.block()
        elif self.gate:
            await self.gate.close()
            self.gate = None

    async def revoke(self):
        if self.worker:
            self.worker.stdin.close()
            # Only a clean exit confirms Playwright finished closing its browser.
            if await asyncio.wait_for(self.worker.wait(), 15) != 0:
                raise RuntimeError('Relay failed')
            self.worker = None

    async def hand_back(self):
        # Called under lock. Never open CDP alongside an unconfirmed viewer.
        # If clean relay shutdown or endpoint identity cannot be established,
        # retire the whole pilot; normal OpenClaw launch remains configured.
        try:
            await self.revoke()
            await self.resume()
        except Exception:
            self.stopping.set()
            raise

    async def watch_share(self, worker):
        try:
            await asyncio.wait_for(worker.wait(), SHARE_LIMIT)
        except asyncio.TimeoutError:
            pass
        async with self.lock:
            if self.worker is worker and not self.stopping.is_set():
                try:
                    await self.hand_back()
                except Exception:
                    self.stopping.set()

    async def share(self):
        await self.pause()
        self.worker = await spawn(self.node, HERE / 'control.cjs', '_relay')
        self.worker.stdin.write(self.credentials)
        link = (await asyncio.wait_for(self.worker.stdout.readline(), 40)).decode().strip()
        if not re.fullmatch(r'https://[^\s#]+#xpra=[\w-]{1,128}&key=[0-9a-f]{64}(?:&turn=[A-Za-z0-9_-]+)?', link):
            raise ValueError('Relay failed')
        if self.existing:
            self.watcher = asyncio.create_task(self.watch_share(self.worker))
        return link

    async def command(self, cmd):
        if self.stopping.is_set() or self.host.returncode is not None:
            return 'error: session stopped'
        if cmd == 'stop':
            self.stopping.set()
            return 'stopped'
        if self.existing:
            if cmd == 'share':
                if self.worker:
                    return 'error: already sharing'
                try:
                    return await self.share()
                except Exception:
                    await self.hand_back()
                    return 'error: invitation failed; automation restored'
            if cmd == 'revoke' and self.worker:
                await self.hand_back()
            elif cmd == 'resume' and self.worker:
                return 'error: revoke sharing before resume'
            elif cmd not in ('resume', 'revoke', 'status'):
                return 'error: unknown command'
            return 'sharing' if self.worker else 'agent'
        if self.worker and self.worker.returncode is not None:
            if self.worker.returncode:
                return 'error: relay failed; gate closed, stop required'
            self.worker = None
        if cmd == 'share':
            if self.worker:
                return 'error: already sharing'
            return await self.share()
        if cmd == 'revoke':
            await self.pause()
            await self.revoke()
        elif cmd == 'resume':
            if self.worker:
                return 'error: revoke sharing before resume'
            if not self.gate:
                await self.resume()
        elif cmd != 'status':
            return 'error: unknown command'
        return 'agent' if self.gate else 'sharing' if self.worker else 'paused'

    async def client(self, reader, writer):
        try:
            cmd = (await asyncio.wait_for(reader.readline(), 3)).decode().strip()
            async with self.lock:
                try:
                    result = await self.command(cmd)
                except Exception:
                    if self.existing:
                        self.stopping.set()
                        result = 'error: retiring pilot; check status'
                    else:
                        await self.pause()
                        if self.worker:
                            self.worker.stdin.close()
                        result = 'error: operation failed; gate closed, check status'
            if cmd == 'stop':
                await self.finished.wait()
            writer.write((result + '\n').encode())
            await writer.drain()
        finally:
            writer.close()

    async def shutdown(self):
        self.stopping.set()
        async with self.lock:
            if self.gate:
                await self.gate.close()
            try:
                await self.revoke()
            except Exception:
                if self.worker.returncode is None:
                    self.worker.kill()
                    await self.worker.wait()
            if self.host:
                if self.browser_url and self.host.returncode is None:
                    # Close only the browser endpoint pinned at startup, not
                    # whatever is listening on the port during shutdown.
                    closer = await spawn(self.node, HERE / 'control.cjs', '_close')
                    await closer.communicate(self.browser_url.encode())
                    try:
                        await asyncio.wait_for(self.host.wait(), 10)
                    except asyncio.TimeoutError:
                        pass
                self.host.stdin.close()
                await self.host.wait()


async def serve(directory, node, mode):
    os.umask(0o077)
    root = Path(directory)
    root.mkdir(mode=0o700, exist_ok=True)
    info = root.lstat()
    if info.st_uid != os.getuid() or info.st_mode != 0o40700:
        raise PermissionError('Insecure runtime directory')
    # One owner even during startup and shutdown; only it may remove stale IPC.
    lock = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    path = root / 'control.sock'
    path.unlink(missing_ok=True)
    session = Session(node, mode)
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        asyncio.get_running_loop().add_signal_handler(sig, session.stopping.set)
    server = None
    try:
        await asyncio.wait_for(session.start(), 45)
        server = await asyncio.start_unix_server(session.client, path, limit=64)
        path.chmod(0o600)
        print('agent', flush=True)
        os.dup2(2, 1)  # EOF acknowledges startup to the CLI
        await asyncio.wait([asyncio.create_task(session.host.wait()),
                            asyncio.create_task(session.stopping.wait())],
                           return_when=asyncio.FIRST_COMPLETED)
    finally:
        if server:
            server.close()
        path.unlink(missing_ok=True)
        await session.shutdown()
        os.close(lock)
        session.finished.set()
        if server:
            await server.wait_closed()


if __name__ == '__main__':
    try:
        if sys.argv[-1] == '--user' and 'LL_EXISTING_GATE' in os.environ:
            GATE = int(os.environ['LL_EXISTING_GATE'])
            if not 1024 <= GATE <= 65535 or GATE == BACKEND:
                raise ValueError('Invalid agent port')
        asyncio.run(serve(*sys.argv[1:]))
    except Exception:
        print('error: start failed; check status, launcher, profile and CDP ports')
        sys.exit(1)

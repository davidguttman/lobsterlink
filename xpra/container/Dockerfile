# Build from the repository root. The matching .dockerignore is an allowlist.
FROM ubuntu:24.04
WORKDIR /app
COPY xpra/container/install /app/install
RUN bash /app/install

COPY lib/peerjs.min.js lib/
COPY xpra/control.py xpra/control.cjs xpra/relay.cjs xpra/rtc.js xpra/turn.cjs xpra/
COPY --chmod=755 xpra/host xpra/
COPY --chmod=755 xpra/container/start /app/start

ENV HOME=/tmp/home LANG=C.UTF-8 LL_PROFILE=/data/profile \
    LL_CHROME=/usr/bin/google-chrome-stable XPRA_HTML=/app/xpra-html5-20/html5
USER 1000:1000
RUN node -e "require('playwright');require('./xpra/turn.cjs')" && test -r "$XPRA_HTML/index.html"
ENTRYPOINT ["/app/start"]

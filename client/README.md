# LobsterLink public web client

This directory is a plain static site that hosts the LobsterLink viewer as a public web page.
It serves a hosted viewer entrypoint over HTTPS so anyone with a peer ID can connect to a
running LobsterLink host without installing the extension.

## Files

- `viewer.js` — shared viewer logic used by both the extension and hosted client
- `viewer/index.html` — hosted viewer entrypoint with page metadata and the query-to-hash redirect
- `lib/peerjs.min.js` — PeerJS client library

## Serving

Everything in this directory is plain static content. There is no build step and no
server-side code. Point any static file server or static hosting provider at this
directory and serve its contents as-is.

For quick local preview you can use anything that serves a directory, for example:

```bash
python3 -m http.server --directory client 8000
```

## Usage

Open the deployed URL and paste a host peer ID, or pass it in the URL fragment:

```
https://lobsterl.ink/#host=<host-peer-id>
```

The page connects to the LobsterLink host over WebRTC via PeerJS and renders the shared
tab with remote input forwarded back.

## Touch controls

Use one finger to tap, press and hold, or drag. Use two fingers to scroll.
Lift all fingers before starting another pointer gesture. Interrupted holds are
released without a click when the viewer loses focus or the gesture is canceled.

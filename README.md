<div align="center">

<img src="public/icon-192.png" width="96" height="96" alt="Phone Speakers logo">

# Phone Speakers

**Your phones are now your PC's speakers.**

No speakers on your computer? Stream its sound to one or more phones over your Wi-Fi —
right in the browser, nothing to install.

### [▶ Try it at speakers.surovytobias.com](https://speakers.surovytobias.com)

English · Slovenčina · Čeština · Deutsch

Made by [Tobias Surový](https://www.surovytobias.com)

</div>

![Landing page](docs/screenshots/landing-desktop-en.png)

## Why

Desktop PCs often have no speakers, but everyone has a phone in their pocket. Phone Speakers
turns any phone into a wireless speaker for your computer, so you can watch a film or play
music without buying anything or installing an app.

## Features

- **No app, no install** — the PC and the phones just open a web page.
- **Multiple phones** — connect up to 16 phones to one PC.
- **Left / right stereo** — put one phone on the left and one on the right.
- **Peer-to-peer over your Wi-Fi** — audio goes straight from the PC to the phones and never
  passes through a server.
- **High-quality audio** — stereo Opus at up to 256 kbps.
- **Join with a QR code** — scan it with the phone camera, done.
- **Four languages** — English, Slovak, Czech and German.
- **Free and open source** — MIT licensed, runs on Cloudflare's free tier.

## How to use it

1. **On the PC** open [speakers.surovytobias.com](https://speakers.surovytobias.com) in
   **Chrome or Edge**, choose *This is my PC* and create a room.
2. **On each phone** scan the QR code (or type the 4-letter room code), pick *Both*, *Left*
   or *Right* and tap *Connect & play*.
3. **On the PC** click *Start sharing sound*. In the browser dialog choose **Entire screen**
   and turn on **Also share system audio**.

Now play anything on the PC — the sound comes out of the phones.

| PC | Phone |
|---|---|
| ![Host page](docs/screenshots/host-desktop-en-room.png) | ![Phone page](docs/screenshots/join-mobile-en-player.png) |

### Requirements

- **Chrome or Edge** on a desktop (Windows, macOS or Linux). Firefox and Safari cannot share
  system audio from a web page.
- The PC needs **at least one audio output device** in its sound settings — a monitor's
  HDMI/DisplayPort audio is enough, even if the monitor has no speakers. Don't mute the PC.
- PC and phones on the **same Wi-Fi**.
- Keep the phone's **screen on** and the browser open.

### Known limitations

- Phones are not sample-accurately synchronised yet, so several phones (especially a
  left/right pair) may sound slightly smeared. Precise sync is the next milestone.
- There is a small delay (roughly 0.1–0.2 s) between the picture and the sound.
- Netflix and other DRM-protected players may block audio capture.

## How it works

```
 PC browser (Chrome/Edge)                         Phone browsers
 getDisplayMedia → system audio ──WebRTC (Opus)──► <audio> + Web Audio (L / R / both)
          │                       peer-to-peer             │
          └────── WebSocket signaling (room code) ─────────┘
                  Cloudflare Worker + Durable Object
```

- The **PC page** captures system audio with `getDisplayMedia`, then opens one WebRTC peer
  connection per phone and sends a stereo Opus track.
- The **phone page** plays the track through Web Audio (to pick the left or right channel)
  and an `<audio>` element (so the iPhone silent switch doesn't mute it).
- A **Cloudflare Worker** serves the static site, and a **Durable Object** per room relays
  only the short WebRTC handshake. See [`docs/protocol.md`](docs/protocol.md).

## Development

```sh
npm install
npm run dev         # http://localhost:8787
npm test            # unit, i18n, front-end and Worker/Durable Object tests
npm run typecheck
```

Phones need HTTPS to test against your machine; use `npx wrangler dev --tunnel` or a
preview deployment.

### Deploy your own

```sh
npx wrangler login
npm run deploy
```

Change the `routes` entry in `wrangler.jsonc` to your own domain (or remove it to use a
`*.workers.dev` URL). Everything fits in Cloudflare's free plan.

### Adding a language

Copy `public/js/locales/en.js`, translate it, and register it in `public/js/i18n.js`. The
tests check that every key and placeholder is present.

## License

[MIT](LICENSE) © [Tobias Surový](https://www.surovytobias.com)

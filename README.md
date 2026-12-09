# phone-speakers

Turn phones into wireless speakers for a PC that has none — using nothing but a website.

Live at **https://speakers.surovytobias.com** (once deployed).

## How it works

1. On the PC, open the site in **Chrome or Edge**, choose *Som počítač*, create a room and
   click *Spustiť zdieľanie zvuku*. In the picker choose **Entire screen** and tick
   **Also share system audio**.
2. On each phone, scan the QR code (or open the site and type the 4-letter room code),
   pick *Oba / Ľavý / Pravý* and tap *Pripojiť a prehrávať*.

Audio travels peer-to-peer over WebRTC across your Wi-Fi. Cloudflare only hosts the page
and relays the short connection handshake (see [`docs/protocol.md`](docs/protocol.md)).

**Requirements**

- The PC needs at least one active Windows playback device (a monitor's HDMI/DisplayPort
  audio is enough, even without speakers). Do not mute Windows.
- PC and phones on the same Wi-Fi. Keep the phone screen on and the browser open.
- Firefox cannot capture system audio.

This is the MVP: phones are not sample-accurately synchronised yet, so a left/right pair
may sound slightly smeared. See the research report in `reports/` (PR #1) for the plan.

## Development

```sh
npm install
npm run dev         # wrangler dev on http://localhost:8787
npm test            # unit tests + Worker/Durable Object tests
npm run typecheck
```

Testing on a phone needs HTTPS; use a preview deployment or `npx wrangler dev --tunnel`.

## Deploy

```sh
npx wrangler login  # once
npm run deploy      # creates speakers.surovytobias.com as a Worker custom domain
```

Alternatively connect the GitHub repo in the Cloudflare dashboard (Workers → Builds) to
deploy on every push to `main`.

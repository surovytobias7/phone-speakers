# Phone Speakers

Web app that plays a computer's sound on phones over Wi-Fi. Plain HTML, CSS and JavaScript in `public/`, a Cloudflare Worker with one Durable Object per room in `src/`.

Read before changing behaviour or looks: [docs/PRODUCT.md](docs/PRODUCT.md), [docs/DESIGN.md](docs/DESIGN.md), [docs/SECURITY.md](docs/SECURITY.md). The connection between PC, phone and server is defined in [docs/protocol.md](docs/protocol.md); change it together with the code.

## Commands

```bash
npm ci
npm run dev         # http://localhost:8787
npm test            # unit, languages, front end, Worker and Durable Object
npm run typecheck
```

## Rules

- Before calling a change done, follow [.claude/skills/verify/SKILL.md](.claude/skills/verify/SKILL.md) and say what you saw.
- Never run `npm run deploy` unless the owner asks for it. It publishes to speakers.surovytobias.com.
- Every text exists in English, Slovak, Czech and German (`public/js/locales/`). Change all four.
- The site has no build step and no front-end packages; the only library is the QR generator copied into `public/vendor/`. Keep it that way.
- Stay within Cloudflare's free plan.

# Security

Found a problem? Open an issue without the details of how to misuse it. How the protections work is described in [protocol.md](protocol.md).

## What to protect

- **The sound of the PC.** It goes straight from the PC to the phones over WebRTC. The server only passes the connection messages on and must never receive or store audio.
- **Control of a room.** Only the holder of the host token may act as the PC. The server stores just the hash of the token. Never log the token or put it into a link for the phones.
- **Rooms against guessing.** Codes are short so that people can type them. The limits per IP address and the short life of a room make up for it; do not weaken them without a replacement.
- **The page itself.** The content policy in `public/_headers` allows only our own scripts. Phone names and messages from others are shown as text, never as HTML.
- **The free plan.** Message size, number of phones and requests are limited so that one visitor cannot use it up.

## What is not a concern

- Somebody with the code joining and listening. The code is the invitation, and the PC shows every phone in the list.
- PC and phones seeing each other's network address. A direct connection needs it.
- Development servers on a private network being an allowed origin. The API gives nothing away without a code or a token.

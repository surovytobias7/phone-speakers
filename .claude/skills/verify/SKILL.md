---
name: verify
description: Check a change to Phone Speakers by running the PC page and a phone page against the local server and trying to break the connection. Use before committing or shipping any change to what the app does or how it looks, but not for docs or tests alone.
---

# Verify Phone Speakers

1. Run `npm test` and `npm run typecheck`. Stop and report if either fails.
2. Start `npm run dev -- --port 8790` in the background and wait for `http://localhost:8790`. If the port is taken, use another one. Never run `npm run deploy`.
3. Open two pages in a real browser with the browser tool you have (T3 preview, or Playwright with the installed Chrome or Edge). Check the console of both for errors.
   - PC: `/host.html`, create a room. A 4-character code and a QR code appear.
   - Phone: `/join.html` at 390 px width, enter the code and connect. The PC page now counts one phone.
4. Try to break it:
   - a code that does not exist, a code that is too short, lower-case letters in the code;
   - reload the phone page and join again: the PC page still counts one phone, not two;
   - reload the PC page: it returns to the same room;
   - close the phone page: within about 20 seconds the PC page counts zero;
   - 320 px width in German: nothing scrolls sideways.
5. Sound needs a person: the browser asks which screen to share, and only an ear can judge the result. If the change touches capture, WebRTC or playback, ask the owner to test with a real PC and phone, and say clearly that you did not test the sound.
6. Stop the server. Say what you ran, what you saw and what you did not check. If it did not start, give the error.

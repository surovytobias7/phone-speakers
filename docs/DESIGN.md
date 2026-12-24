# Design

The source of truth is the token section at the top of `public/css/style.css`. This page says how to use it.

## Look

Dark by default, with a light theme that follows the system. Violet is the brand colour, teal a small accent. System fonts only, no assets from other sites.

- Use the existing variables. A new colour needs a value for both themes.
- Green, yellow, red and blue mean ok, warning, error and information. Never use them as decoration, and always write the state in words too.

## Behaviour

- One main action per step. The PC page is a path of numbered steps, the phone page is one big button.
- Tap targets on the phone use `--tap` (52 px). People hold the phone in one hand.
- Works from 320 px width without sideways scrolling, also in German, which has the longest texts.
- Keyboard focus is always visible.
- Motion only explains a change of state, and respects `prefers-reduced-motion`.

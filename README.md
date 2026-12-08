# Crossfire

A 4-player co-op PvE chess experiment. A green knight, yellow bishop, blue rook and red king
start on the four center squares. White pieces pour in from the left edge and black pieces
from the right, growing more numerous and more valuable each round. Keep the red king alive.

## Play

Hosted on GitHub Pages (deployed from `main` by `.github/workflows/pages.yml`).

Locally, any static server works (ES modules don't load from `file://`):

```sh
python3 -m http.server 8000   # then open http://localhost:8000
```

Add `?seed=123` to the URL to replay a specific game.

## Rules (current prototype)

- Turn order: green, yellow, blue, red. Each player moves their one piece with normal chess moves.
  No check rules, and colored pieces can't capture each other.
- After red, every white and black piece moves at the same time, then new pieces spawn.
- Enemies take the most valuable piece they can reach. They take the other army freely, but only
  take a colored piece if no other colored piece defends it.
- Otherwise pawns push forward and other pieces close in on the nearest colored piece.
- The game ends when the red king is captured. Other captured players sit out.
- Score: rounds survived, plus enemy captures and their total value.

## Tuning

All balance numbers live in [`js/config.js`](js/config.js): starting squares, piece values,
spawn rate curve, which piece types unlock when, pawn promotion, and the protected-capture rule.

## Code

- `js/engine.js`: rules, enemy AI, simultaneous move resolution, spawning (no DOM).
- `js/ui.js`: board rendering and input.
- `test/`: `npm test` (Node 20+, no dependencies).

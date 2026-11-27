# gd-play-core

How GD tools play games on a phone with Claude. Shared by GD QA Autopilot, GD Game Probe and GD Analytics Autopilot,
so a play fix or a new rule is made once, here, and every tool gets it.

## What is in it

| File | What |
|---|---|
| `src/android.js` | Android phone control over adb: tap, swipe, hold, drag paths (with fling), steer, freeze, screenshots |
| `src/shot.js` | Screenshots: PNG and JPEG, small copies with the grid, change detection, contact sheets, colour follow |
| `src/moves.js` | Play moves: `try`, drag batches that follow a moving object, drag arguments, wait until the screen settles |
| `src/gametypes.js` | Kinds of game (level, mini games, makeover, simulation, runner, idle, hit / ragdoll) and how to play each |
| `src/rules.js` | The play rules in every play prompt: dragging and throwing, learn the game first, learning the controls |
| `src/memory.js` | What the tools remember per game, shared by all tools on a computer (`~/.gd-tools/game-memory/`). Code only: game notes ship in each tool's zip (`game-memory/`), never in this public repo |

Not in it yet: iPhone control (each tool still has its own `ios.js`), and the command line of `act.js`.

## How the tools get updates

Push to `main`. Each tool checks this repo when it starts and before each test (at most every 10 minutes), downloads
the new version into `~/.gd-tools/play-core/<commit>/` and uses it from the next test on. No login: the repo is public.
A version that does not load is not used. Offline, or before the first download, a tool uses the copy bundled with it
(`core-bundled/`).

Rules for a push:
- Keep the exports the tools use. Add new ones freely; a tool uses a new export only after its next release.
- `core.json` `api`: raise it only for a change the tools cannot take (a removed or changed export). Tools built for
  the old number keep using their last good version until they are updated.
- No secrets here: this repo is public.

## Putting it into a tool

Each tool has a `play-core.json` (its name and which of its files are thin re-exports of the core). After changing
the core, bundle it into the tools for their next release:

    node ../gd-play-core/tool/sync.mjs ../gd-qa-autopilot
    node ../gd-play-core/tool/sync.mjs ../gd-game-probe
    node ../gd-play-core/tool/sync.mjs ../gd-analytics-autopilot

Node.js 20+, ES modules, no dependencies.

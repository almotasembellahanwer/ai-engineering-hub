# Office design

A bright, warm, top-down pixel-art office over the hub's own data. Words follow `../GLOSSARY.md`: Office, Room, Desk, Agent, Engine.

Tokens are CSS custom properties on `:root` in `public/styles.css`. Light is the base; `prefers-color-scheme: dark` redefines the colours as the same office in the evening.

## Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#d9c49a` | `#191216` | page |
| `--surface` | `#fff6df` | `#2b2127` | panel, signs, name tags, cards, dialogs |
| `--surface-2` | `#f6e7c4` | `#372a31` | top bar, tab strip, bottom bar, button bevel |
| `--line`, `--edge` | `#b89a72`, `#4a3128` | `#5d4a52`, `#0d0809` | inner borders, chunky outlines |
| `--ink`, `--muted`, `--faint` | `#33231c`, `#664f3f`, `#9a846c` | `#f6e9d6`, `#c3ad9c`, `#8d7a74` | text, secondary text, empty marks |
| `--primary`, `--primary-soft` | `#12665a` | `#59d3bd` | selection, pressed switches, done runs |
| `--accent`, `--accent-soft` | `#8f4500` | `#f4ad45` | unsaved changes, waiting runs, active star, engine badge |
| `--on-color` | `#ffffff` | `#1a1014` | text on primary or accent |
| `--danger` | `#a3261a` | `#ff9a8c` | delete, errors, failed runs |
| `--floor`, `--floor-tile`, `--grout` | `#e9d3a4`, `#e1c892`, `#d3b77f` | `#362b2c`, `#3d3132`, `#2c2324` | corridor tiles, doorways |
| `--room-floor`, `--room-tile`, `--rug` | warm cream, translucent teal | brown, translucent teal | room tiles, cycle rugs |
| `--wall`, `--wall-top` | `#9c6b55`, `#c99a7a` | `#6f4b46`, `#94685c` | room walls |
| `--glass`, `--glass-shine` | `#a9dcf2`, `#e6f7fd` | `#33506e`, `#587a9a` | windows |
| `--desk-top`, `--desk-front`, `--desk-leg`, `--chair`, `--keyboard`, `--monitor`, `--screen`, `--mug` | see `styles.css` | see `styles.css` | desk parts |
| `--backdrop`, `--shadow` | translucent | translucent | dialog backdrop, hard drop shadows |

## Shape and type

| Token | Value |
|---|---|
| `--radius` | `2px` |
| `--pixel` | `3px`, chunky outlines |
| `--wall-width` | `10px` |
| `--panel` | `25rem` |
| `--space-1`, `-2`, `-3`, `-4`, `-6` | 0.25, 0.5, 0.75, 1, 1.5 rem |
| `--display` | Pixelify Sans: buttons, tabs, room names, roles |
| `--body` | Geist |
| `--mono` | Geist Mono: states, times, paths, badges |

Buttons have a thick outline, a bevel and a hard shadow, and sink when pressed.

## Layout

- Top bar: brand, Office hours switch, Runner, Open PRs, Apply setup. A strip under it holds the status line, the Runner notice and the schedule note.
- Centre: the Office, seen from above. One walled Room per system with windows, a doorway, a name sign with its schedule state, a rug per cycle holding its Desks, and two pieces of furniture. The active system's sign carries a star.
- Right panel: the selected system, with tabs Runs, Schedule, Repos, Cycles, Skills, Hours. Cycles, Skills and Hours are shared by every system and say so.
- Bottom bar: one card per system (name, schedule state, last run) and New system.

Rooms fill the Office in as many columns of at least 31rem as fit, and the Office scrolls. Cycles with one or two roles share a row above the larger ones. At 900px wide or 560px high and below, the page stacks as top bar, Office, panel, cards, and the Office scrolls both ways inside 70% of the screen height.

Selecting a Room or a card changes only what the panel shows. The active system changes with the button in the Repos tab and is saved by Apply setup.

## Keyboard

Each Room's sign and each card is a button; the selected one is `aria-pressed`. The tabs follow the ARIA tabs pattern: one tab stop, arrow keys, Home and End.

## Art

Original, drawn in code, with no image files or tilesets. Characters and furniture are SVG rectangles from `public/office.js`; walls, windows, doorways and tiles are CSS. A character sits on a chair behind a desk on a 20 by 21 grid. A look is skin, hair colour, hair style, shirt and accessory. Each role of each cycle has its own look in `roleLooks`; a role without an entry gets one derived from its cycle and name. A look is the same in every Room. Furniture is `props` (plant, shelf, cooler, printer), placed by `roomProps`.

The only motion is the waiting-desk wave: a character whose agent has an open question or approval waves. With `prefers-reduced-motion: reduce` the wave is replaced by a dashed accent outline around the character. Everything else sits still.

## Engine

The badge reads the `engine` constant in `public/office.js`; each desk carries it as its `engine` field.

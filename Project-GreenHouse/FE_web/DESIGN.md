# Design

Recorded from the finished web app (`src/styles.css` is the source of truth for values). Product context: `PRODUCT.md`.

## Scene
A lit classroom: a laptop, often on a projector, and phones beside the greenhouse. Light theme only.

## Colour
| Token | Value | Used for |
|---|---|---|
| `--pine`, `--pine-2` | `#17352b`, `#24503f` | navigation, main buttons, chosen options |
| `--plane`, `--surface`, `--sunk` | `#eaf0ed`, `#ffffff`, `#f3f7f5` | page, cards, quiet areas inside cards |
| `--ink`, `--ink-2` | `#14231d`, `#4c5c55` | text, secondary text |
| `--temperature`, `--humidity`, `--light` | `#d9541e`, `#1f6fd0`, `#b87700` | one meaning each, in tiles, charts and icons |
| `--ok`, `--warn`, `--bad` | `#0c6b3d`, `#8a5300`, `#b3261e` | state, always with an icon and words |

Red is kept for stopping, deleting and failure.

## Type
Be Vietnam Pro, served by our own server (no internet on the hotspot). Page title 1.625rem/700, card title 1.125rem/600, body 1rem/1.55. Temperature shows one decimal, humidity a whole number: the DHT11 gives no more.

## Layout
- Computer: fixed side menu, top bar with connection, clock and **Dừng tất cả**.
- Phone: bottom menu of five, the same top bar. Tables become labelled lists; nothing scrolls sideways except the log tabs.
- Main controls are 44 px high; small card buttons (Sửa, Xóa, Tải lại) about 36 px, above the 24 px of WCAG 2.2 AA.

## Behaviour
- Only state confirmed by the greenhouse is shown as true; the 3D model follows the same rule.
- Every command gets one popup that moves from "đang gửi" to its outcome, with the reason when refused.
- Stale or missing data says so and is a gap in charts, never a zero.
- Two charts, never two scales on one chart. Charts can be read with the arrow keys.
- Deleting asks first, with focus on the safe answer.
- Motion is short and stops under `prefers-reduced-motion`.

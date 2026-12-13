# DESIGN.md: Fairmark visual system

Read this before changing any UI. `src/app/globals.css` holds the tokens; the signed-in skin is `src/app/(app)/portal-skin.css`.

## The look: joyful, warm and confident ("dopamine", not chaos)

- **Emerald leads.** It is the brand, the main action, links, focus and live states.
- **A joy palette supports it:** sun, coral, sky, pink and lilac. They appear as **broad colour fields** (stat tiles, page headers, rule cards, exam cards), never as thin decoration everywhere. Warm and cool colours sit side by side on purpose.
- **Warm paper, not white.** The light theme sits on `#F7F3EA`; cards stay white so they lift off it. Dark theme is near-black with tinted fields.
- **Sticker accents.** Key surfaces (dashboard hero, result card, primary buttons, active nav chip, date chips) get an ink outline and a hard offset shadow in light mode (`--pop-shadow`); in dark mode the same tokens give soft depth instead.
- **Custom illustrations, never emoji.** `src/components/fun/stickers.tsx`: trophy, rocket, sprout, mountain climb, paper plane, hourglass, backpack, clipboard, shield, sparkles and a squiggle. Rounded shapes, flat palette fills, one ink outline, no greys (Duolingo-style shape language).
- **Celebrate at reward moments only:** a strong result, a submitted exam. Confetti (`fun/confetti.tsx`) plays once and never with reduced motion. While a candidate is answering, the exam stays calm: colour, but no motion.
- **Kind words.** Results speak like a friendly coach (`fun/result-mood.tsx`): celebrate ≥ 75 %, congratulate a pass (≥ 50 %), and below the pass mark say it is okay, most people don't get it first time, and give three concrete next steps. Never shame, never joke about a low score.

## Tokens

| Token | Light | Dark | Use |
|---|---|---|---|
| `background` | `#F7F3EA` | `#08090A` | page canvas (warm paper) |
| `surface` / `surface-2` | `#FFFFFF` / `#F2EDE2` | `#0F1011` / `#16171A` | cards / wells, table heads |
| `foreground`, `ink` | `#14161A` | `#F7F8F8` | text; `ink` and `sticker-line` draw outlines and hard shadows |
| `primary` = `brand` | `#047857` | `#34D399` | lead colour |
| `mint` `sun` `coral` `sky` `pink` `lilac` | bright fills | brighter fills | chips, icons, rings, badges |
| `*-soft` | pastels | deep tints | colour fields behind content |
| `*-ink` | dark shade | light shade | readable text/icons on the matching `-soft` (AA) |
| `pop-shadow`, `pop-shadow-sm` | `4px 4px 0 ink` / `2px 2px 0 ink` | soft shadows | sticker depth |
| `hero-bg` / `hero-fg` | `#0D6B4C` / white | `#0E2A20` / near-white | dashboard hero and sign-in panel |

On the homepage, every section uses the same pieces as the hero: `.sticker-card` (22 px radius, ink outline, hard shadow; soft in dark) for demo cards and tiles, `.sticker-chip` for pills and buttons, `.tone-field` for a pastel colour field behind a group, numbered facts (01, 02, 03) instead of checkmark lists, and diagram stops drawn like the journey's (mint field, the takeaway as a filled sticker, the "never" in coral). No frosted glass, hairline lists or red slashes on grey.

Use the helper classes `.tone-mint`, `.tone-sun`, `.tone-coral`, `.tone-sky`, `.tone-pink`, `.tone-lilac`: each sets `--tone`, `--tone-soft` and `--tone-ink`, so one component can be recoloured by class. Text on a bright fill is always `#14161A`.

## Type

- **Poppins** for UI and display. Big moments go bold: dashboard greetings 700 at up to 54 px with −0.04em tracking, stat numbers 700 at 40 px. Body 14–15 px.
- **Source Serif 4** for reading content (question prompts, instructions). **IBM Plex Mono** for codes and keys.
- Short uppercase eyebrows are welcome above hero and result headlines. `tabular-nums` for timers, counts and scores.

## Shapes and layout

- Radii: cards 22 px, heroes 24–28 px, chips 10–14 px, pills fully round.
- Dashboards are a **bento**: hero field, a row of four colour stat tiles, then a list column and a side column.
- Lists of exams are **cards with a tear-off date chip**, not plain tables. Data-dense views (users, audit, grading) keep tables, with a tinted head and row hover.
- The side rail is collapsible (`fm-nav` cookie, read on the server so there is no flash). Each item has its own colour chip; the current item becomes a filled sticker chip.

## Motion

- 150–250 ms ease-out on hover/press; springy overshoot on chips and stickers (`cubic-bezier(.3,1.6,.5,1)`).
- Stickers gently bob in heroes; result stickers pop in; the score ring fills on load; the 3-2-1 exam countdown pops in coral → sun → mint.
- Everything respects `prefers-reduced-motion` and the account's `.reduce-motion` class.

## Never

Emoji as icons, grey illustrations, colour as the only signal (status always has a word), motion during answering, confetti for anything but a real reward, purple-to-blue gradient washes, low-contrast text on bright fills, shaming copy, invented customers or stats (sample data is labelled as sample).

# Opal design spec (8.1)

Opal is a family app people open many times a day. It should feel like a well-made paper planner, not a tech demo.

## References
- **Things 3 / Apple Calendar:** calm, dense lists, a clear hierarchy, colour only where it means something.
- **Editorial print (newspaper weekend sections):** a serif display face for headings, a quiet sans for reading.

## Palette ("Paper")
| Role | Light | Night |
|---|---|---|
| Page | `#f4f1ea` warm paper | `#141413` |
| Surface (cards) | `#fffdf8` | `#1d1c1a` |
| Sunk (inputs, wells) | `#ece7dd` | `#252321` |
| Hairline | `rgba(27,26,23,.10)` | `rgba(255,255,255,.08)` |
| Ink | `#1b1a17` | `#f1ede6` |
| Muted text | `#6d675d` | `#a29b90` |
| Dark panels (sidebar, hero, tab bar) | `#1b1a17` | `#0f0f0e` |
| **Accent (actions only)** | `#1e6b4c` forest | `#7fcfa6` |
| Danger / SOS | `#c2392f` | `#ff8a80` |

Families can pick another accent (forest, clay, ink, teal, rose). None of them are purple.

Person colours (calendar, filters) are muted earth tones, used as small dots and left bars, never as fills behind text.

## Type
- **Headings:** Fraunces (serif), weight 600, slight negative tracking.
- **Body and UI:** Instrument Sans, 14px base, 1.5 line height.
- Numbers in stats use tabular figures.

## Elevation: one rule
- In-page layers (cards, wells, chips) are separated by a **1px hairline**. No drop shadows on them.
- Only things that float above the page get a shadow: sheets, the search palette, toasts, the update bar.
- No neumorphism, no glassmorphism except the phone top bar's plain blur, no glows.

## Colour roles
- The accent colour is for things you can press: primary buttons, links, the selected tab, today's date.
- Badges, counts and tags are ink on sunk, never the accent.
- Red is only for SOS, danger and "over the limit".

## Icons
- One line-icon set (24px grid, 1.8 stroke, round caps), in `I` in opal.js.
- No decorative emoji in the interface. Emoji only appear where people chose them: their avatar emoji, a place's emoji, a message.

## Layout
- Desktop: a 220px dark sidebar plus content up to 1080px.
- Phones: a sticky top bar, a flush bottom tab bar, bottom sheets.
- Avoid rows of three identical cards. Prefer lists, numbered steps, tables and asymmetric grids.
- Nothing may squish: buttons in action rows wrap instead of shrinking, and text truncates with an ellipsis rather than overflowing.

## Copy
- Plain, warm, specific. Say what happens: "Your family gets an alert", not "Transform your family's safety".
- Never invent numbers, testimonials or claims.

## Banned
Purple or indigo gradients, gradient text, glowing buttons, 3D blobs, glassmorphism, Inter or system-default UI fonts, heavy shadows stacked with borders and tints, emoji used as icons.

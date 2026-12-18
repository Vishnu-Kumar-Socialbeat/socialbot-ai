# SocialBot AI — Design system (from PRD §3)

Direction: calm, precise B2B product UI. White canvas, ink text, one blue action colour, violet reserved for AI moments. Real product surfaces (chat, inbox, lead table) are the illustrations; no stock art, no fake logos or testimonials.

## Colour roles

| Token                                                          | Light                       | Dark          | Role                            |
| -------------------------------------------------------------- | --------------------------- | ------------- | ------------------------------- |
| `--bg`                                                         | #FFFFFF                     | #0B1020       | page                            |
| `--bg-soft`                                                    | #F6F7FB                     | #11172B       | section bands, cards on white   |
| `--ink`                                                        | #0B1020                     | #F4F6FB       | primary text                    |
| `--ink-2`                                                      | #3B4256                     | #B7BED0       | body text                       |
| `--ink-3`                                                      | #6B7385                     | #8A92A6       | meta, captions (≥4.5:1 on bg)   |
| `--line`                                                       | #E6E8F0                     | #232B45       | borders                         |
| `--blue`                                                       | #2563EB                     | #5B8CFF       | primary action, links, focus    |
| `--violet`                                                     | #7C3AED                     | #A78BFA       | AI-generated content, AI badges |
| `--success` / `--warn` / `--danger`                            | #059669 / #B45309 / #DC2626 | lighter tints | status                          |
| Contrast: blue on white 5.2:1; ink-3 on white 4.8:1 (AA body). |

## Type

Geist Sans (self-hosted via `geist` package, no third-party font request); Geist Mono for code/snippets.
Scale (rem): 0.75 / 0.875 / 1 / 1.125 / 1.25 / 1.5 / 2 / 2.75 / 3.5 (hero, clamp on mobile). Tracking −0.02em for ≥1.5rem. Body line-height 1.6, headings 1.1–1.2. Max text measure 68ch.

## Space, radius, shadow

4px base; section padding 96px desktop / 64px mobile. Radius: 8 (inputs), 12 (buttons/cards), 20 (feature panels), full (pills). Shadows: `0 1px 2px rgb(11 16 32 / .06)`, panel `0 12px 40px -12px rgb(11 16 32 / .18)`.

## Motion

150–250ms ease-out for UI; hero sequence loops at ~1 step / 1.6s. `prefers-reduced-motion: reduce` → no loops, final state shown, transitions ≤ 1ms.

## Components

Button (primary blue / secondary outline / ghost), Badge (AI violet, status), Card, Tabs (workflow), Input with inline error, Table (lead dashboard), Code block with copy button, Chat bubble (visitor ink-on-soft, AI violet-tinted with "AI" label, agent blue-tinted).

## Breakpoints

320 / 375 / 430 / 768 / 1024 / 1440+. No horizontal overflow at 320. Touch targets ≥ 44px.

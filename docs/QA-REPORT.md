# QA Report - Emberfall Chronicles

Environment: vite dev (5180) and an admin preview build (5181), 390x844 viewport.
Screenshots are in `docs/screens/`.

## Tested (pass unless noted)
- Register, guest, login, logout, wrong password, change password (wrong current, mismatch, too short, success; old password rejected afterwards).
- Hearth, daily chest, hero list, filter, sort, detail, level-up, star-up, squad edit, gear.
- Campaign map, stage sheet, AUTO and MANUAL (skill and target), wave transitions, speed x2/x3, victory, defeat, sweep, elite fight.
- Summon x1 and x10 (premium and standard, scroll and currency), odds modal, pity counters.
  Currency math verified against the ledger (premium x10 = -3000 diamonds, standard x10 = -80000 gold, totalSummons consistent).
- Shop: test purchase (first-purchase bonus gives +160 for the 80 pack), diamonds to gold (-50 diamonds, +10,000 gold), daily chest (+5000 gold and +10 diamonds), Ember Pass (+500 diamonds, daily claim +100 diamonds and +10,000 gold, then cooldown).
- Quests: single claim, claim all (totals match the sum of rewards), daily reset (setting dailyResetAt to the past clears daily claims on reload).
- Settings: export, import (valid, invalid JSON, tampered checksum rejected with inline message).
- Persistence: reload keeps progress; a simulated v1 save (no rngNonce, identities or ledger) migrates to version 2 with progress and currencies intact.
- Admin: button hidden for a normal account. The admin screen re-checks role ("Admins only") and the cheat functions guard on role (22 guard calls, `tests/services-admin.test.ts`). Not verified in the browser by invoking the route directly, because the shell context is not exposed.

## Bugs fixed (src/ui/**)
- Hearth chest button unreadable while on cooldown.
- Top bar clipped gold and energy; large balances now use compact format (`fmtCompact`, with a test).
- Tap targets under 40px (topbar buttons, currency plus, modal close, chips, selects, tabs, small buttons, battle controls).
- Reward dialogue title and skip button overlapped.
- Sweep result modal closed instantly (repaint order).
- Admin panel stuck on "Loading..." when the chunk failed; now shows an error.
- Summon balance row overflow and clipped x10 tags.
- Hero squad button labels clarified ("Leave squad" and "Join squad").

## Open issues
- Quests screen: the "ACHIEVEMENTS 2" tab badge wraps to a second line at 390px (cosmetic).
- Quest progress text ("1 / 1") is tiny and sits on top of the bar (low contrast).
- Currency plus and topbar buttons are 34px visible with a 44px hit area; the visible size is below 40px.
- Import and export show errors inline only; no toast (design choice, noted).
- Engine and data: no bugs found; balance values were not reviewed (Balance Engineer's area).

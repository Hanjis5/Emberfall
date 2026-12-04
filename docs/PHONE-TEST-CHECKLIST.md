# Phone test checklist (debug APK, Pixel)

Install: copy `emberfall-debug.apk` to the phone, open it, allow "Install unknown apps" for the app you opened it from, tap Install. (Or `adb install -r emberfall-debug.apk`.) It is a debug-signed build: Play Protect may warn, choose "Install anyway".

1. First launch
   - [ ] Opens in landscape, fullscreen, no stretched or cropped screens. Rotating the phone keeps landscape.
   - [ ] Tap "Play as guest". Camp shows the painted fire scene and four heroes.
2. Summon reveal and NEW tag
   - [ ] Summon tab, one pull: card flips, name and card appear, the red NEW tag sits below the card and does NOT touch the "1 new hero" line.
   - [ ] Ten pull: cards flip one by one (about half a second each, longer for rares), Skip all works, Continue appears at the end.
   - [ ] Pull a duplicate: tag shows "+N shards" instead of NEW.
3. Battle speed
   - [ ] Realm > Chapter 1 > stage 1 > Fight. Tap the speed button: x1, x2, x3 each visibly change pace.
   - [ ] Auto on/off works. Skill buttons are tappable with a thumb.
   - [ ] Gap between both sides, turn strip shows 8 filled portraits, no empty circles.
   - [ ] Retreat > confirm dialog fits on screen, both buttons tappable.
4. Saving and reloading
   - [ ] Win stage 1, note the gold and energy.
   - [ ] Swipe the app away from recents, reopen: same account, same gold, stage 1 cleared with stars.
   - [ ] Lock the phone mid-menu, unlock: nothing lost.
   - [ ] Settings > Export save works (file or share sheet).
5. Guest to account upgrade
   - [ ] Settings > Upgrade guest: enter a username, a password (8+ chars, letter and digit) and confirm. Create account.
   - [ ] Settings now shows a registered account (no Guest badge) and the same heroes and progress.
   - [ ] Log out, then Log in with the new username and password: progress is still there.
   - [ ] Wrong password shows an error and does not log in.
6. Anything odd
   - [ ] Note screen, step and a screenshot for any overlap, cut-off text or crash.

## Squad editor (new)
- Heroes > Edit squad opens a full screen; Back returns to Heroes.
- Scroll the bottom roster fast: should stay smooth, thumbnails should not pop in late.
- Tap a roster card to add, tap a figure to remove, drag a figure onto another to swap.
- Filters (rarity, element, role) and Power/Level sort work; Auto-fill best team fills 4 heroes.
- Save a team into preset 1/2/3, change the squad, tap the preset to restore it.
- 10-pull: the "new heroes / shards" line sits below the cards, not under the NEW badges.

## Energy, shop, inbox, promo (new)
- Energy bar shows value/cap; tap it (or the +) for the refill pop-up. Above the cap it turns green (for example 144/100) and the timer disappears.
- Full refill prices go 50, 75, 100, 150 gems on repeat use today; small +30 is 20 gems. With too few gems the button says how many more you need and the link opens the gem shop.
- Start a stage with too little energy: the refill pop-up opens instead of a plain error.
- Free refill: claim at noon / 6 pm local (Shop > Energy). Second tap does nothing until the next window.
- Shop tabs: Diamonds ($0.99-$49.99 packs), Energy (free refill, gem refill, Energy Pass), Gold, Offers (Starter Pack with a Rare hero). Test builds show "Test mode, no real charge".
- Mail icon (top right) shows an unread badge. Claim one, then Claim all; claimed mail turns grey.
- Settings > Redeem code. Test codes (test builds only): `EMBERFALL` (100 gems + 30 energy), `LANTERN50` (50 energy + a premium scroll), `OLDEMBER` (expired), `NOTYET` (not started), `ONEUSE` (global limit of 1). Using the same code twice says already used; five wrong tries lock redeeming for a minute. The reward arrives in the inbox, not the account.
- FPS meter bottom-left (test builds): scroll the squad roster quickly; green means 55+ fps.

## Battle performance (FPS meter on)
- Settings > Graphics: High / Medium / Low (default Medium on phones with <= 6 cores or <= 4 GB RAM).
- Re-run Brackish Veil, Gull Harrier: Snack Raid at x1 and x3. Target: 55+ fps, worst frame <= 33 ms.
- Check: one skill banner at a time, not over unit names; damage numbers above all units; no overlap between our heroes.
- If still janky, switch to Low and report the meter readout.

// Store pack check against the live economy (prices are NOT changed here; report only).
// Run: node scripts/run-ts.mjs scripts/store-check.ts
import { shopCatalog, findItem, EMBER_PASS_DAYS, isRealMoney } from '../src/services/catalog';
import { PITY, SUMMON_COST, SUMMON_RATES, ultraRate } from '../src/engine/summon';

export default async function main(): Promise<void> {
  const pull = SUMMON_COST.premium.diamonds;
  // expected premium pulls per Ultra from zero pity (exact, from the live rate function incl. soft pity)
  let survive = 1, expected = 0;
  for (let n = 0; n < PITY.premium.ultra; n++) { const p = ultraRate('premium', n); expected += (n + 1) * survive * p; survive *= 1 - p; }
  const featuredPulls = expected * 1.5;              // 50/50 with guarantee: 1.5 Ultras per featured hero on average
  const goldPerGem = Math.max(...shopCatalog.filter((i) => i.kind === 'convert').map((i) => (i.grants.gold ?? 0) / (i.costDiamonds ?? 1)));
  const energyGem = 20 / 30;                         // the small gem refill: 20 gems for 30 energy
  const rows: string[][] = [];
  for (const it of shopCatalog.filter(isRealMoney)) {
    const price = it.priceUsd!;
    const g = it.grants;
    const gems = (g.diamonds ?? 0) + (it.bonusDiamonds ?? 0);
    const first = it.firstPurchaseDouble ? gems + (g.diamonds ?? 0) : gems;
    let eq = gems + (g.scrollPremium ?? 0) * pull + (g.gold ?? 0) / goldPerGem + (g.energy ?? 0) * energyGem;
    let note = '';
    if (it.kind === 'pass') {
      const daily = findItem(`${it.sku}_daily`)!.grants;
      const dg = (daily.diamonds ?? 0) * EMBER_PASS_DAYS;
      eq += dg + (daily.gold ?? 0) * EMBER_PASS_DAYS / goldPerGem + (daily.energy ?? 0) * EMBER_PASS_DAYS * energyGem;
      note = `${gems + dg} gems if claimed all ${EMBER_PASS_DAYS} days`;
    }
    if (it.kind === 'bundle') note = `+ Rare hero ${g.heroDefId}, ${g.scrollStandard ?? 0} standard scrolls (not counted)`;
    if (it.kind === 'gold_pack') note = `${Math.round((g.gold ?? 0) / price).toLocaleString()} gold/$`;
    rows.push([it.sku, `$${price.toFixed(2)}`, String(gems), first !== gems ? String(first) : '', (gems / price).toFixed(0), first !== gems ? (first / price).toFixed(0) : '', (eq / price).toFixed(0), (eq / pull).toFixed(1), note]);
  }
  const best = Math.max(...shopCatalog.filter((i) => i.kind === 'diamond_pack').map((i) => ((i.grants.diamonds ?? 0) + (i.bonusDiamonds ?? 0)) / i.priceUsd!));
  console.log(`premium pull = ${pull} gems; Ultra rate ${SUMMON_RATES.premium.ultra_rare * 100}% soft ${PITY.premium.softStart} hard ${PITY.premium.ultra}; expected pulls per Ultra ${expected.toFixed(1)}; featured hero ${featuredPulls.toFixed(1)}; gold per gem (best convert) ${goldPerGem}`);
  console.log(`$ per expected Ultra at best pack rate (${best.toFixed(0)} gems/$): $${(expected * pull / best).toFixed(0)}; per featured hero $${(featuredPulls * pull / best).toFixed(0)}; hard pity from zero $${(PITY.premium.ultra * pull / best).toFixed(0)}; featured worst case $${(2 * PITY.premium.ultra * pull / best).toFixed(0)}`);
  console.log('| SKU | Price | Gems | Gems first buy | Gems/$ | Gems/$ first buy | Gem-equivalent/$ (all contents) | Premium pulls (equiv.) | Note |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) console.log(`| ${r.join(' | ')} |`);
}

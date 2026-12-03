export interface Bond { id: string; name: string; heroIds: string[]; blurb: string; bonus: Partial<Record<'hp'|'atk'|'def'|'spd'|'critRate'|'res', number>> /* percent */ }

export const bonds: Bond[] = [
  { id: 'bond_forty_cats', name: 'Forty Cats and a Kettle', heroIds: ['do_abbot_percival_whiskerby', 'do_dame_ysolde_kettle', 'do_dorrit_oilcan'], blurb: 'Tea, oil and cats: the abbot\'s three pillars of morale.', bonus: { hp: 6, res: 5 } },
  { id: 'bond_door_and_pantry', name: 'Doors and Pantries', heroIds: ['do_sister_pell', 'do_brother_crumb'], blurb: 'The two most defended rooms in the monastery, and the two who will not discuss which matters more.', bonus: { def: 6, hp: 4 } },
  { id: 'bond_last_watch', name: 'The Last Watch', heroIds: ['do_captain_ignatia_vellum', 'do_sir_bartholomew_gaunt', 'do_sister_pell'], blurb: 'Three who never leave their post, one of whom has forgotten how to take off the armour.', bonus: { def: 8, res: 4 } },
  { id: 'bond_choir_loft', name: 'The Choir Loft', heroIds: ['do_brother_nimbus', 'do_sister_larkspur_vane', 'do_tamsin_bellringer'], blurb: 'Between the flat notes and the small bell, someone usually covers.', bonus: { spd: 5, res: 5 } },
  { id: 'bond_ember_hands', name: 'Hands of Ember', heroIds: ['do_sir_corvin_ashgrave', 'do_tobias_flint'], blurb: 'Corvin trains Tobias; Tobias sets Corvin\'s training mat on fire.', bonus: { atk: 6, critRate: 3 } },
  { id: 'bond_beacon_line', name: 'The Beacon Line', heroIds: ['do_iseult_farwatch', 'do_oswin_sparkwright', 'do_verity_slingbright'], blurb: 'Three archers, one hilltop, and a long argument about who lit what.', bonus: { atk: 5, critRate: 4 } },
  { id: 'bond_scriptorium', name: 'Scriptorium Hours', heroIds: ['do_sister_quill_ashby', 'do_brother_wick', 'do_prioress_solenne'], blurb: 'Wax, ink and silence; the quietest and most flammable room in the order.', bonus: { atk: 5, res: 4 } },
  { id: 'bond_sleepless', name: 'The Sleepless Rota', heroIds: ['do_sister_marrow_gloam', 'do_matron_hesper_loam'], blurb: 'Marrow takes the nightmares, Hesper takes the tea orders.', bonus: { hp: 5, res: 5 } },
  { id: 'bond_upper_steps', name: 'Nine Hundred Steps', heroIds: ['do_pip_arrowmonk', 'do_ottoline_quickhem', 'do_tamsin_bellringer'], blurb: 'The fastest feet in the order, racing the bell they are supposed to ring.', bonus: { spd: 6, critRate: 3 } },
  { id: 'bond_harvest_home', name: 'Harvest Home', heroIds: ['do_brother_cobb_thresher', 'do_brother_crumb', 'do_matron_hesper_loam'], blurb: 'What little still grows is defended by those who remember how it looks.', bonus: { hp: 6, atk: 3 } },
  { id: 'bond_unsetting_vigil', name: 'The Unsetting Vigil', heroIds: ['do_aurelian_the_unsetting', 'do_captain_ignatia_vellum'], blurb: 'The oldest watch meets the newest waking, and they compare notes on sunrises.', bonus: { atk: 4, def: 4, hp: 4 } },
  { id: 'bond_second_chances', name: 'Second Chances', heroIds: ['do_abbot_percival_whiskerby', 'do_matron_hesper_loam', 'do_sister_larkspur_vane'], blurb: 'Three healers who all insist on being the one who stays up late.', bonus: { hp: 8, res: 6 } },
];

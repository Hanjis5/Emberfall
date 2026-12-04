import { describe, expect, it } from 'vitest';
import { displayNameProblem } from '../../src/core/displayName';

describe('display name filter', () => {
  it.each(['Hancock', 'Peacock', 'Grape', 'Dickens'])('allows the innocent name %s', (n) => expect(displayNameProblem(n)).toBeNull());
  it.each(['Hitchcock', 'Woodcock', 'Dickinson', 'Grapefruit', 'Scunthorpe', 'Cocktail', 'Gr4pe', 'DICKENS'])('allows %s too', (n) => expect(displayNameProblem(n)).toBeNull());
  it.each(['Dick', 'Cock', 'Rape', 'Fuck', 'Sh1t', 'Pussy', 'Admin', 'Emberfall'])('still blocks %s', (n) => expect(displayNameProblem(n)).toBe('blocked'));
  it.each(['FuckPeacock', 'HancockDick', 'DickensRape', 'GrapeFuck', 'xDickx'])('still blocks a bad word hiding next to an allowed one: %s', (n) => expect(displayNameProblem(n)).toBe('blocked'));
  it('keeps the shape rules', () => {
    expect(displayNameProblem('ab')).toBe('length'); expect(displayNameProblem('has space')).toBe('chars'); expect(displayNameProblem('a'.repeat(17))).toBe('length');
  });
});

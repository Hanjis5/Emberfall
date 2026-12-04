// Leaderboard display names: letters and digits, 3 to 16 characters, with a basic bad-word filter. Shared by app and server.
export const DISPLAY_NAME_RE = /^[A-Za-z0-9]{3,16}$/;
const BAD = ['fuck', 'shit', 'cunt', 'bitch', 'dick', 'cock', 'pussy', 'whore', 'slut', 'nigg', 'fagg', 'rape', 'nazi', 'hitler', 'asshole', 'bastard', 'retard', 'porn', 'penis', 'vagina', 'admin', 'moderator', 'emberfall'];
/** Innocent words and surnames that contain a blocked fragment. Removed before the blocked-word check, so "Hancock" passes but "HancockFuck" does not. */
const ALLOW = ['hancock', 'peacock', 'woodcock', 'hitchcock', 'babcock', 'cockney', 'cockpit', 'cocktail', 'cockatoo', 'cockatiel', 'shuttlecock', 'dickens', 'dickinson', 'dickson', 'dickerson',
  'grape', 'grapes', 'grapefruit', 'drape', 'drapes', 'scrape', 'scraper', 'scrapes', 'trapeze', 'therapeutic', 'scunthorpe', 'penistone', 'sussex'];
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g' };
const squash = (s: string): string => s.toLowerCase().replace(/[0-9]/g, (d) => LEET[d] ?? d);
export type NameProblem = 'length' | 'chars' | 'blocked';
/** null = acceptable. */
export function displayNameProblem(name: string): NameProblem | null {
  if (name.length < 3 || name.length > 16) return 'length';
  if (!DISPLAY_NAME_RE.test(name)) return 'chars';
  const flat = squash(name);
  const cleaned = ALLOW.reduce((t, w) => t.split(w).join(' '), flat);
  return BAD.some((w) => cleaned.includes(w)) ? 'blocked' : null;
}
export const NAME_PROBLEM_TEXT: Record<NameProblem, string> = {
  length: 'Use 3 to 16 characters.', chars: 'Letters and numbers only.', blocked: 'That name is not allowed.',
};

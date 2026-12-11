const COLLATOR = new Intl.Collator('en');

export const compareCodeUnits = (a: string, b: string) => {
  return a < b ? -1 : a > b ? 1 : 0;
};

/**
 * Compares strings with a fixed locale so that generated output does not depend
 * on the locale of the machine it is generated on.
 *
 * The collator treats some different strings as equal, such as the composed and
 * decomposed forms of "é" or strings that differ only by a zero-width character.
 * Those ties are broken by code unit, so a sort never falls back on input order.
 */
export const compareStrings = (a: string, b: string) => {
  return COLLATOR.compare(a, b) || compareCodeUnits(a, b);
};

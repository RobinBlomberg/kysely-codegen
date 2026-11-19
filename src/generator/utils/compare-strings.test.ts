// cspell:ignore Äpple
import { compareStrings } from './compare-strings';

// Built in code, since formatters can turn escapes into invisible characters.
const COMPOSED = 'café'.normalize('NFC');
const DECOMPOSED = COMPOSED.normalize('NFD');
const ZERO_WIDTH_SPACE = String.fromCodePoint(0x20_0b);

describe(compareStrings.name, () => {
  it('should order strings alphabetically, ignoring the process locale', () => {
    expect(['z', 'Äpple', 'apple', 'ö'].sort(compareStrings)).toEqual([
      'apple',
      'Äpple',
      'ö',
      'z',
    ]);
  });

  it('should return 0 only for identical strings', () => {
    expect(compareStrings('a', 'a')).toBe(0);
    expect(compareStrings(COMPOSED, DECOMPOSED)).not.toBe(0);
    expect(compareStrings('ab', `ab${ZERO_WIDTH_SPACE}`)).not.toBe(0);
    expect(compareStrings('a', 'a\0')).not.toBe(0);
  });

  it('should be antisymmetric for strings the collator ranks as equal', () => {
    expect(Math.sign(compareStrings(COMPOSED, DECOMPOSED))).toBe(
      -Math.sign(compareStrings(DECOMPOSED, COMPOSED)),
    );
  });
});

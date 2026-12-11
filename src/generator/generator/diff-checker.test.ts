import { strictEqual } from 'node:assert';
import { DiffChecker } from './diff-checker';

test(DiffChecker.name, () => {
  strictEqual(
    new DiffChecker().diff('Foo\nBar\nBaz', 'Foo\nBar\nBaz'),
    undefined,
  );
  strictEqual(
    new DiffChecker().diff('Foo\nBar\nBaz', 'Foo\nQux\nBaz'),
    '@@ -1,3 +1,3 @@\n Foo\n-Bar\n+Qux\n Baz\n',
  );
});

describe(`${DiffChecker.name} edge cases`, () => {
  const checker = new DiffChecker();

  it('should treat only leading/trailing whitespace differences as an empty diff', () => {
    strictEqual(checker.diff('Foo\n', 'Foo'), '');
    strictEqual(checker.diff('\n\nFoo\n\n', 'Foo'), '');
  });

  it('should report interior whitespace differences', () => {
    expect(checker.diff('Foo  Bar', 'Foo Bar')).toContain('-Foo  Bar');
  });

  it('should report additions and deletions', () => {
    expect(checker.diff('A', 'A\nB')).toContain('+B');
    expect(checker.diff('A\nB', 'A')).toContain('-B');
  });

  it('should report an empty-vs-nonempty difference', () => {
    expect(checker.diff('', 'A')).toContain('+A');
    expect(checker.diff('A', '')).toContain('-A');
  });

  it('should report multiple hunks', () => {
    const before = Array.from({ length: 20 }, (_, i) => `line${i}`);
    const after = [...before];
    after[1] = 'changed1';
    after[18] = 'changed18';

    const diff = checker.diff(before.join('\n'), after.join('\n'))!;

    expect(diff.match(/^@@/gm)).toHaveLength(2);
  });

  it('should report CRLF vs LF differences', () => {
    expect(checker.diff('A\r\nB', 'A\nB')).toBeTruthy();
  });
});

// cspell:ignore Äpple
import { execa } from 'execa';
import { join, resolve } from 'node:path';
import { DatabaseMetadata } from '../../introspector/metadata/database-metadata';
import { PostgresDialect } from '../dialects/postgres/postgres-dialect';
import { TypeScriptSerializer } from './serializer';

const ROOT = resolve(__dirname, '../../..');
const TSX = join(ROOT, 'node_modules/.bin/tsx');

// Names chosen so that locale-dependent collation orders them differently.
const NAMES = ['Zebra', 'apple', 'Äpple', '_x', 'x_', 'a-b', 'a_b', 'ö', 'z'];

const createMetadata = (names: string[], columns = names) =>
  new DatabaseMetadata({
    tables: names.map((name) => ({
      columns: columns.map((column) => ({ dataType: 'text', name: column })),
      name,
    })),
  });

const serialize = (metadata: DatabaseMetadata) =>
  new TypeScriptSerializer().serializeFile(metadata, new PostgresDialect());

describe('generated output determinism', () => {
  it('should be identical when generated twice', () => {
    expect(serialize(createMetadata(NAMES))).toBe(
      serialize(createMetadata(NAMES)),
    );
  });

  it('should not depend on the order the database returns tables and columns', () => {
    const names = NAMES.filter((name) => !name.startsWith('a'));
    const forward = serialize(createMetadata(names));
    const reversed = serialize(
      createMetadata([...names].reverse(), [...names].reverse()),
    );
    const rotated = serialize(
      createMetadata([...names.slice(3), ...names.slice(0, 3)]),
    );

    expect(reversed).toBe(forward);
    expect(rotated).toBe(forward);
  });

  it('should not depend on the database order when names collide', () => {
    const forward = serialize(createMetadata(['a_b', 'a-b']));
    const reversed = serialize(createMetadata(['a-b', 'a_b']));

    expect(reversed).toBe(forward);
  });

  // The collator ranks these as equal, although they are different names.
  // Built in code, since formatters can turn escapes into invisible characters.
  it.each([
    [
      'composed and decomposed characters',
      'café'.normalize('NFC'),
      'café'.normalize('NFD'),
    ],
    ['a zero-width character', 'ab', `ab${String.fromCodePoint(0x20_0b)}`],
  ])(
    'should not depend on the database order for names differing by %s',
    (_, a, b) => {
      expect(a).not.toBe(b);
      expect(serialize(createMetadata([b, a]))).toBe(
        serialize(createMetadata([a, b])),
      );
    },
  );

  // `--verify` compares against a committed file, so output must not change
  // between machines that have different locales.
  describe('locale', () => {
    const generateIn = async (locale: string) => {
      const script = `
        const { DatabaseMetadata } = require(${JSON.stringify(join(ROOT, 'src/introspector/metadata/database-metadata'))});
        const { PostgresDialect } = require(${JSON.stringify(join(ROOT, 'src/generator/dialects/postgres/postgres-dialect'))});
        const { TypeScriptSerializer } = require(${JSON.stringify(join(ROOT, 'src/generator/generator/serializer'))});
        const names = ${JSON.stringify(NAMES)};
        const metadata = new DatabaseMetadata({
          tables: names.map((name) => ({
            columns: names.map((column) => ({ dataType: 'text', name: column })),
            name,
          })),
        });
        process.stdout.write(JSON.stringify({
          locale: new Intl.Collator().resolvedOptions().locale,
          output: new TypeScriptSerializer().serializeFile(metadata, new PostgresDialect()),
        }));
      `;
      const { stdout } = await execa(TSX, ['-e', script], {
        env: { LANG: locale, LC_ALL: locale },
      });

      return JSON.parse(stdout) as { locale: string; output: string };
    };

    const LOCALES = ['en_US.UTF-8', 'sv_SE.UTF-8', 'de_DE.UTF-8'];

    // Otherwise the comparison below would pass without testing anything.
    it('should run each child process in the requested locale', async () => {
      for (const locale of LOCALES) {
        const expected = locale.split('.')[0]!.replace('_', '-');
        const { locale: actual } = await generateIn(locale);
        expect(actual).toBe(expected);
      }
    });

    it('should generate complete output in every locale', async () => {
      for (const locale of LOCALES) {
        const { output } = await generateIn(locale);
        expect(output).toContain('export interface DB {');
      }
    });

    it('should produce the same output regardless of the process locale', async () => {
      const [first, ...others] = await Promise.all(
        LOCALES.map(async (locale) => {
          const { output } = await generateIn(locale);
          return output;
        }),
      );

      for (const other of others) {
        expect(other).toBe(first);
      }
    });
  });
});

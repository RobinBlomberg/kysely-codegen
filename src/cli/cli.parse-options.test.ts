import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigError } from '../config/config-error';
import { Cli } from './cli';
import { FLAGS } from './flags';

describe('Cli.parseOptions', () => {
  const parse = (args: string[], config: Record<string, unknown> = {}) =>
    new Cli().parseOptions(args, { config, silent: true });

  describe('flag validation', () => {
    it('should reject unknown flags', () => {
      expect(() => parse(['--nope'])).toThrow(
        new RangeError("Invalid flag: 'nope'"),
      );
      expect(() => parse(['-x'])).toThrow(new RangeError("Invalid flag: 'x'"));
    });

    it('should reject the deprecated flags with a pointer to the replacement', () => {
      expect(() => parse(['--schema=public'])).toThrow(/default-schema/);
      expect(() => parse(['--singular'])).toThrow(/singularize/);
    });

    it('should accept every documented flag', () => {
      for (const flag of FLAGS) {
        const name = flag.longName.replace(/^no-/, '');

        const arg = name === 'dialect' ? '--dialect=sqlite' : `--${name}`;

        expect(() => parse([arg])).not.toThrow(RangeError);
      }
    });

    it('should list every flag exactly once', () => {
      const names = FLAGS.map((flag) => flag.longName);

      expect(new Set(names).size).toBe(names.length);
    });
  });

  describe('help', () => {
    it('should print the usage and exit with 0', () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => {});
      const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
        throw new Error(`exit:${code}`);
      });

      try {
        expect(() =>
          new Cli().parseOptions(['--help'], { config: {} }),
        ).toThrow('exit:0');
        expect(() => new Cli().parseOptions(['-h'], { config: {} })).toThrow(
          'exit:0',
        );
        expect(info.mock.calls[0]?.[0]).toContain('kysely-codegen [options]');

        for (const flag of FLAGS) {
          expect(info.mock.calls[0]?.[0]).toContain(`--${flag.longName}`);
        }
      } finally {
        info.mockRestore();
        exit.mockRestore();
      }
    });

    it('should not exit in silent mode', () => {
      expect(() => parse(['--help'])).not.toThrow();
    });
  });

  describe('boolean flags', () => {
    it.each([
      [['--camel-case'], true],
      [['--camel-case=true'], true],
      [['--camel-case=false'], false],
      [['--camel-case', 'false'], false],
    ])('should parse %j as %s', (args, expected) => {
      expect(parse(args).camelCase).toBe(expected);
    });

    it('should leave unset flags undefined', () => {
      expect(parse([])).toEqual({});
    });

    it('should support --no-domains', () => {
      expect(parse(['--no-domains']).domains).toBe(false);
      expect(parse(['--domains']).domains).toBe(true);
    });

    it('should let the CLI override the config', () => {
      expect(parse(['--camel-case=false'], { camelCase: true }).camelCase).toBe(
        false,
      );
      expect(parse([], { camelCase: true }).camelCase).toBe(true);
    });
  });

  describe('enumerated flags', () => {
    it('should accept valid date parsers and ignore invalid ones', () => {
      expect(parse(['--date-parser=string']).dateParser).toBe('string');
      expect(parse(['--date-parser=timestamp']).dateParser).toBe('timestamp');
      expect(parse(['--date-parser=bogus']).dateParser).toBeUndefined();
    });

    it('should accept valid numeric parsers and ignore invalid ones', () => {
      for (const value of ['number', 'number-or-string', 'string']) {
        expect(parse([`--numeric-parser=${value}`]).numericParser).toBe(value);
      }

      expect(parse(['--numeric-parser=bogus']).numericParser).toBeUndefined();
    });

    it('should accept every valid dialect', () => {
      for (const dialect of [
        'postgres',
        'mysql',
        'sqlite',
        'mssql',
        'libsql',
        'bun-sqlite',
        'kysely-bun-sqlite',
        'worker-bun-sqlite',
      ]) {
        expect(parse([`--dialect=${dialect}`]).dialect).toBe(dialect);
      }
    });

    it('should accept common aliases for dialects', () => {
      expect(parse(['--dialect=mariadb']).dialect).toBe('mysql');
      expect(parse(['--dialect=pg']).dialect).toBe('postgres');
      expect(parse(['--dialect=postgresql']).dialect).toBe('postgres');
      expect(parse(['--dialect=sqlite3']).dialect).toBe('sqlite');
      expect(parse(['--dialect=sqlserver']).dialect).toBe('mssql');
    });

    it('should reject an unknown CLI dialect', () => {
      expect(() => parse(['--dialect=oracle'])).toThrow(
        new RangeError(
          "Parameter '--dialect' must have one of the following values: postgres, mysql, sqlite, mssql, libsql, bun-sqlite, kysely-bun-sqlite, worker-bun-sqlite",
        ),
      );
      expect(() => parse(['--dialect'])).toThrow(RangeError);
      expect(() => parse(['--dialect=constructor'])).toThrow(RangeError);
      expect(() => parse(['--dialect=oracle'], { dialect: 'mysql' })).toThrow(
        RangeError,
      );
    });

    it('should parse runtime enums as a style or a boolean', () => {
      expect(parse(['--runtime-enums']).runtimeEnums).toBe(true);
      expect(parse(['--runtime-enums=false']).runtimeEnums).toBe(false);
      expect(parse(['--runtime-enums=pascal-case']).runtimeEnums).toBe(
        'pascal-case',
      );
      expect(parse(['--runtime-enums=screaming-snake-case']).runtimeEnums).toBe(
        'screaming-snake-case',
      );
    });

    it('should only accept valid log levels', () => {
      const cli = new Cli();

      expect(
        cli.parseOptions(['--log-level=debug'], { config: {} }).logLevel,
      ).toBe('debug');
      expect(cli.logLevel).toBe('debug');

      const other = new Cli();

      expect(
        other.parseOptions(['--log-level=loud'], { config: {} }),
      ).toHaveProperty('logLevel', 'loud');
      expect(other.logLevel).toBe('warn');
    });
  });

  describe('string and array flags', () => {
    it('should stringify values', () => {
      expect(parse(['--url=postgres://h/d']).url).toBe('postgres://h/d');
      expect(parse(['--url=123']).url).toBe('123');
      expect(parse(['--out-file=./a.ts']).outFile).toBe('./a.ts');
      expect(parse(['--env-file=.env.test']).envFile).toBe('.env.test');
      expect(parse(['--include-pattern=a.*']).includePattern).toBe('a.*');
      expect(parse(['--exclude-pattern=b.*']).excludePattern).toBe('b.*');
    });

    it('should collect repeated --default-schema flags into an array', () => {
      expect(parse(['--default-schema=a']).defaultSchemas).toEqual(['a']);
      expect(
        parse(['--default-schema=a', '--default-schema=b']).defaultSchemas,
      ).toEqual(['a', 'b']);
    });
  });

  describe('JSON flags', () => {
    it('should parse valid JSON', () => {
      const result = parse([
        '--custom-imports={"A":"./a"}',
        '--overrides={"columns":{"t.c":"string"}}',
        '--type-mapping={"timestamptz":"Temporal.Instant"}',
      ]);

      expect(result.customImports).toEqual({ A: './a' });
      expect(result.overrides).toEqual({ columns: { 't.c': 'string' } });
      expect(result.typeMapping).toEqual({ timestamptz: 'Temporal.Instant' });
    });

    it.each(['--custom-imports', '--overrides', '--type-mapping'])(
      'should throw a SyntaxError for malformed JSON in %s',
      (flag) => {
        expect(() => parse([`${flag}={oops`])).toThrow(SyntaxError);
      },
    );
  });

  describe('config validation', () => {
    it('should throw a ConfigError naming the invalid option', () => {
      expect(() => parse([], { camelCase: 'yes' })).toThrow(ConfigError);
      expect(() => parse([], { camelCase: 'yes' })).toThrow(
        /Invalid value for option "camelCase"/,
      );
    });

    it('should reject an unknown dialect in the config', () => {
      expect(() => parse([], { dialect: 'oracle' })).toThrow(ConfigError);
    });

    it('should reject a non-function serializer.serializeFile', () => {
      expect(() => parse([], { serializer: { serializeFile: 1 } })).toThrow(
        ConfigError,
      );
    });
  });

  describe('print and outFile', () => {
    // The `print` precedence over `outFile` is enforced in `generate()`.
    it('should keep both print and outFile when both are given', () => {
      expect(parse(['--print', '--out-file=a.ts'])).toEqual({
        outFile: 'a.ts',
        print: true,
      });
      expect(parse([], { outFile: 'a.ts', print: true })).toEqual({
        outFile: 'a.ts',
        print: true,
      });
    });

    it('should let --print=false override a config print', () => {
      expect(
        parse(['--print=false'], { outFile: 'a.ts', print: true }),
      ).toEqual({ outFile: 'a.ts', print: false });
    });

    it('should prefer the CLI out-file over the config out-file', () => {
      expect(parse(['--out-file=b.ts'], { outFile: 'a.ts' }).outFile).toBe(
        'b.ts',
      );
    });
  });

  describe('config files', () => {
    let directory: string;

    beforeEach(() => {
      directory = mkdtempSync(join(tmpdir(), 'kysely-codegen-config-'));
    });

    afterEach(() => {
      rmSync(directory, { force: true, recursive: true });
    });

    it('should resolve a config outFile relative to the config file', () => {
      const configFile = join(directory, 'config.json');
      writeFileSync(configFile, JSON.stringify({ outFile: './out/db.ts' }));

      expect(
        new Cli().parseOptions([`--config-file=${configFile}`], {}).outFile,
      ).toBe(join(directory, 'out', 'db.ts'));
    });

    it('should not rebase a CLI outFile onto the config directory', () => {
      const configFile = join(directory, 'config.json');
      writeFileSync(configFile, JSON.stringify({ outFile: './out/db.ts' }));

      expect(
        new Cli().parseOptions(
          [`--config-file=${configFile}`, '--out-file=cli.ts'],
          {},
        ).outFile,
      ).toBe('cli.ts');
    });

    it('should report a missing explicit config file', () => {
      expect(() =>
        new Cli().parseOptions([`--config-file=${join(directory, 'no.json')}`]),
      ).toThrow(/ENOENT/);
    });

    it('should report a malformed config file', () => {
      const configFile = join(directory, 'bad.json');
      writeFileSync(configFile, '{ not json');

      expect(() =>
        new Cli().parseOptions([`--config-file=${configFile}`]),
      ).toThrow();
    });
  });
});

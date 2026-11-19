import { deepStrictEqual } from 'node:assert';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConnectionStringParser } from './connection-string-parser';
import type { Logger } from './logger/logger';

describe(ConnectionStringParser.name, () => {
  const parser = new ConnectionStringParser();

  describe('postgres', () => {
    it('should normalize the connection string and infer the correct dialect name', () => {
      deepStrictEqual(
        parser.parse({
          connectionString: 'postgres://username:password@hostname/database',
        }),
        {
          connectionString: 'postgres://username:password@hostname/database',
          dialect: 'postgres',
        },
      );
      deepStrictEqual(
        parser.parse({
          connectionString: 'postgresql://username:password@hostname/database',
        }),
        {
          connectionString: 'postgresql://username:password@hostname/database',
          dialect: 'postgres',
        },
      );
      deepStrictEqual(
        parser.parse({
          connectionString: 'pg://username:password@hostname/database',
        }),
        {
          connectionString: 'postgres://username:password@hostname/database',
          dialect: 'postgres',
        },
      );
    });
  });

  describe('mysql', () => {
    it('should infer the correct dialect name', () => {
      deepStrictEqual(
        parser.parse({
          connectionString: 'mysql://username:password@hostname/database',
        }),
        {
          connectionString: 'mysql://username:password@hostname/database',
          dialect: 'mysql',
        },
      );
      deepStrictEqual(
        parser.parse({
          connectionString: 'mysqlx://username:password@hostname/database',
        }),
        {
          connectionString: 'mysqlx://username:password@hostname/database',
          dialect: 'mysql',
        },
      );
    });
  });

  describe('sqlite', () => {
    it('should infer the correct dialect name', () => {
      deepStrictEqual(
        parser.parse({
          connectionString: 'C:/Program Files/sqlite3/db',
        }),
        {
          connectionString: 'C:/Program Files/sqlite3/db',
          dialect: 'sqlite',
        },
      );
      deepStrictEqual(
        parser.parse({
          connectionString: '/usr/local/bin',
        }),
        {
          connectionString: '/usr/local/bin',
          dialect: 'sqlite',
        },
      );
      deepStrictEqual(
        parser.parse({
          connectionString: 'sqlite://./path/to/db.sqlite',
        }),
        {
          connectionString: './path/to/db.sqlite',
          dialect: 'sqlite',
        },
      );
    });
  });

  describe('libsql', () => {
    it('should infer the correct dialect name', () => {
      deepStrictEqual(
        parser.parse({
          connectionString: 'libsql://token@hostname:port/db',
        }),
        {
          connectionString: 'libsql://token@hostname:port/db',
          dialect: 'libsql',
        },
      );
      deepStrictEqual(
        parser.parse({
          connectionString: 'libsql://hostname:port/db',
        }),
        {
          connectionString: 'libsql://hostname:port/db',
          dialect: 'libsql',
        },
      );
    });
  });

  describe('mssql', () => {
    it('should infer the dialect from the "User Id=" key, case-insensitively', () => {
      const connectionString =
        'Server=localhost,1433;Database=db;USER ID=sa;Password=secret';

      deepStrictEqual(parser.parse({ connectionString }), {
        connectionString,
        dialect: 'mssql',
      });
    });
  });

  describe('explicit dialect', () => {
    it('should take precedence over the inferred dialect', () => {
      deepStrictEqual(
        parser.parse({
          connectionString: 'postgres://username:password@hostname/database',
          dialect: 'mysql',
        }),
        {
          connectionString: 'postgres://username:password@hostname/database',
          dialect: 'mysql',
        },
      );
    });

    it('should still normalize the "pg" protocol', () => {
      deepStrictEqual(
        parser.parse({
          connectionString: 'pg://u:p@h/d',
          dialect: 'postgres',
        }),
        { connectionString: 'postgres://u:p@h/d', dialect: 'postgres' },
      );
    });

    it('should treat a null dialect as unset', () => {
      deepStrictEqual(
        parser.parse({ connectionString: 'mysql://u:p@h/d', dialect: null }),
        { connectionString: 'mysql://u:p@h/d', dialect: 'mysql' },
      );
    });
  });

  describe('unrecognized connection strings', () => {
    it('should fall back to sqlite', () => {
      deepStrictEqual(parser.parse({ connectionString: '' }), {
        connectionString: '',
        dialect: 'sqlite',
      });
      deepStrictEqual(parser.parse({ connectionString: 'foo://bar' }), {
        connectionString: 'foo://bar',
        dialect: 'sqlite',
      });
    });

    it('should be case-sensitive for protocols', () => {
      deepStrictEqual(parser.parse({ connectionString: 'MySQL://h/d' }), {
        connectionString: 'MySQL://h/d',
        dialect: 'sqlite',
      });
    });
  });

  describe('env()', () => {
    const KEYS = [
      'KCG_TEST_URL',
      'KCG_TEST_QUOTED_URL',
      'KCG_TEST_EXPANDED_URL',
      'KCG_TEST_HOST',
      'KCG_TEST_EMPTY_URL',
      'KCG_TEST_MISSING_URL',
    ];
    let directory: string;

    const writeEnvFile = (contents: string) => {
      const path = join(directory, '.env.test');
      writeFileSync(path, contents);
      return path;
    };

    beforeEach(() => {
      directory = mkdtempSync(join(tmpdir(), 'kysely-codegen-env-'));
    });

    afterEach(() => {
      for (const key of KEYS) {
        delete process.env[key];
      }

      rmSync(directory, { force: true, recursive: true });
    });

    it('should load the connection string from an environment file', () => {
      const envFile = writeEnvFile('KCG_TEST_URL=postgres://u:p@h/d\n');

      deepStrictEqual(
        parser.parse({ connectionString: 'env(KCG_TEST_URL)', envFile }),
        { connectionString: 'postgres://u:p@h/d', dialect: 'postgres' },
      );
    });

    it('should accept a quoted key and surrounding whitespace', () => {
      const envFile = writeEnvFile('KCG_TEST_QUOTED_URL=mysql://u:p@h/d\n');

      deepStrictEqual(
        parser.parse({
          connectionString: '  env( "KCG_TEST_QUOTED_URL" )  ',
          envFile,
        }),
        { connectionString: 'mysql://u:p@h/d', dialect: 'mysql' },
      );
    });

    it('should expand variable references', () => {
      const envFile = writeEnvFile(
        'KCG_TEST_HOST=db.internal\nKCG_TEST_EXPANDED_URL=postgres://u:p@${KCG_TEST_HOST}/d\n',
      );

      deepStrictEqual(
        parser.parse({
          connectionString: 'env(KCG_TEST_EXPANDED_URL)',
          envFile,
        }),
        {
          connectionString: 'postgres://u:p@db.internal/d',
          dialect: 'postgres',
        },
      );
    });

    it('should log which environment file was loaded', () => {
      const envFile = writeEnvFile('KCG_TEST_URL=postgres://u:p@h/d\n');
      const info = vi.fn();

      parser.parse({
        connectionString: 'env(KCG_TEST_URL)',
        envFile,
        logger: { info } as unknown as Logger,
      });

      expect(info).toHaveBeenCalledWith(
        `Loaded environment variables from '${envFile}'.`,
      );
    });

    it('should let an explicit dialect override the one inferred from the variable', () => {
      const envFile = writeEnvFile('KCG_TEST_URL=postgres://u:p@h/d\n');

      deepStrictEqual(
        parser.parse({
          connectionString: 'env(KCG_TEST_URL)',
          dialect: 'mysql',
          envFile,
        }),
        { connectionString: 'postgres://u:p@h/d', dialect: 'mysql' },
      );
    });

    it('should throw when an explicitly given environment file does not exist', () => {
      expect(() =>
        parser.parse({
          connectionString: 'env(KCG_TEST_URL)',
          envFile: join(directory, 'missing.env'),
        }),
      ).toThrow(/could not be found.*--env-file/s);
    });

    it('should throw when the variable is not defined', () => {
      const envFile = writeEnvFile('OTHER=1\n');

      expect(() =>
        parser.parse({
          connectionString: 'env(KCG_TEST_MISSING_URL)',
          envFile,
        }),
      ).toThrow(
        new ReferenceError(
          "Environment variable 'KCG_TEST_MISSING_URL' could not be found.",
        ),
      );
    });

    it('should throw when the variable is empty', () => {
      const envFile = writeEnvFile('KCG_TEST_EMPTY_URL=\n');

      expect(() =>
        parser.parse({ connectionString: 'env(KCG_TEST_EMPTY_URL)', envFile }),
      ).toThrow(ReferenceError);
    });

    it('should reject unknown functions', () => {
      expect(() => parser.parse({ connectionString: 'secret(FOO)' })).toThrow(
        new ReferenceError("Function 'secret' is not defined."),
      );
    });

    it('should reject a malformed quoted key', () => {
      expect(() =>
        parser.parse({ connectionString: 'env("unterminated)' }),
      ).toThrow(SyntaxError);
      expect(() => parser.parse({ connectionString: 'env("1" "2")' })).toThrow(
        SyntaxError,
      );
    });

    it('should reject a non-string key', () => {
      expect(() => parser.parse({ connectionString: 'env(["a"])' })).toThrow(
        TypeError,
      );
    });
  });
});

import Database from 'better-sqlite3';
import { execa } from 'execa';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../..');
const TSX = join(ROOT, 'node_modules/.bin/tsx');
const BIN = join(ROOT, 'src/cli/bin.ts');

describe('kysely-codegen binary', () => {
  let directory: string;
  let databasePath: string;
  let outFile: string;

  const run = async (
    args: string[],
    options: { env?: Record<string, string> } = {},
  ) => {
    return await execa(TSX, [BIN, ...args], {
      cwd: directory,
      env: { DATABASE_URL: '', PATH: process.env.PATH, ...options.env },
      extendEnv: false,
      reject: false,
    });
  };

  const withDatabase = (statements: string[]) => {
    const database = new Database(databasePath);

    for (const statement of statements) {
      database.exec(statement);
    }

    database.close();
  };

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'kysely-codegen-bin-'));
    databasePath = join(directory, 'test.db');
    outFile = join(directory, 'out', 'db.d.ts');
    withDatabase([
      'create table person (id integer primary key, name text not null, age integer)',
      'create table pet (id integer primary key, owner_id integer)',
    ]);
  });

  afterEach(() => {
    rmSync(directory, { force: true, recursive: true });
  });

  const base = () => [`--url=${databasePath}`, '--dialect=sqlite'];

  describe('success', () => {
    it('should write the output file and exit with 0', async () => {
      const result = await run([...base(), `--out-file=${outFile}`]);

      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');

      const output = readFileSync(outFile, 'utf8');

      expect(output).toContain('export interface Person {');
      expect(output).toContain('export interface Pet {');
    });

    it('should print to stdout and not write a file with --print', async () => {
      const result = await run([...base(), '--print', `--out-file=${outFile}`]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('export interface Person {');
      expect(existsSync(outFile)).toBe(false);
    });

    it('should honor --include-pattern and --exclude-pattern', async () => {
      const included = await run([
        ...base(),
        '--print',
        '--include-pattern=person',
      ]);
      const excluded = await run([
        ...base(),
        '--print',
        '--exclude-pattern=person',
      ]);

      expect(included.stdout).toContain('interface Person');
      expect(included.stdout).not.toContain('interface Pet');
      expect(excluded.stdout).toContain('interface Pet');
      expect(excluded.stdout).not.toContain('interface Person');
    });

    it('should apply --camel-case and --singularize', async () => {
      const result = await run([
        ...base(),
        '--print',
        '--camel-case',
        '--singularize',
      ]);

      expect(result.stdout).toContain('ownerId: number | null;');
    });

    it('should log progress at --log-level=info', async () => {
      const result = await run([
        ...base(),
        '--log-level=info',
        `--out-file=${outFile}`,
      ]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toMatch(/Introspected 2 tables and generated/);
    });

    it('should read DATABASE_URL from the environment by default', async () => {
      const result = await run(['--print', '--dialect=sqlite'], {
        env: { DATABASE_URL: databasePath },
      });

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('export interface Person {');
    });

    it('should read DATABASE_URL from a .env file in the working directory', async () => {
      writeFileSync(join(directory, '.env'), `DATABASE_URL=${databasePath}\n`);

      const result = await run(['--print', '--dialect=sqlite']);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('export interface Person {');
    });

    it('should read the connection string from --env-file', async () => {
      writeFileSync(join(directory, 'custom.env'), `MY_URL=${databasePath}\n`);

      const result = await run([
        '--print',
        '--dialect=sqlite',
        '--url=env(MY_URL)',
        `--env-file=${join(directory, 'custom.env')}`,
      ]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('export interface Pet {');
    });

    it('should prefer the process environment over the .env file', async () => {
      const other = join(directory, 'other.db');
      const database = new Database(other);
      database.exec('create table only_in_env (id integer)');
      database.close();
      writeFileSync(join(directory, '.env'), `DATABASE_URL=${databasePath}\n`);

      const result = await run(['--print', '--dialect=sqlite'], {
        env: { DATABASE_URL: other },
      });

      expect(result.stdout).toContain('OnlyInEnv');
      expect(result.stdout).not.toContain('Person');
    });

    it('should accept a dialect alias', async () => {
      const result = await run([
        `--url=${databasePath}`,
        '--dialect=sqlite3',
        '--print',
      ]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('export interface Person {');
    });
  });

  describe('--verify', () => {
    it('should exit with 0 when the file is up to date', async () => {
      await run([...base(), `--out-file=${outFile}`]);

      const result = await run([
        ...base(),
        `--out-file=${outFile}`,
        '--verify',
        '--log-level=info',
      ]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('Generated types are up-to-date!');
    });

    it('should exit with 1 and leave the file untouched when it is stale', async () => {
      await run([...base(), `--out-file=${outFile}`]);
      const before = readFileSync(outFile, 'utf8');
      withDatabase(['create table extra (id integer)']);

      const result = await run([
        ...base(),
        `--out-file=${outFile}`,
        '--verify',
      ]);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('Generated types are not up-to-date!');
      expect(readFileSync(outFile, 'utf8')).toBe(before);
    });

    it('should exit with 1 when the file does not exist', async () => {
      const result = await run([
        ...base(),
        `--out-file=${outFile}`,
        '--verify',
      ]);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('ENOENT');
    });
  });

  describe('failures', () => {
    it('should exit with 1 on an unknown flag', async () => {
      const result = await run([...base(), '--nope']);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("Invalid flag: 'nope'");
    });

    it('should exit with 1 on an unknown dialect', async () => {
      const result = await run([`--url=${databasePath}`, '--dialect=oracle']);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("Parameter '--dialect' must have one of");
    });

    it('should exit with 1 on a deprecated flag', async () => {
      const result = await run([...base(), '--schema=public']);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('default-schema');
    });

    it('should exit with 1 when the environment variable is missing', async () => {
      const result = await run(['--dialect=sqlite', '--url=env(KCG_MISSING)']);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(
        "Environment variable 'KCG_MISSING' could not be found.",
      );
    });

    // Node itself intercepts `--env-file` (exit code 9) before our own check runs.
    it('should fail when --env-file does not exist', async () => {
      const result = await run([
        '--dialect=sqlite',
        '--url=env(DATABASE_URL)',
        `--env-file=${join(directory, 'missing.env')}`,
      ]);

      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toMatch(/not (be )?found/);
    });

    it('should exit with 1 on malformed JSON in a flag', async () => {
      const result = await run([...base(), '--overrides={oops']);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('SyntaxError');
    });

    it('should exit with 1 when the database is unreachable', async () => {
      const result = await run([
        '--url=postgres://user:password@127.0.0.1:1/database',
      ]);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toMatch(/ECONNREFUSED/);
    });

    it('should exit with 1 on an invalid config file', async () => {
      const configFile = join(directory, 'bad.json');
      writeFileSync(configFile, JSON.stringify({ camelCase: 'yes' }));

      const result = await run([...base(), `--config-file=${configFile}`]);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('Invalid value for option "camelCase"');
    });

    it('should not create the output file when generation fails', async () => {
      await run([
        '--url=postgres://user:password@127.0.0.1:1/database',
        `--out-file=${outFile}`,
      ]);

      expect(existsSync(outFile)).toBe(false);
    });
  });

  describe('--help', () => {
    it('should print the usage and exit with 0', async () => {
      const result = await run(['--help']);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('kysely-codegen [options]');
    });
  });
});

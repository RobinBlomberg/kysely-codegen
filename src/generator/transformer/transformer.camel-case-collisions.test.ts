import chalk from 'chalk';
import type { DatabaseMetadataOptions } from '../../introspector/metadata/database-metadata';
import { DatabaseMetadata } from '../../introspector/metadata/database-metadata';
import { PostgresDialect } from '../dialects/postgres/postgres-dialect';
import { SqliteDialect } from '../dialects/sqlite/sqlite-dialect';
import { serializeFromMetadata } from '../generator/generate';
import { Logger } from '../logger/logger';
import { findCamelCaseCollisions } from './transformer';

const text = (name: string) => ({ dataType: 'text', name });

const find = (
  metadata: DatabaseMetadataOptions,
  dialect: PostgresDialect | SqliteDialect = new SqliteDialect(),
) =>
  findCamelCaseCollisions({
    dialect,
    metadata: new DatabaseMetadata(metadata),
  });

describe(findCamelCaseCollisions.name, () => {
  it('should report nothing when there are no collisions', () => {
    expect(
      find({
        tables: [
          { columns: [text('a_b'), text('c')], name: 'foo_bar' },
          { columns: [text('a_b')], name: 'baz' },
        ],
      }),
    ).toEqual([]);
  });

  it('should report tables that become the same name', () => {
    expect(
      find({
        tables: [
          { columns: [text('a')], name: 'foo_bar' },
          { columns: [text('a')], name: 'fooBar' },
          { columns: [text('a')], name: 'other' },
        ],
      }),
    ).toEqual([
      { names: ['foo_bar', 'fooBar'], result: 'fooBar', table: undefined },
    ]);
  });

  it('should report columns that become the same name, with their table', () => {
    expect(
      find({
        tables: [
          { columns: [text('a_b'), text('aB'), text('a_b_c')], name: 'users' },
        ],
      }),
    ).toEqual([{ names: ['a_b', 'aB'], result: 'aB', table: 'users' }]);
  });

  it('should not report identical column names in different tables', () => {
    expect(
      find({
        tables: [
          { columns: [text('a_b')], name: 'x' },
          { columns: [text('a_b')], name: 'y' },
        ],
      }),
    ).toEqual([]);
  });

  it('should compare schema-qualified names for non-default schemas', () => {
    const dialect = new PostgresDialect();

    expect(
      find(
        {
          tables: [
            { columns: [text('a')], name: 'users', schema: 'public' },
            { columns: [text('a')], name: 'users', schema: 'audit' },
            { columns: [text('a')], name: 'audit_users', schema: 'public' },
          ],
        },
        dialect,
      ),
    ).toEqual([]);
  });
});

describe('camelCase collision warnings', () => {
  const metadata = new DatabaseMetadata({
    tables: [
      { columns: [text('a_b'), text('aB')], name: 'foo_bar' },
      { columns: [text('a')], name: 'fooBar' },
    ],
  });

  const run = (camelCase: boolean | undefined) => {
    const logger = new Logger('warn');
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});

    serializeFromMetadata({
      camelCase,
      dialect: new SqliteDialect(),
      logger,
      metadata,
    });

    return warn.mock.calls.map(([message]) => message as string);
  };

  it('should warn once per collision when camelCase is enabled', () => {
    expect(run(true)).toEqual([
      'Tables "foo_bar", "fooBar" all become "fooBar" with camelCase enabled, so only one of them can be queried with the CamelCasePlugin.',
      'Columns "a_b", "aB" of "foo_bar" all become "aB" with camelCase enabled, so only one of them can be queried with the CamelCasePlugin.',
    ]);
  });

  it('should not warn when camelCase is disabled', () => {
    expect(run(false)).toEqual([]);
    expect(run(undefined)).toEqual([]);
  });

  it('should still generate the output', () => {
    const logger = new Logger('silent');

    expect(
      serializeFromMetadata({
        camelCase: true,
        dialect: new SqliteDialect(),
        logger,
        metadata,
      }),
    ).toContain('export interface DB {');
  });

  it('should print the warning to the console in yellow with a warning sign', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const originalLevel = chalk.level;
    chalk.level = 1;

    try {
      serializeFromMetadata({
        camelCase: true,
        dialect: new SqliteDialect(),
        logger: new Logger('warn'),
        metadata,
      });

      const [icon, message] = warn.mock.calls[0] as string[];

      expect(icon).toBe(chalk.yellow('⚠'));
      expect(icon).toContain('\u001B[33m');
      expect(message).toBe(
        chalk.yellow(
          'Tables "foo_bar", "fooBar" all become "fooBar" with camelCase enabled, so only one of them can be queried with the CamelCasePlugin.',
        ),
      );
    } finally {
      chalk.level = originalLevel;
      warn.mockRestore();
    }
  });
});

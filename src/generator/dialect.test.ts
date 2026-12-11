import { getDialect } from './dialect';
import { KyselyBunSqliteDialect } from './dialects/kysely-bun-sqlite/kysely-bun-sqlite-dialect';
import { LibsqlDialect } from './dialects/libsql/libsql-dialect';
import { MssqlDialect } from './dialects/mssql/mssql-dialect';
import { MysqlDialect } from './dialects/mysql/mysql-dialect';
import type { PostgresAdapter } from './dialects/postgres/postgres-adapter';
import { PostgresDialect } from './dialects/postgres/postgres-dialect';
import { SqliteAdapter } from './dialects/sqlite/sqlite-adapter';
import { SqliteDialect } from './dialects/sqlite/sqlite-dialect';
import { WorkerBunSqliteDialect } from './dialects/worker-bun-sqlite/worker-bun-sqlite-dialect';

describe(getDialect.name, () => {
  it.each([
    ['kysely-bun-sqlite', KyselyBunSqliteDialect],
    ['libsql', LibsqlDialect],
    ['mssql', MssqlDialect],
    ['mysql', MysqlDialect],
    ['postgres', PostgresDialect],
    ['sqlite', SqliteDialect],
    ['worker-bun-sqlite', WorkerBunSqliteDialect],
  ] as const)('should return the dialect for "%s"', (name, DialectClass) => {
    const dialect = getDialect(name);

    expect(dialect).toBeInstanceOf(DialectClass);
    expect(dialect.adapter).toBeDefined();
  });

  it('should map the legacy "bun-sqlite" name to the worker dialect', () => {
    const dialect = getDialect('bun-sqlite');

    expect(dialect).toBeInstanceOf(WorkerBunSqliteDialect);
    expect(dialect.adapter).toBeInstanceOf(SqliteAdapter);
  });

  it('should fall back to SQLite for an unknown name', () => {
    expect(getDialect('nope' as never)).toBeInstanceOf(SqliteDialect);
  });

  it('should forward the options to the PostgreSQL dialect', () => {
    const defaults = getDialect('postgres').adapter as PostgresAdapter;
    const custom = getDialect('postgres', {
      dateParser: 'string',
      numericParser: 'number',
    }).adapter as PostgresAdapter;

    expect(defaults.scalars.date).not.toEqual(custom.scalars.date);
    expect(defaults.definitions.Numeric).not.toEqual(
      custom.definitions.Numeric,
    );
  });
});

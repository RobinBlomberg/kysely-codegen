import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import type { IntrospectorDialect } from './dialect';
import { getDialect } from '../generator/dialect';
import { generate } from '../generator/generator/generate';
import { MysqlIntrospectorDialect } from './dialects/mysql/mysql-dialect';
import { PostgresIntrospectorDialect } from './dialects/postgres/postgres-dialect';
import { SqliteIntrospectorDialect } from './dialects/sqlite/sqlite-dialect';
import { dropIntegrationTestObjects } from './introspector.fixtures';
import type { DatabaseMetadata } from './metadata/database-metadata';

const connect = async (
  dialect: IntrospectorDialect,
  connectionString: string,
) => {
  return await dialect.introspector.connect({ connectionString, dialect });
};

const table = (metadata: DatabaseMetadata, name: string) => {
  return metadata.tables.find((candidate) => candidate.name === name);
};

const column = (
  metadata: DatabaseMetadata,
  tableName: string,
  name: string,
) => {
  return table(metadata, tableName)?.columns.find((col) => col.name === name);
};

const tableNames = (metadata: DatabaseMetadata) =>
  metadata.tables.map((found) => found.name).sort((a, b) => a.localeCompare(b));

describe('SQLite introspection', () => {
  const dialect = new SqliteIntrospectorDialect();
  let db: Kysely<any>;

  beforeAll(async () => {
    db = await connect(dialect, ':memory:');

    await sql`create table t (a integer, b integer, c text default 'x', primary key (a, b))`.execute(
      db,
    );
    await sql`create table w (id integer primary key, n numeric(10,2) not null default 0.5, "weird col" blob)`.execute(
      db,
    );
    await sql`create table a_one (id integer)`.execute(db);
    await sql`create table a_two (id integer)`.execute(db);
    await sql`create table b_one (id integer)`.execute(db);
    await sql`create view vw as select a, c from t`.execute(db);
  });

  afterAll(async () => {
    await db.destroy();
  });

  it('should flag views and keep their columns', async () => {
    const metadata = await dialect.introspector.introspect({ db });

    expect(table(metadata, 'vw')?.isView).toBe(true);
    expect(table(metadata, 't')?.isView).toBe(false);
    expect(table(metadata, 'vw')?.columns.map(({ name }) => name)).toEqual([
      'a',
      'c',
    ]);
  });

  it('should report defaults, nullability and declared types', async () => {
    const metadata = await dialect.introspector.introspect({ db });

    expect(column(metadata, 't', 'c')).toMatchObject({
      dataType: 'TEXT',
      hasDefaultValue: true,
      isNullable: true,
    });
    expect(column(metadata, 'w', 'n')).toMatchObject({
      dataType: 'numeric(10,2)',
      hasDefaultValue: true,
      isNullable: false,
    });
    expect(column(metadata, 'w', 'weird col')?.dataType).toBe('BLOB');
  });

  it('should only mark an integer primary key as auto-incrementing', async () => {
    const metadata = await dialect.introspector.introspect({ db });

    expect(column(metadata, 'w', 'id')?.isAutoIncrementing).toBe(true);
    expect(column(metadata, 't', 'a')?.isAutoIncrementing).toBe(false);
    expect(column(metadata, 't', 'b')?.isAutoIncrementing).toBe(false);
  });

  it('should not return enums', async () => {
    const metadata = await dialect.introspector.introspect({ db });

    expect(Object.keys(metadata.enums.enums)).toEqual([]);
  });

  describe('filtering', () => {
    const names = async (options: {
      excludePattern?: string | null;
      includePattern?: string | null;
    }) => tableNames(await dialect.introspector.introspect({ db, ...options }));

    it('should include tables matching the pattern', async () => {
      expect(await names({ includePattern: 'a_*' })).toEqual([
        'a_one',
        'a_two',
      ]);
    });

    it('should exclude tables matching the pattern', async () => {
      expect(await names({ excludePattern: 'a_*' })).not.toContain('a_one');
      expect(await names({ excludePattern: 'a_*' })).toContain('b_one');
    });

    it('should apply exclusion after inclusion', async () => {
      expect(
        await names({ excludePattern: '*_two', includePattern: 'a_*' }),
      ).toEqual(['a_one']);
    });

    it('should return nothing when the include pattern matches nothing', async () => {
      expect(await names({ includePattern: 'nope' })).toEqual([]);
    });

    it('should be case-insensitive', async () => {
      expect(await names({ includePattern: 'A_ONE' })).toEqual(['a_one']);
    });

    it('should treat null patterns as unset', async () => {
      expect(
        await names({ excludePattern: null, includePattern: null }),
      ).toContain('a_one');
    });
  });

  // Known limitation: generated columns are not reported by the table info
  // that Kysely reads, so they are absent from the generated types.
  it('should omit generated columns', async () => {
    await sql`create table gen (a integer, g integer generated always as (a * 2) stored)`.execute(
      db,
    );

    const metadata = await dialect.introspector.introspect({ db });

    expect(table(metadata, 'gen')?.columns.map(({ name }) => name)).toEqual([
      'a',
    ]);
  });

  it('should return an empty result for an empty database', async () => {
    const empty = await connect(dialect, ':memory:');

    try {
      const metadata = await dialect.introspector.introspect({ db: empty });

      expect(metadata.tables).toEqual([]);
    } finally {
      await empty.destroy();
    }
  });
});

describe('MySQL introspection', () => {
  const dialect = new MysqlIntrospectorDialect();
  let db: Kysely<any>;

  const cleanup = async () => {
    await dropIntegrationTestObjects(db, dialect);
  };

  beforeAll(async () => {
    db = await connect(dialect, 'mysql://user:password@localhost/database');

    await cleanup();
    await sql`
      create table kcg_it_t (
        a int not null,
        b int not null default 5,
        c varchar(10) default 'x',
        g int generated always as (a * 2) stored,
        s set('x', 'y'),
        e enum('a', 'b', 'it''s, (quoted)') not null,
        primary key (a, b)
      )
    `.execute(db);
    await sql`create table kcg_it_other (id bigint auto_increment primary key)`.execute(
      db,
    );
    await sql`create view kcg_it_v as select a, c from kcg_it_t`.execute(db);
  });

  afterAll(async () => {
    try {
      await cleanup();
    } finally {
      await db.destroy();
    }
  });

  const introspect = async (options?: {
    excludePattern?: string | null;
    includePattern?: string | null;
  }) => {
    return await dialect.introspector.introspect({
      db,
      includePattern: 'kcg_it_*',
      ...options,
    });
  };

  it('should flag views', async () => {
    const metadata = await introspect();

    expect(table(metadata, 'kcg_it_v')?.isView).toBe(true);
    expect(table(metadata, 'kcg_it_t')?.isView).toBe(false);
  });

  it('should report the database name as the schema', async () => {
    const metadata = await introspect();

    expect(table(metadata, 'kcg_it_t')?.schema).toBe('database');
  });

  it('should report defaults and nullability', async () => {
    const metadata = await introspect();

    expect(column(metadata, 'kcg_it_t', 'a')).toMatchObject({
      hasDefaultValue: false,
      isNullable: false,
    });
    expect(column(metadata, 'kcg_it_t', 'b')).toMatchObject({
      hasDefaultValue: true,
      isNullable: false,
    });
    expect(column(metadata, 'kcg_it_t', 'c')).toMatchObject({
      hasDefaultValue: true,
      isNullable: true,
    });
  });

  it('should parse enum values with quotes, commas and parentheses', async () => {
    const metadata = await introspect();

    expect(column(metadata, 'kcg_it_t', 'e')?.enumValues).toEqual([
      'a',
      'b',
      "it's, (quoted)",
    ]);
  });

  it('should report SET columns without enum values', async () => {
    const metadata = await introspect();

    expect(column(metadata, 'kcg_it_t', 's')).toMatchObject({
      dataType: 'set',
      enumValues: null,
    });
  });

  it('should mark auto-increment columns', async () => {
    const metadata = await introspect();

    expect(column(metadata, 'kcg_it_other', 'id')).toMatchObject({
      dataType: 'bigint',
      isAutoIncrementing: true,
    });
  });

  // Known limitation: generated columns look like ordinary nullable columns,
  // so they are generated as insertable.
  it('should report generated columns as ordinary columns', async () => {
    const metadata = await introspect();

    expect(column(metadata, 'kcg_it_t', 'g')).toMatchObject({
      hasDefaultValue: false,
      isNullable: true,
    });
  });

  it('should apply include and exclude patterns together', async () => {
    const metadata = await introspect({ excludePattern: '*_v' });

    expect(tableNames(metadata)).toEqual(['kcg_it_other', 'kcg_it_t']);
  });
});

describe('PostgreSQL introspection', () => {
  const connectionString = 'postgres://user:password@localhost:5433/database';
  const dialect = new PostgresIntrospectorDialect();
  let db: Kysely<any>;

  const cleanup = async () => {
    await dropIntegrationTestObjects(db, dialect);
  };

  const introspect = async (
    options?: {
      excludePattern?: string | null;
      includePattern?: string | null;
    },
    custom: IntrospectorDialect = dialect,
  ) => {
    return await custom.introspector.introspect({
      db,
      includePattern: 'kcg_it.*',
      ...options,
    });
  };

  beforeAll(async () => {
    db = await connect(dialect, connectionString);

    await cleanup();
    await sql`create schema kcg_it`.execute(db);
    await sql`create schema "KCG Mixed"`.execute(db);
    await sql`create type kcg_it.mood as enum ('sad', 'ok')`.execute(db);
    await sql`create type kcg_it.point_pair as (x int, y int)`.execute(db);
    await sql`create domain kcg_it.pos as integer check (value >= 0)`.execute(
      db,
    );
    // Not an array, although array types are named like this.
    await sql`create type kcg_it._flag as enum ('on', 'off')`.execute(db);
    await sql`create domain kcg_it.int_list as integer[]`.execute(db);
    await sql`
      create table kcg_it.t (
        id int generated always as identity primary key,
        id2 int generated by default as identity,
        g int generated always as (id * 2) stored,
        moods kcg_it.mood[],
        pair kcg_it.point_pair,
        mood kcg_it.mood not null default 'ok',
        n numeric(10, 2),
        ranges int4multirange,
        r int4range,
        matrix int[][],
        positive kcg_it.pos,
        flag kcg_it._flag,
        flags kcg_it._flag[],
        list kcg_it.int_list,
        vector int2vector
      )
    `.execute(db);
    await sql`create view kcg_it.v as select id, g from kcg_it.t`.execute(db);
    await sql`create materialized view kcg_it.mv as select id from kcg_it.t`.execute(
      db,
    );
    await sql`create table "KCG Mixed"."My Table" ("Mixed Col" text not null)`.execute(
      db,
    );
    await sql`create domain "KCG Mixed"."Positive" as integer check (value >= 0)`.execute(
      db,
    );
    await sql`create domain "KCG Mixed"."Int List" as integer[]`.execute(db);
    // Same name as the enum that `"Mood Domain"` is based on:
    await sql`create type "KCG Mixed".mood as enum ('x', 'y')`.execute(db);
    await sql`create domain "KCG Mixed"."Mood Domain" as kcg_it.mood`.execute(
      db,
    );
    await sql`
      create table "KCG Mixed"."Domains" (
        "positive" "KCG Mixed"."Positive",
        "list" "KCG Mixed"."Int List",
        "mood" "KCG Mixed"."Mood Domain"
      )
    `.execute(db);
    await sql`create table kcg_it.parent (id int) partition by range (id)`.execute(
      db,
    );
    await sql`create table kcg_it.child partition of kcg_it.parent for values from (1) to (10)`.execute(
      db,
    );
    await sql`create table kcg_it.child2 partition of kcg_it.parent for values from (10) to (20) partition by range (id)`.execute(
      db,
    );
    await sql`create table kcg_it.grandchild partition of kcg_it.child2 for values from (10) to (15)`.execute(
      db,
    );
  });

  afterAll(async () => {
    try {
      await cleanup();
    } finally {
      await db.destroy();
    }
  });

  it('should flag views and materialized views', async () => {
    const metadata = await introspect();

    expect(table(metadata, 'v')?.isView).toBe(true);
    expect(table(metadata, 'mv')?.isView).toBe(true);
    expect(table(metadata, 't')?.isView).toBe(false);
  });

  it('should filter materialized views with the include and exclude patterns', async () => {
    expect(
      tableNames(await introspect({ excludePattern: 'kcg_it.m*' })),
    ).not.toContain('mv');
    expect(
      tableNames(await introspect({ includePattern: 'kcg_it.mv' })),
    ).toEqual(['mv']);
  });

  it('should mark identity columns as auto-incrementing', async () => {
    const metadata = await introspect();

    expect(column(metadata, 't', 'id')).toMatchObject({
      isAutoIncrementing: true,
      isNullable: false,
    });
    expect(column(metadata, 't', 'id2')?.isAutoIncrementing).toBe(true);
  });

  // Known limitation: stored generated columns are reported as having a
  // default, so they are generated as optional on insert.
  it('should report stored generated columns as having a default', async () => {
    const metadata = await introspect();

    expect(column(metadata, 't', 'g')).toMatchObject({
      hasDefaultValue: true,
      isNullable: true,
    });
  });

  it('should keep the enum default and enum values on a required enum column', async () => {
    const metadata = await introspect();

    expect(column(metadata, 't', 'mood')).toMatchObject({
      dataType: 'mood',
      dataTypeSchema: 'kcg_it',
      enumValues: ['ok', 'sad'],
      hasDefaultValue: true,
      isNullable: false,
    });
    expect(metadata.enums.get('kcg_it.mood')).toEqual(['ok', 'sad']);
  });

  it('should report arrays of enums as arrays', async () => {
    const metadata = await introspect();

    expect(column(metadata, 't', 'moods')).toMatchObject({
      dataType: 'mood',
      isArray: true,
    });
  });

  it('should attach enum values to arrays of enums', async () => {
    const metadata = await introspect();

    expect(column(metadata, 't', 'moods')?.enumValues).toEqual(['ok', 'sad']);
  });

  it('should generate arrays of enums as arrays of the enum values', async () => {
    const generator = getDialect('postgres');
    const output = await generate({
      db,
      dialect: generator,
      includePattern: 'kcg_it.t',
      outFile: null,
    });

    expect(output).toContain('export type KcgItMood = "ok" | "sad";');
    expect(output).toMatch(/^ {2}moods: ArrayType<KcgItMood> \| null;$/m);
  });

  it('should report composite types by name', async () => {
    const metadata = await introspect();

    expect(column(metadata, 't', 'pair')).toMatchObject({
      dataType: 'point_pair',
      dataTypeSchema: 'kcg_it',
    });
  });

  it('should report range and multirange types by name', async () => {
    const metadata = await introspect();

    expect(column(metadata, 't', 'r')?.dataType).toBe('int4range');
    expect(column(metadata, 't', 'ranges')?.dataType).toBe('int4multirange');
  });

  it('should flatten multidimensional arrays to a single array dimension', async () => {
    const metadata = await introspect();

    expect(column(metadata, 't', 'matrix')).toMatchObject({
      dataType: 'int4',
      isArray: true,
    });
  });

  describe('array detection', () => {
    it('should not treat a type whose name starts with "_" as an array', async () => {
      const metadata = await introspect();

      expect(column(metadata, 't', 'flag')).toMatchObject({
        dataType: '_flag',
        enumValues: ['off', 'on'],
        isArray: false,
      });
    });

    it('should report arrays of a type whose name starts with "_"', async () => {
      const metadata = await introspect();

      expect(column(metadata, 't', 'flags')).toMatchObject({
        dataType: '_flag',
        enumValues: ['off', 'on'],
        isArray: true,
      });
    });

    it('should report a domain over an array as an array', async () => {
      const metadata = await introspect();

      expect(column(metadata, 't', 'list')).toMatchObject({
        dataType: 'int4',
        isArray: true,
      });
    });

    it('should not treat vector types as arrays', async () => {
      const metadata = await introspect();

      expect(column(metadata, 't', 'vector')).toMatchObject({
        dataType: 'int2vector',
        isArray: false,
      });
    });
  });

  it('should resolve domains to their root type by default', async () => {
    const metadata = await introspect();

    expect(column(metadata, 't', 'positive')?.dataType).toBe('int4');
  });

  it('should resolve a domain to the enum in the schema of its root type', async () => {
    const output = await generate({
      db,
      dialect: getDialect('postgres'),
      includePattern: 'KCG Mixed.Domains',
      outFile: null,
    });

    expect(output).toMatch(/^ {2}mood: KcgItMood \| null;$/m);
  });

  it('should resolve domains in a schema whose name needs quoting', async () => {
    const metadata = await introspect({ includePattern: 'KCG Mixed.*' });

    expect(column(metadata, 'Domains', 'positive')).toMatchObject({
      dataType: 'int4',
      isArray: false,
    });
    expect(column(metadata, 'Domains', 'list')).toMatchObject({
      dataType: 'int4',
      isArray: true,
    });
  });

  it('should keep the domain name when domains are disabled', async () => {
    const metadata = await introspect(
      undefined,
      new PostgresIntrospectorDialect({ domains: false }),
    );

    expect(column(metadata, 't', 'positive')?.dataType).toBe('pos');
  });

  it('should support quoted schema, table and column names', async () => {
    const metadata = await introspect({ includePattern: 'KCG Mixed.*' });
    const found = table(metadata, 'My Table');

    expect(found?.schema).toBe('KCG Mixed');
    expect(found?.columns.map(({ name }) => name)).toEqual(['Mixed Col']);
  });

  describe('partitions', () => {
    it('should exclude all partitions by default', async () => {
      const names = tableNames(await introspect());

      expect(names).toContain('parent');
      expect(names).not.toContain('child');
      expect(names).not.toContain('child2');
      expect(names).not.toContain('grandchild');
    });

    it('should include nested partitions, flagged, when enabled', async () => {
      const metadata = await introspect(
        undefined,
        new PostgresIntrospectorDialect({ partitions: true }),
      );

      for (const name of ['child', 'child2', 'grandchild']) {
        expect(table(metadata, name)?.isPartition).toBe(true);
      }

      expect(table(metadata, 'parent')?.isPartition).toBe(false);
    });
  });
});

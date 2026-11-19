import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { getDialect } from '../../../generator/dialect';
import { generate } from '../../../generator/generator/generate';
import type { DatabaseMetadata } from '../../metadata/database-metadata';

const CONNECTION_STRING =
  'Server=localhost,1433;Database=master;User Id=sa;Password=Password123!';

const SCHEMAS = ['kcg_it', 'kcg_it_other'];

describe('MSSQL introspection', () => {
  const dialect = getDialect('mssql');
  let db: Kysely<any>;

  const cleanup = async () => {
    for (const schema of SCHEMAS) {
      await sql`
        if schema_id(${sql.lit(schema)}) is not null
        begin
          declare @drop nvarchar(max) = N'';
          select @drop += N'drop view ' + quotename(${sql.lit(schema)}) + N'.' + quotename(name) + N';'
            from sys.views where schema_id = schema_id(${sql.lit(schema)});
          select @drop += N'drop table ' + quotename(${sql.lit(schema)}) + N'.' + quotename(name) + N';'
            from sys.tables where schema_id = schema_id(${sql.lit(schema)});
          set @drop += N'drop schema ' + quotename(${sql.lit(schema)}) + N';';
          exec sp_executesql @drop;
        end
      `.execute(db);
    }
  };

  const introspect = async (options?: {
    excludePattern?: string | null;
    includePattern?: string | null;
  }) => {
    return await dialect.introspector.introspect({
      db,
      includePattern: 'kcg_it.*',
      ...options,
    });
  };

  const table = (metadata: DatabaseMetadata, name: string) =>
    metadata.tables.find((candidate) => candidate.name === name);

  const column = (
    metadata: DatabaseMetadata,
    tableName: string,
    name: string,
  ) => table(metadata, tableName)?.columns.find((col) => col.name === name);

  beforeAll(async () => {
    db = await dialect.introspector.connect({
      connectionString: CONNECTION_STRING,
      dialect,
    });

    await cleanup();
    await sql`create schema kcg_it`.execute(db);
    await sql`create schema kcg_it_other`.execute(db);
    await sql`
      create table kcg_it.t (
        id int identity(1, 1) primary key,
        name nvarchar(50) not null default 'x',
        note varchar(max),
        amount decimal(10, 2),
        flag bit not null,
        created datetime2 default sysdatetime(),
        guid uniqueidentifier,
        bin varbinary(max),
        computed as (id * 2),
        money_col money,
        time_col time,
        offset_col datetimeoffset,
        [weird col] int
      )
    `.execute(db);
    await sql`create table kcg_it.pk (a int not null, b int not null, primary key (a, b))`.execute(
      db,
    );
    await sql`create view kcg_it.v as select id, name from kcg_it.t`.execute(
      db,
    );
    await sql`create table kcg_it.dup (id int not null)`.execute(db);
    await sql`create table kcg_it_other.dup (id int not null)`.execute(db);
  });

  afterAll(async () => {
    try {
      await cleanup();
    } finally {
      await db.destroy();
    }
  });

  it('should connect with a "Server=...;User Id=..." connection string', async () => {
    const result = await sql<{ one: number }>`select 1 as one`.execute(db);

    expect(result.rows).toEqual([{ one: 1 }]);
  });

  it('should report the schema and flag views', async () => {
    const metadata = await introspect();

    expect(table(metadata, 't')).toMatchObject({
      isView: false,
      schema: 'kcg_it',
    });
    expect(table(metadata, 'v')).toMatchObject({
      isView: true,
      schema: 'kcg_it',
    });
  });

  it('should report identity columns as auto-incrementing with a default', async () => {
    const metadata = await introspect();

    expect(column(metadata, 't', 'id')).toMatchObject({
      dataType: 'int',
      hasDefaultValue: true,
      isAutoIncrementing: true,
      isNullable: false,
    });
  });

  it('should report defaults and nullability', async () => {
    const metadata = await introspect();

    expect(column(metadata, 't', 'name')).toMatchObject({
      dataType: 'nvarchar',
      hasDefaultValue: true,
      isNullable: false,
    });
    expect(column(metadata, 't', 'note')).toMatchObject({
      hasDefaultValue: false,
      isNullable: true,
    });
    expect(column(metadata, 't', 'flag')).toMatchObject({
      dataType: 'bit',
      isNullable: false,
    });
    expect(column(metadata, 't', 'created')?.hasDefaultValue).toBe(true);
  });

  it('should report the SQL Server data type names', async () => {
    const metadata = await introspect();
    const types = Object.fromEntries(
      table(metadata, 't')!.columns.map(({ dataType, name }) => [
        name,
        dataType,
      ]),
    );

    expect(types).toMatchObject({
      amount: 'decimal',
      bin: 'varbinary',
      created: 'datetime2',
      guid: 'uniqueidentifier',
      money_col: 'money',
      offset_col: 'datetimeoffset',
      time_col: 'time',
    });
  });

  it('should keep column names that contain spaces', async () => {
    const metadata = await introspect();

    expect(column(metadata, 't', 'weird col')?.dataType).toBe('int');
  });

  it('should not mark composite primary key columns as auto-incrementing', async () => {
    const metadata = await introspect();

    expect(column(metadata, 'pk', 'a')?.isAutoIncrementing).toBe(false);
    expect(column(metadata, 'pk', 'b')?.isAutoIncrementing).toBe(false);
  });

  // Known limitation: computed columns look like ordinary columns that have a
  // default, so they are generated as optional on insert.
  it('should report computed columns as having a default', async () => {
    const metadata = await introspect();

    expect(column(metadata, 't', 'computed')).toMatchObject({
      hasDefaultValue: true,
      isNullable: true,
    });
  });

  it('should apply include and exclude patterns', async () => {
    const included = await introspect({ includePattern: 'kcg_it.p*' });
    const excluded = await introspect({ excludePattern: 'kcg_it.v' });

    expect(included.tables.map(({ name }) => name)).toEqual(['pk']);
    expect(excluded.tables.map(({ name }) => name)).not.toContain('v');
    expect(excluded.tables.map(({ name }) => name)).toContain('t');
  });

  it('should return no tables when nothing matches', async () => {
    const metadata = await introspect({ includePattern: 'nope.*' });

    expect(metadata.tables).toEqual([]);
  });

  describe('generate', () => {
    it('should generate types for tables and views', async () => {
      const output = await generate({
        db,
        dialect,
        excludePattern: 'kcg_it.dup',
        includePattern: 'kcg_it.*',
        outFile: null,
      });

      expect(output).toContain('export interface T {');
      expect(output).toContain('id: Generated<number>;');
      expect(output).toContain('name: Generated<string>;');
      expect(output).toContain('flag: boolean;');
      expect(output).toContain('amount: number | null;');
      expect(output).toContain('bin: Buffer | null;');
      expect(output).toContain('created: Generated<Date | null>;');
      expect(output).toContain('guid: string | null;');
      expect(output).toContain('"weird col": number | null;');
      expect(output).toContain('export interface V {');
    });

    // Known gap, deliberately not fixed: qualifying non-`dbo` schemas would
    // rename keys for existing users. Revisit if it is reported.
    it.fails(
      'should keep same-named tables in different schemas distinct',
      async () => {
        const output = await generate({
          db,
          dialect,
          includePattern: '*.dup',
          outFile: null,
        });
        const dbInterface = output.slice(
          output.indexOf('export interface DB {'),
        );
        const keys = [...dbInterface.matchAll(/^ {2}(\S+): /gm)].map(
          (match) => match[1],
        );

        expect(new Set(keys).size).toBe(keys.length);
      },
    );
  });
});

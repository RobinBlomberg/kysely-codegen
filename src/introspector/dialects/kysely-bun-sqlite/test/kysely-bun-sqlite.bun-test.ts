import { describe, expect, it } from 'bun:test';
import { sql } from 'kysely';
import { getDialect } from '../../../../generator/dialect';
import { generate } from '../../../../generator/generator/generate';
import { KyselyBunSqliteIntrospectorDialect } from '../kysely-bun-sqlite-dialect';

// Run with `pnpm test:bun`; these need the Bun runtime and are not picked up by Vitest.
describe('kysely-bun-sqlite (Bun runtime)', () => {
  const dialect = new KyselyBunSqliteIntrospectorDialect();

  const connect = async () => {
    return await dialect.introspector.connect({
      connectionString: ':memory:',
      dialect,
    });
  };

  it('should introspect tables, views and defaults', async () => {
    const db = await connect();

    try {
      await sql`create table t (id integer primary key, name text not null default 'x', note text)`.execute(
        db,
      );
      await sql`create view v as select id, name from t`.execute(db);

      const metadata = await dialect.introspector.introspect({ db });
      const table = metadata.tables.find(({ name }) => name === 't');
      const view = metadata.tables.find(({ name }) => name === 'v');

      expect(view?.isView).toBe(true);
      expect(table?.isView).toBe(false);
      expect(table?.columns).toMatchObject([
        { isAutoIncrementing: true, name: 'id' },
        {
          dataType: 'TEXT',
          hasDefaultValue: true,
          isNullable: false,
          name: 'name',
        },
        {
          dataType: 'TEXT',
          hasDefaultValue: false,
          isNullable: true,
          name: 'note',
        },
      ]);
    } finally {
      await db.destroy();
    }
  });

  it('should respect include and exclude patterns', async () => {
    const db = await connect();

    try {
      await sql`create table a_one (id integer)`.execute(db);
      await sql`create table b_one (id integer)`.execute(db);

      const metadata = await dialect.introspector.introspect({
        db,
        includePattern: 'a_*',
      });

      expect(metadata.tables.map(({ name }) => name)).toEqual(['a_one']);
    } finally {
      await db.destroy();
    }
  });

  it('should generate types end to end', async () => {
    const generatorDialect = getDialect('kysely-bun-sqlite');
    const db = await generatorDialect.introspector.connect({
      connectionString: ':memory:',
      dialect: generatorDialect,
    });

    try {
      await sql`create table person (id integer primary key, age integer, blob_col blob)`.execute(
        db,
      );

      const output = await generate({
        db,
        dialect: generatorDialect,
        outFile: null,
      });

      expect(output).toContain('export interface Person {');
      expect(output).toContain('age: number | null;');
      expect(output).toContain('blob_col: Buffer | null;');
    } finally {
      await db.destroy();
    }
  });
});

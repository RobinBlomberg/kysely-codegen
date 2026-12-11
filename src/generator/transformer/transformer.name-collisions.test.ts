import { EnumCollection } from '../../introspector/enum-collection';
import type { TableMetadataOptions } from '../../introspector/metadata/table-metadata';
import { DatabaseMetadata } from '../../introspector/metadata/database-metadata';
import { PostgresDialect } from '../dialects/postgres/postgres-dialect';
import { serializeFromMetadata } from '../generator/generate';
import type { RuntimeEnumsStyle } from '../generator/runtime-enums-style';

const column = (name: string, dataType: string, dataTypeSchema = 'public') => ({
  dataType,
  dataTypeSchema,
  name,
});

const generate = (
  tables: TableMetadataOptions[],
  options?: {
    defaultSchemas?: string[];
    enums?: Record<string, string[]>;
    runtimeEnums?: boolean | RuntimeEnumsStyle;
    singularize?: boolean;
  },
) => {
  const output = serializeFromMetadata({
    defaultSchemas: options?.defaultSchemas,
    dialect: new PostgresDialect(),
    metadata: new DatabaseMetadata({
      enums: new EnumCollection(options?.enums),
      tables,
    }),
    runtimeEnums: options?.runtimeEnums,
    singularize: options?.singularize,
  });

  // Keep declarations and properties, which is what these tests are about.
  return output
    .split('\n')
    .filter((line) => /^(export|import) |^ {2}\S/.test(line))
    .join('\n');
};

const INTERVAL_ALIAS =
  'export type Interval = ColumnType<IPostgresInterval, IPostgresInterval | number | string, IPostgresInterval | number | string>;';

describe('symbol name collisions', () => {
  describe('built-in definitions', () => {
    it('should keep their name when an enum has the same name', () => {
      const output = generate(
        [
          { columns: [column('e', 'interval')], name: 'a', schema: 'public' },
          {
            columns: [column('i', 'interval', 'pg_catalog')],
            name: 'b',
            schema: 'public',
          },
        ],
        { enums: { 'public.interval': ['x', 'y'] } },
      );

      expect(output).toContain(INTERVAL_ALIAS);
      expect(output).toContain('export type Interval2 = "x" | "y";');
      expect(output).toContain('  e: Interval2;');
      expect(output).toContain('  i: Interval;');
    });

    it('should keep their name when a runtime enum has the same name', () => {
      const output = generate(
        [
          { columns: [column('e', 'interval')], name: 'a', schema: 'public' },
          {
            columns: [column('i', 'interval', 'pg_catalog')],
            name: 'b',
            schema: 'public',
          },
        ],
        { enums: { 'public.interval': ['x'] }, runtimeEnums: true },
      );

      expect(output).toContain(INTERVAL_ALIAS);
      expect(output).toContain('export enum Interval2 {');
      expect(output).toContain('  e: Interval2;');
      expect(output).toContain('  i: Interval;');
    });

    it('should not be replaced by an enum with exactly the same id', () => {
      // A quoted enum type named "Json" has the same id as the `Json` definition.
      const output = generate(
        [
          {
            columns: [column('e', 'Json'), column('j', 'json', 'pg_catalog')],
            name: 'a',
            schema: 'public',
          },
        ],
        { enums: { 'public.Json': ['x'] } },
      );

      expect(output).toContain('export type Json = ');
      expect(output).toContain('export type Json2 = "x";');
      expect(output).toContain('  e: Json2;');
      expect(output).toContain('  j: Json;');
    });

    it('should keep their name when a table has the same name', () => {
      const output = generate([
        {
          columns: [column('id', 'int4', 'pg_catalog')],
          name: 'interval',
          schema: 'public',
        },
        {
          columns: [column('i', 'interval', 'pg_catalog')],
          name: 'b',
          schema: 'public',
        },
      ]);

      expect(output).toContain(INTERVAL_ALIAS);
      expect(output).toContain('export interface Interval2 {');
      expect(output).toContain('  i: Interval;');
      expect(output).toContain('  interval: Interval2;');
    });
  });

  describe('enums', () => {
    it('should claim names in the order of the columns that first use them', () => {
      const output = generate(
        [
          {
            columns: [column('b', 'other_foo'), column('a', 'foo', 'other')],
            name: 'items',
            schema: 'public',
          },
        ],
        { enums: { 'other.foo': ['x'], 'public.other_foo': ['y'] } },
      );

      expect(output).toContain('  a: OtherFoo2;');
      expect(output).toContain('  b: OtherFoo;');
    });
  });

  describe('reserved names', () => {
    it('should give the name of a global to a singularized table when no column uses the global', () => {
      const output = generate(
        [
          {
            columns: [column('id', 'int4', 'pg_catalog')],
            name: 'dates',
            schema: 'public',
          },
        ],
        { singularize: true },
      );

      expect(output).toContain('export interface Date {');
      expect(output).toContain('  dates: Date;');
    });

    it('should give the name of a global to a table when no column uses the global', () => {
      const output = generate([
        {
          columns: [column('id', 'int4', 'pg_catalog')],
          name: 'date',
          schema: 'public',
        },
      ]);

      expect(output).toContain('export interface Date {');
      expect(output).toContain('  date: Date;');
    });

    it('should not let a singularized table shadow a global that a column uses', () => {
      const output = generate(
        [
          {
            columns: [column('id', 'int4', 'pg_catalog')],
            name: 'dates',
            schema: 'public',
          },
          {
            columns: [column('at', 'timestamptz', 'pg_catalog')],
            name: 'events',
            schema: 'public',
          },
        ],
        { singularize: true },
      );

      expect(output).toContain('export type Timestamp = ColumnType<Date, ');
      expect(output).toContain('export interface Date2 {');
      expect(output).toContain('  dates: Date2;');
    });

    it('should not let a table shadow a global that a column uses', () => {
      const output = generate([
        {
          columns: [column('id', 'int4', 'pg_catalog')],
          name: 'date',
          schema: 'public',
        },
        {
          columns: [column('at', 'timestamptz', 'pg_catalog')],
          name: 'events',
          schema: 'public',
        },
      ]);

      expect(output).toContain('export type Timestamp = ColumnType<Date, ');
      expect(output).toContain('export interface Date2 {');
      expect(output).toContain('  date: Date2;');
    });

    it('should not let a table take the name of the database interface', () => {
      const output = generate([
        {
          columns: [column('id', 'int4', 'pg_catalog')],
          name: 'DB',
          schema: 'public',
        },
      ]);

      expect(output).toContain('export interface DB2 {');
      expect(output).toContain('export interface DB {');
      expect(output).toContain('  DB: DB2;');
    });
  });

  describe('tables', () => {
    // Changing this order would silently swap the types behind existing names:
    it('should claim names in the order the introspector returns tables', () => {
      const output = generate(
        ['user_account', 'UserAccount', 'user-account'].map((name) => ({
          columns: [column('id', 'int4', 'pg_catalog')],
          name,
          schema: 'public',
        })),
      );

      expect(output).toContain('  user_account: UserAccount;');
      expect(output).toContain('  UserAccount: UserAccount2;');
      expect(output).toContain('  "user-account": UserAccount3;');
    });
  });

  // As in earlier versions, each table claims the enums it is the first to use,
  // then its own name, in the order the introspector returns tables:
  describe('tables and enums', () => {
    // Possible in Postgres when both schemas are default schemas.
    it('should declare both when they have exactly the same id', () => {
      const output = generate(
        [
          {
            columns: [column('id', 'int4', 'pg_catalog')],
            name: 'status',
            schema: 'app',
          },
          {
            columns: [column('state', 'status')],
            name: 'users',
            schema: 'public',
          },
        ],
        {
          defaultSchemas: ['app', 'public'],
          enums: { 'public.status': ['a', 'b'] },
        },
      );

      expect(output).toContain('export interface Status {');
      expect(output).toContain('export type Status2 = "a" | "b";');
      expect(output).toContain('  state: Status2;');
      expect(output).toContain('  status: Status;');
    });

    it('should give the name to a table that comes before the first table using the enum', () => {
      const output = generate(
        [
          {
            columns: [column('id', 'int4', 'pg_catalog')],
            name: 'Status',
            schema: 'public',
          },
          {
            columns: [column('state', 'status')],
            name: 'users',
            schema: 'public',
          },
        ],
        { enums: { 'public.status': ['a', 'b'] } },
      );

      expect(output).toContain('export interface Status {');
      expect(output).toContain('export type Status2 = "a" | "b";');
      expect(output).toContain('  state: Status2;');
      expect(output).toContain('  Status: Status;');
    });

    it('should give the name to an enum that the table itself uses', () => {
      const output = generate(
        [
          {
            columns: [column('state', 'status')],
            name: 'Status',
            schema: 'public',
          },
        ],
        { enums: { 'public.status': ['a', 'b'] } },
      );

      expect(output).toContain('export type Status = "a" | "b";');
      expect(output).toContain('export interface Status2 {');
      expect(output).toContain('  state: Status;');
      expect(output).toContain('  Status: Status2;');
    });
  });
});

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

  describe('tables and enums', () => {
    it('should give an enum precedence over a table with a similar name', () => {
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

      expect(output).toContain('export type Status = "a" | "b";');
      expect(output).toContain('export interface Status2 {');
      expect(output).toContain('  state: Status;');
      expect(output).toContain('  Status: Status2;');
    });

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

      expect(output).toContain('export type Status = "a" | "b";');
      expect(output).toContain('export interface Status2 {');
      expect(output).toContain('  state: Status;');
      expect(output).toContain('  status: Status2;');
    });
  });
});

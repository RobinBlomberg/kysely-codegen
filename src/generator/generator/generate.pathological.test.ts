// cspell:ignore generateds
import type { DatabaseMetadataOptions } from '../../introspector/metadata/database-metadata';
import { DatabaseMetadata } from '../../introspector/metadata/database-metadata';
import type { GeneratorDialect } from '../dialect';
import { MssqlDialect } from '../dialects/mssql/mssql-dialect';
import { MysqlDialect } from '../dialects/mysql/mysql-dialect';
import { PostgresDialect } from '../dialects/postgres/postgres-dialect';
import { SqliteDialect } from '../dialects/sqlite/sqlite-dialect';
import type { SerializeFileOptions } from './serializer';
import { TypeScriptSerializer } from './serializer';
import { typecheck } from './test/typecheck';

type Scenario = {
  dialect?: GeneratorDialect;
  metadata: DatabaseMetadataOptions;
  name: string;
  options?: SerializeFileOptions;
  serializer?: ConstructorParameters<typeof TypeScriptSerializer>[0];
};

const text = (name: string) => ({ dataType: 'text', name });

const generate = (scenario: Omit<Scenario, 'name'>) => {
  return new TypeScriptSerializer(scenario.serializer).serializeFile(
    new DatabaseMetadata(scenario.metadata),
    scenario.dialect ?? new PostgresDialect(),
    scenario.options,
  );
};

const interfaceNames = (output: string) =>
  [...output.matchAll(/^export interface (\S+) \{/gm)].map(
    (match) => match[1]!,
  );

const compileErrors = (output: string) =>
  typecheck({ 'out.ts': output })['out.ts']!;

const SCENARIOS: Scenario[] = [
  {
    metadata: {
      tables: [
        {
          columns: [
            text('class'),
            text('default'),
            text('a-b'),
            text('1abc'),
            text('with space'),
            text('quote"'),
            text("single'"),
            text('back\\slash'),
            text('new\nline'),
            text('日本語'),
            text('emoji😀'),
            text('$dollar'),
            text('__proto__'),
            text('constructor'),
          ],
          name: 'weird',
        },
        { columns: [text('a')], name: 'class' },
        { columns: [text('a')], name: 'with space' },
        { columns: [text('a')], name: '1abc' },
        { columns: [text('a')], name: 'quote"' },
      ],
    },
    name: 'unusual table and column names',
  },
  {
    metadata: {
      tables: [
        {
          columns: [
            {
              dataType: 'mood',
              enumValues: [
                'a"b',
                "it's",
                'back\\slash',
                'new\nline',
                '日本',
                '',
                '\u2028',
              ],
              name: 'mood',
            },
          ],
          name: 'moods',
        },
      ],
    },
    name: 'inline enum values that need escaping',
  },
  {
    metadata: {
      tables: [
        {
          columns: [
            { dataType: 'int4', isArray: true, name: 'ints' },
            {
              dataType: 'text',
              isArray: true,
              isNullable: true,
              name: 'texts',
            },
            { dataType: 'timestamptz', isArray: true, name: 'times' },
            { dataType: 'jsonb', isArray: true, name: 'docs' },
            {
              dataType: 'int8',
              hasDefaultValue: true,
              isArray: true,
              name: 'big',
            },
          ],
          name: 'arrays',
        },
      ],
    },
    name: 'arrays of different column kinds',
  },
  {
    dialect: new MysqlDialect(),
    metadata: {
      tables: [
        {
          columns: [
            { dataType: 'geometry', name: 'g' },
            { dataType: 'geomcollection', name: 'gc' },
            { dataType: 'decimal', name: 'd' },
            { dataType: 'json', name: 'j' },
            { dataType: 'set', name: 's' },
            { dataType: 'multipolygon', name: 'mp' },
          ],
          name: 'spatial',
        },
      ],
    },
    name: 'MySQL spatial and JSON types',
  },
  {
    dialect: new MssqlDialect(),
    metadata: {
      tables: [
        {
          columns: [
            { dataType: 'tvp', name: 't' },
            { dataType: 'money', name: 'm' },
            { dataType: 'geography', name: 'g' },
          ],
          name: 'mssql_types',
          schema: 'dbo',
        },
      ],
    },
    name: 'MSSQL types, including an unknown one',
  },
  {
    dialect: new SqliteDialect(),
    metadata: {
      tables: [
        {
          columns: [
            { dataType: 'INTEGER', name: 'a' },
            { dataType: 'varchar(255)', name: 'b' },
            { dataType: '', name: 'c' },
            { dataType: 'DOUBLE PRECISION', name: 'd' },
          ],
          name: 'declared_types',
        },
      ],
    },
    name: 'SQLite declared types',
  },
  {
    metadata: {
      tables: [
        { columns: [text('a')], name: 'users', schema: 'public' },
        { columns: [text('a')], name: 'users', schema: 'audit' },
      ],
    },
    name: 'same-named PostgreSQL tables in different schemas',
  },
  {
    metadata: {
      tables: [
        { columns: [{ dataType: 'json', name: 'j' }], name: 'docs' },
        { columns: [text('a')], name: 'json' },
      ],
    },
    name: 'a table named like a built-in definition, declared after its use',
  },
];

describe('generated output for unusual schemas', () => {
  it('should compile for every scenario', () => {
    const files = Object.fromEntries(
      SCENARIOS.map((scenario, index) => [`s${index}.ts`, generate(scenario)]),
    );
    const results = typecheck(files);

    expect(
      Object.fromEntries(
        SCENARIOS.map((scenario, index) => [
          scenario.name,
          results[`s${index}.ts`],
        ]),
      ),
    ).toEqual(Object.fromEntries(SCENARIOS.map(({ name }) => [name, []])));
  });

  it('should detect invalid output (guards the compile check itself)', () => {
    expect(compileErrors('export const a: number = "x";')).not.toEqual([]);
  });

  it('should keep every escaped enum value intact', () => {
    const output = generate(SCENARIOS[1]!);

    for (const value of ['a"b', "it's", 'back\\slash', 'new\nline', '日本']) {
      expect(output).toContain(JSON.stringify(value));
    }
  });

  it('should reference the built-in definition when a table declared later is named like it', () => {
    const output = generate(SCENARIOS[7]!);

    expect(output).toContain('export type Json = JsonValue;');
    expect(output).toMatch(/^ {2}j: Json;$/m);
  });

  it('should import custom types that are only referenced inside an override type literal', () => {
    const output = generate({
      metadata: {
        tables: [{ columns: [text('c')], name: 't', schema: 'public' }],
      },
      options: {
        customImports: { MyType: './types', Other: './other' },
        overrides: {
          columns: { 't.c': '{ a: MyType; b: (x: Other) => void }' },
        },
      },
    });

    expect(output).toContain('import type { MyType } from "./types";');
    expect(output).toContain('import type { Other } from "./other";');
  });

  describe('name collisions', () => {
    it('should keep a built-in definition intact when a table is named like it', () => {
      const output = generate({
        metadata: {
          tables: [
            { columns: [text('a')], name: 'timestamp' },
            {
              columns: [{ dataType: 'timestamp', name: 'at' }],
              name: 'events',
            },
          ],
        },
      });

      expect(output).toContain('export type Timestamp = ColumnType<');
      expect(output).toContain('export interface Timestamp2 {');
      expect(output).toMatch(/^ {2}at: Timestamp;$/m);
      expect(compileErrors(output)).toEqual([]);
    });

    it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])(
      'should generate a table named %s',
      (name) => {
        const output = generate({
          metadata: { tables: [{ columns: [text('a')], name }] },
        });

        expect(compileErrors(output)).toEqual([]);
        expect(interfaceNames(output)).toHaveLength(2);
      },
    );

    it('should keep tables that collide after singularization distinct', () => {
      const output = generate({
        metadata: {
          tables: [
            { columns: [text('a')], name: 'user' },
            { columns: [text('b')], name: 'users' },
          ],
        },
        serializer: { singularize: true },
      });
      expect(interfaceNames(output)).toEqual(['User', 'User2', 'DB']);
      expect(output).toMatch(/^ {2}user: User;$/m);
      expect(output).toMatch(/^ {2}users: User2;$/m);
      expect(compileErrors(output)).toEqual([]);
    });

    it('should give a singularized name to the table that already has it', () => {
      const output = generate({
        metadata: {
          tables: [
            { columns: [text('a')], name: 'people' },
            { columns: [text('b')], name: 'person' },
          ],
        },
        serializer: { singularize: true },
      });

      expect(output).toMatch(/^ {2}people: Person2;$/m);
      expect(output).toMatch(/^ {2}person: Person;$/m);
      expect(compileErrors(output)).toEqual([]);
    });

    it('should not let a column comment terminate the doc comment early', () => {
      const output = generate({
        metadata: {
          tables: [
            {
              columns: [
                { comment: 'closes */ early', dataType: 'text', name: 'a' },
              ],
              name: 'commented',
            },
          ],
        },
      });

      expect(compileErrors(output)).toEqual([]);
      expect(output).toContain('closes *\\/ early');
    });

    it('should keep a singularized table name distinct from a helper type', () => {
      const output = generate({
        metadata: {
          tables: [
            {
              columns: [{ dataType: 'text', hasDefaultValue: true, name: 'a' }],
              name: 'generateds',
            },
          ],
        },
        serializer: { singularize: true },
      });

      expect(output).toContain('export interface Generated2 {');
      expect(compileErrors(output)).toEqual([]);
    });
  });
});

import type { Adapter } from '../adapter';
import { ArrayExpressionNode } from '../ast/array-expression-node';
import type { ExpressionNode } from '../ast/expression-node';
import { IdentifierNode } from '../ast/identifier-node';
import { GLOBAL_DEFINITIONS } from '../transformer/definitions';
import { SymbolCollection } from '../transformer/symbol-collection';
import { KyselyBunSqliteAdapter } from './kysely-bun-sqlite/kysely-bun-sqlite-adapter';
import { LibsqlAdapter } from './libsql/libsql-adapter';
import { MssqlAdapter } from './mssql/mssql-adapter';
import { MysqlAdapter } from './mysql/mysql-adapter';
import { PostgresAdapter } from './postgres/postgres-adapter';
import { SqliteAdapter } from './sqlite/sqlite-adapter';

const describeNode = (node: ExpressionNode | undefined): string | undefined => {
  if (node === undefined) {
    return undefined;
  }

  if (node instanceof IdentifierNode) {
    return node.name;
  }

  if (node instanceof ArrayExpressionNode) {
    return `${describeNode(node.values)}[]`;
  }

  throw new TypeError(`Unsupported scalar node: ${node.type}`);
};

const describeScalars = (adapter: Adapter) =>
  Object.fromEntries(
    Object.entries(adapter.scalars).map(([key, node]) => [
      key,
      describeNode(node),
    ]),
  );

describe('adapter scalar mappings', () => {
  it('should map every PostgreSQL scalar', () => {
    expect(describeScalars(new PostgresAdapter())).toEqual({
      bit: 'string',
      bool: 'boolean',
      box: 'string',
      bpchar: 'string',
      bytea: 'Buffer',
      cidr: 'string',
      circle: 'Circle',
      date: 'Timestamp',
      float4: 'number',
      float8: 'number',
      inet: 'string',
      int2: 'number',
      int4: 'number',
      int8: 'Int8',
      interval: 'Interval',
      json: 'Json',
      jsonb: 'Json',
      line: 'string',
      lseg: 'string',
      macaddr: 'string',
      money: 'string',
      numeric: 'Numeric',
      oid: 'number',
      path: 'string',
      point: 'Point',
      polygon: 'string',
      text: 'string',
      time: 'string',
      timestamp: 'Timestamp',
      timestamptz: 'Timestamp',
      timetz: 'string',
      tsquery: 'string',
      tsvector: 'string',
      txid_snapshot: 'string',
      uuid: 'string',
      varbit: 'string',
      varchar: 'string',
      xml: 'string',
    });
  });

  it('should map every MySQL scalar', () => {
    expect(describeScalars(new MysqlAdapter())).toEqual({
      bigint: 'number',
      binary: 'Buffer',
      bit: 'Buffer',
      blob: 'Buffer',
      char: 'string',
      date: 'Date',
      datetime: 'Date',
      decimal: 'Decimal',
      double: 'number',
      float: 'number',
      geomcollection: 'Geometry[]',
      geometry: 'Geometry',
      int: 'number',
      json: 'Json',
      linestring: 'LineString',
      longblob: 'Buffer',
      longtext: 'string',
      mediumblob: 'Buffer',
      mediumint: 'number',
      mediumtext: 'string',
      multilinestring: 'LineString[]',
      multipoint: 'Point[]',
      multipolygon: 'Polygon[]',
      point: 'Point',
      polygon: 'Polygon',
      set: 'unknown',
      smallint: 'number',
      text: 'string',
      time: 'string',
      timestamp: 'Date',
      tinyblob: 'Buffer',
      tinyint: 'number',
      tinytext: 'string',
      uuid: 'string',
      varbinary: 'Buffer',
      varchar: 'string',
      year: 'number',
    });
  });

  it('should map every MSSQL scalar', () => {
    expect(describeScalars(new MssqlAdapter())).toEqual({
      bigint: 'number',
      binary: 'Buffer',
      bit: 'boolean',
      char: 'string',
      date: 'Date',
      datetime: 'Date',
      datetime2: 'Date',
      datetimeoffset: 'Date',
      decimal: 'number',
      double: 'number',
      float: 'number',
      image: 'Buffer',
      int: 'number',
      money: 'number',
      nchar: 'string',
      ntext: 'string',
      number: 'number',
      numeric: 'number',
      nvarchar: 'string',
      real: 'number',
      smalldatetime: 'Date',
      smallint: 'number',
      smallmoney: 'number',
      text: 'string',
      time: 'Date',
      tinyint: 'number',
      tvp: 'unknown',
      uniqueidentifier: 'string',
      varbinary: 'Buffer',
      varchar: 'string',
    });
  });

  it.each([
    ['SQLite', SqliteAdapter],
    ['libSQL', LibsqlAdapter],
    ['Bun SQLite', KyselyBunSqliteAdapter],
  ])('should map every %s scalar', (_name, AdapterClass) => {
    expect(describeScalars(new AdapterClass())).toEqual({
      any: 'unknown',
      blob: 'Buffer',
      boolean: 'number',
      integer: 'number',
      numeric: 'number',
      real: 'number',
      text: 'string',
    });
  });
});

describe('adapter defaults', () => {
  it.each([
    ['PostgreSQL', new PostgresAdapter(), 'string', ['public']],
    ['MySQL', new MysqlAdapter(), 'unknown', []],
    ['MSSQL', new MssqlAdapter(), 'unknown', []],
    ['SQLite', new SqliteAdapter(), 'string', []],
    ['libSQL', new LibsqlAdapter(), 'string', []],
    ['Bun SQLite', new KyselyBunSqliteAdapter(), 'string', []],
  ])(
    '%s should use the expected fallback scalar and default schemas',
    (_name, adapter, defaultScalar, defaultSchemas) => {
      expect(describeNode(adapter.defaultScalar)).toBe(defaultScalar);
      expect(adapter.defaultSchemas).toEqual(defaultSchemas);
    },
  );

  it('should define every identifier a MySQL scalar refers to', () => {
    const adapter = new MysqlAdapter();
    const builtIns = new Set(['Buffer', 'Date', 'number', 'string', 'unknown']);

    for (const node of Object.values(adapter.scalars)) {
      const name = describeNode(node)!.replace(/\[\]$/, '');

      if (!builtIns.has(name)) {
        expect(adapter.definitions).toHaveProperty(name);
      }
    }
  });

  it('should define every identifier a PostgreSQL scalar refers to', () => {
    const adapter = new PostgresAdapter();
    const builtIns = new Set(['Buffer', 'boolean', 'number', 'string']);

    for (const node of Object.values(adapter.scalars)) {
      const name = describeNode(node)!;

      if (!builtIns.has(name)) {
        expect(adapter.definitions).toHaveProperty(name);
      }
    }
  });
});

// Columns claim these names in database order, so a name that symbol naming changes
// could collide with another one and get a suffix that depends on that order:
describe('adapter definition names', () => {
  it.each([
    ['PostgreSQL', new PostgresAdapter()],
    ['MySQL', new MysqlAdapter()],
    ['MSSQL', new MssqlAdapter()],
    ['SQLite', new SqliteAdapter()],
    ['libSQL', new LibsqlAdapter()],
    ['Bun SQLite', new KyselyBunSqliteAdapter()],
  ])('%s should keep every definition name unchanged', (_name, adapter) => {
    const symbols = new SymbolCollection();
    const definitions = { ...GLOBAL_DEFINITIONS, ...adapter.definitions };

    for (const [name, node] of Object.entries(definitions)) {
      expect(symbols.set(name, { node, type: 'Definition' })).toBe(name);
    }
  });
});

import type {
  Kysely,
  ColumnMetadata as KyselyColumnMetaData,
  TableMetadata as KyselyTableMetadata,
} from 'kysely';
import { sql } from 'kysely';
import { EnumCollection } from '../../enum-collection';
import type { IntrospectOptions } from '../../introspector';
import { Introspector } from '../../introspector';
import type { ColumnMetadata } from '../../metadata/column-metadata';
import { DatabaseMetadata } from '../../metadata/database-metadata';
import type { TableMetadata } from '../../metadata/table-metadata';
import { TableMatcher } from '../../table-matcher';
import type { PostgresDB } from './postgres-db';

export type PostgresDomainInspector = {
  rootType: string;
  rootTypeSchema?: string;
  typeName: string;
  typeSchema: string;
};

/** Maps `<schema>.<array type name>` to the name of the element type. */
export type PostgresArrayTypes = Map<string, string>;

export type TableReference = {
  schema?: string;
  name: string;
};

export type PostgresIntrospectorOptions = {
  defaultSchemas?: string[];
  domains?: boolean;
  partitions?: boolean;
};

export class PostgresIntrospector extends Introspector<PostgresDB> {
  protected readonly options: PostgresIntrospectorOptions;

  constructor(options?: PostgresIntrospectorOptions) {
    super();

    this.options = {
      defaultSchemas:
        options?.defaultSchemas && options.defaultSchemas.length > 0
          ? options.defaultSchemas
          : ['public'],
      domains: options?.domains ?? true,
      partitions: options?.partitions,
    };
  }

  createDatabaseMetadata({
    arrayTypes,
    domains,
    enums,
    partitions,
    tables: rawTables,
  }: {
    /** When omitted, types whose name starts with `_` are treated as arrays. */
    arrayTypes?: PostgresArrayTypes;
    domains: PostgresDomainInspector[];
    enums: EnumCollection;
    partitions: TableReference[];
    tables: KyselyTableMetadata[];
  }) {
    const tables = rawTables
      .map((table): TableMetadata => {
        const columns = table.columns.map((column): ColumnMetadata => {
          const domain = this.#findDomain(column, domains);
          const rootType = domain?.rootType ?? column.dataType;
          const rootTypeSchema =
            domain?.rootTypeSchema ?? column.dataTypeSchema;
          const elementType = arrayTypes
            ? arrayTypes.get(`${rootTypeSchema}.${rootType}`)
            : rootType.startsWith('_')
              ? rootType.slice(1)
              : undefined;
          const isArray = elementType !== undefined;
          const dataType = elementType ?? rootType;
          const enumValues = enums.get(
            `${rootTypeSchema ?? this.options.defaultSchemas}.${dataType}`,
          );

          return {
            comment: column.comment ?? null,
            dataType,
            dataTypeSchema: column.dataTypeSchema,
            enumValues,
            hasDefaultValue: column.hasDefaultValue,
            isArray,
            isAutoIncrementing: column.isAutoIncrementing,
            isNullable: column.isNullable,
            name: column.name,
          };
        });

        const isPartition = partitions.some((partition) => {
          return (
            partition.schema === table.schema && partition.name === table.name
          );
        });

        return {
          columns,
          isPartition,
          isView: table.isView,
          name: table.name,
          schema: table.schema,
        };
      })
      .filter((table) => {
        return this.options.partitions ? true : !table.isPartition;
      });

    return new DatabaseMetadata({ enums, tables });
  }

  #findDomain(
    column: KyselyColumnMetaData,
    domains: PostgresDomainInspector[],
  ) {
    return domains.find((domain) => {
      return (
        domain.typeName === column.dataType &&
        domain.typeSchema === column.dataTypeSchema
      );
    });
  }

  getRootType(
    column: KyselyColumnMetaData,
    domains: PostgresDomainInspector[],
  ) {
    return this.#findDomain(column, domains)?.rootType ?? column.dataType;
  }

  async introspect(options: IntrospectOptions<PostgresDB>) {
    const [tables, arrayTypes, domains, enums, partitions, materializedViews] =
      await Promise.all([
        this.getTables(options),
        this.introspectArrayTypes(options.db),
        this.introspectDomains(options.db),
        this.introspectEnums(options.db),
        this.introspectPartitions(options.db),
        this.introspectMaterializedViews(options),
      ]);

    const allTables = [...tables, ...materializedViews];

    return this.createDatabaseMetadata({
      arrayTypes,
      enums,
      domains,
      partitions,
      tables: allTables,
    });
  }

  /**
   * Finds the real array types, instead of guessing from a leading `_` in the
   * name, which a user-defined type can also have. Only the element type's own
   * array type counts, which leaves out vector types like `int2vector`.
   */
  async introspectArrayTypes(db: Kysely<PostgresDB>) {
    const result = await sql<{
      elementName: string;
      name: string;
      schema: string;
    }>`
      select
        n.nspname as "schema",
        t.typname as "name",
        e.typname as "elementName"
      from pg_type as t
      join pg_type as e on e.oid = t.typelem and e.typarray = t.oid
      join pg_namespace as n on n.oid = t.typnamespace;
    `.execute(db);

    const arrayTypes: PostgresArrayTypes = new Map();

    for (const row of result.rows) {
      arrayTypes.set(`${row.schema}.${row.name}`, row.elementName);
    }

    return arrayTypes;
  }

  async introspectDomains(db: Kysely<PostgresDB>) {
    if (!this.options.domains) {
      return [];
    }

    const result = await sql<PostgresDomainInspector>`
      with recursive domain_hierarchy as (
        select oid, typbasetype
        from pg_type
        where typtype = 'd'
        and 'information_schema'::regnamespace::oid <> typnamespace

        union all

        select dh.oid, t.typbasetype
        from domain_hierarchy as dh
        join pg_type as t ON t.oid = dh.typbasetype
      )

      -- Schema names come from pg_namespace, since a regnamespace cast to text
      -- quotes names like "My Schema", which then never match a column's schema.
      select
        t.typname as "typeName",
        tn.nspname as "typeSchema",
        bt.typname as "rootType",
        btn.nspname as "rootTypeSchema"
      from domain_hierarchy as dh
      join pg_type as t on dh.oid = t.oid
      join pg_namespace as tn on tn.oid = t.typnamespace
      join pg_type as bt on dh.typbasetype = bt.oid
      join pg_namespace as btn on btn.oid = bt.typnamespace
      where bt.typbasetype = 0;
    `.execute(db);

    return result.rows;
  }

  async introspectEnums(db: Kysely<PostgresDB>) {
    const enums = new EnumCollection();

    const rows = await db
      .withoutPlugins()
      .selectFrom('pg_type as type')
      .innerJoin('pg_enum as enum', 'type.oid', 'enum.enumtypid')
      .innerJoin(
        'pg_catalog.pg_namespace as namespace',
        'namespace.oid',
        'type.typnamespace',
      )
      .select([
        'namespace.nspname as schemaName',
        'type.typname as enumName',
        'enum.enumlabel as enumValue',
      ])
      .execute();

    for (const row of rows) {
      enums.add(`${row.schemaName}.${row.enumName}`, row.enumValue);
    }

    return enums;
  }

  async introspectPartitions(db: Kysely<PostgresDB>) {
    const result = await sql<TableReference>`
      select pg_namespace.nspname as schema, pg_class.relname as name
      from pg_inherits
      join pg_class on pg_inherits.inhrelid = pg_class.oid
      join pg_namespace on pg_namespace.oid = pg_class.relnamespace;
    `.execute(db);

    return result.rows;
  }

  async introspectMaterializedViews(
    options: IntrospectOptions<PostgresDB>,
  ): Promise<KyselyTableMetadata[]> {
    const db = options.db;

    const materializedViews = await db.withoutPlugins().executeQuery<{
      table_schema: string;
      table_name: string;
      column_name: string;
      ordinal_position: number;
      column_default: string | null;
      is_nullable: 'YES' | 'NO';
      data_type: string;
      udt_schema: string;
      udt_name: string;
      column_comment: string | null;
    }>(
      sql`
        select
          n.nspname as table_schema,
          c.relname as table_name,
          a.attname as column_name,
          a.attnum as ordinal_position,
          pg_get_expr(ad.adbin, ad.adrelid) as column_default,
          case when a.attnotnull then 'NO' else 'YES' end as is_nullable,
          t.typname as data_type,
          tn.nspname as udt_schema,
          t.typname as udt_name,
          col_description(c.oid, a.attnum) as column_comment
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a on a.attrelid = c.oid
        join pg_type t on t.oid = a.atttypid
        join pg_namespace tn on tn.oid = t.typnamespace
        left join pg_attrdef ad on ad.adrelid = c.oid and ad.adnum = a.attnum
        where c.relkind = 'm'
          and a.attnum > 0
          and not a.attisdropped
        order by n.nspname, c.relname, a.attnum;
      `.compile(db),
    );

    const tableMap = new Map<string, KyselyTableMetadata>();

    for (const row of materializedViews.rows) {
      const tableKey = `${row.table_schema}.${row.table_name}`;

      let table = tableMap.get(tableKey);
      if (!table) {
        table = {
          name: row.table_name,
          schema: row.table_schema,
          isView: true,
          columns: [],
        };
        tableMap.set(tableKey, table);
      }

      const isAutoIncrementing =
        row.column_default?.includes('nextval') ?? false;

      table.columns.push({
        name: row.column_name,
        dataType: row.udt_name,
        dataTypeSchema: row.udt_schema,
        isNullable: row.is_nullable === 'YES',
        isAutoIncrementing,
        hasDefaultValue: row.column_default !== null,
        comment: row.column_comment ?? undefined,
      });
    }

    let tables = Array.from(tableMap.values());

    if (options.includePattern) {
      const tableMatcher = new TableMatcher(options.includePattern);
      tables = tables.filter(({ name, schema }) =>
        tableMatcher.match(schema, name),
      );
    }

    if (options.excludePattern) {
      const tableMatcher = new TableMatcher(options.excludePattern);
      tables = tables.filter(
        ({ name, schema }) => !tableMatcher.match(schema, name),
      );
    }

    return tables;
  }
}

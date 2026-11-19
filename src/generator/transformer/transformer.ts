import type { EnumCollection } from '../../introspector/enum-collection';
import type { ColumnMetadata } from '../../introspector/metadata/column-metadata';
import type { DatabaseMetadata } from '../../introspector/metadata/database-metadata';
import type { TableMetadata } from '../../introspector/metadata/table-metadata';
import type { Definitions, Imports, Scalars } from '../adapter';
import { AliasDeclarationNode } from '../ast/alias-declaration-node';
import { ArrayExpressionNode } from '../ast/array-expression-node';
import { ExportStatementNode } from '../ast/export-statement-node';
import type { ExpressionNode } from '../ast/expression-node';
import { GenericExpressionNode } from '../ast/generic-expression-node';
import { IdentifierNode, TableIdentifierNode } from '../ast/identifier-node';
import { ImportClauseNode } from '../ast/import-clause-node';
import { ImportStatementNode } from '../ast/import-statement-node';
import { InterfaceDeclarationNode } from '../ast/interface-declaration-node';
import { LiteralNode } from '../ast/literal-node';
import { ModuleReferenceNode } from '../ast/module-reference-node';
import { ObjectExpressionNode } from '../ast/object-expression-node';
import { PropertyNode } from '../ast/property-node';
import { RawExpressionNode } from '../ast/raw-expression-node';
import { RuntimeEnumDeclarationNode } from '../ast/runtime-enum-declaration-node';
import type { TemplateNode } from '../ast/template-node';
import { UnionExpressionNode } from '../ast/union-expression-node';
import type { GeneratorDialect } from '../dialect';
import { PostgresDialect } from '../dialects/postgres/postgres-dialect';
import type { RuntimeEnumsStyle } from '../generator/runtime-enums-style';
import { typeExpressionParser } from '../parser/type-expression-parser';
import { toKyselyCamelCase } from '../utils/case-converter';
import { compareStrings } from '../utils/compare-strings';
import { get } from '../utils/get';
import { GLOBAL_DEFINITIONS } from './definitions';
import { GLOBAL_IMPORTS } from './imports';
import type { SymbolNode } from './symbol-collection';
import { SymbolCollection } from './symbol-collection';

export type CamelCaseCollision = {
  names: string[];
  result: string;
  table?: string;
};

export type ColumnOverrides = Record<string, ExpressionNode | string>;

export type Overrides = {
  /**
   * Specifies type overrides for columns.
   *
   * @example
   * ```ts
   * // Allows overriding of columns to be a type-safe JSON column:
   * {
   *   columns: {
   *     "<table_name>.<column_name>": new JsonColumnType(
   *       new RawExpressionNode("{ postalCode: string; street: string; city: string }")
   *     ),
   *   }
   * }
   * ```
   */
  columns?: ColumnOverrides;
};

type TransformContext = {
  camelCase: boolean;
  customImports: Record<string, string> | undefined;
  defaultScalar: ExpressionNode;
  defaultSchemas: string[];
  definitions: Definitions;
  dialect: GeneratorDialect;
  /** Enums referenced by columns, named once all columns are transformed. */
  enumReferences: Map<
    string,
    { identifiers: IdentifierNode[]; name: string; symbol: SymbolNode }
  >;
  enums: EnumCollection;
  imports: Imports;
  metadata: DatabaseMetadata;
  overrides: Overrides | undefined;
  runtimeEnums: boolean | RuntimeEnumsStyle;
  scalars: Scalars;
  symbols: SymbolCollection;
  typeMapping: Record<string, string> | undefined;
};

export type TransformOptions = {
  camelCase?: boolean;
  customImports?: Record<string, string>;
  defaultSchemas?: string[];
  dialect: GeneratorDialect;
  metadata: DatabaseMetadata;
  overrides?: Overrides;
  runtimeEnums?: boolean | RuntimeEnumsStyle;
  typeMapping?: Record<string, string>;
};

const POSTGRES_RANGE_TYPES = new Set([
  'datemultirange',
  'daterange',
  'int4multirange',
  'int4range',
  'int8multirange',
  'int8range',
  'nummultirange',
  'numrange',
  'tsmultirange',
  'tsrange',
  'tstzmultirange',
  'tstzrange',
]);

/**
 * Built-in definitions and imports are keyed by their exact name, since columns
 * refer to them by that name. Tables and database types get their own prefixed
 * keys, so an equal id never makes two of them share one symbol.
 */
const getTableSymbolId = (identifier: string) => `table:${identifier}`;

const getTypeSymbolId = (symbolId: string) => `type:${symbolId}`;

const collectSymbol = (name: string, context: TransformContext) => {
  const definition = get(context.definitions, name);
  if (definition) {
    if (context.symbols.has(name)) {
      return;
    }

    context.symbols.set(name, { node: definition, type: 'Definition' });
    collectSymbols(definition, context);
    return;
  }

  const moduleReference = get(context.imports, name);
  if (moduleReference) {
    if (context.symbols.has(name)) {
      return;
    }

    context.symbols.set(name, {
      node: moduleReference,
      type: 'ModuleReference',
    });
  }
};

const collectSymbols = (
  node: ExpressionNode | TemplateNode,
  context: TransformContext,
) => {
  switch (node.type) {
    case 'ArrayExpression':
      collectSymbols(node.values, context);
      break;
    case 'ExtendsClause':
      collectSymbols(node.extendsType, context);
      collectSymbols(node.trueType, context);
      collectSymbols(node.falseType, context);
      break;
    case 'GenericExpression': {
      collectSymbol(node.name, context);

      for (const arg of node.args) {
        collectSymbols(arg, context);
      }

      break;
    }
    case 'Identifier':
      collectSymbol(node.name, context);
      break;
    case 'InferClause':
      break;
    case 'Literal':
      break;
    case 'MappedType':
      collectSymbols(node.value, context);
      break;
    case 'ObjectExpression':
      for (const property of node.properties) {
        collectSymbols(property.value, context);
      }

      break;
    case 'RawExpression': {
      // Use TypeScript AST parser to extract all type identifiers from the expression
      // This properly handles complex cases like "JSONColumnType<CustomType>"
      // and correctly identifies all referenced types
      const typeIdentifiers = typeExpressionParser.extractTypeIdentifiers(
        node.expression,
      );
      for (const identifier of typeIdentifiers) {
        collectSymbol(identifier, context);
      }
      break;
    }
    case 'Template':
      collectSymbols(node.expression, context);
      break;
    case 'UnionExpression':
      for (const arg of node.args) {
        collectSymbols(arg, context);
      }

      break;
  }
};

const createContext = (options: TransformOptions): TransformContext => {
  const customImports = options.customImports || {};
  const customImportNodes: Imports = {};

  // Convert custom imports to `ModuleReferenceNode` instances:
  for (const [name, moduleSpec] of Object.entries(customImports)) {
    // Parse the `#` syntax for named imports:
    const isSubpathImport = moduleSpec[0] === '#' ? 1 : undefined;
    const hashIndex = moduleSpec.indexOf('#', isSubpathImport);

    if (hashIndex === -1) {
      customImportNodes[name] = new ModuleReferenceNode(moduleSpec);
    } else {
      const modulePath = moduleSpec.slice(0, hashIndex);
      const sourceName = moduleSpec.slice(hashIndex + 1);
      customImportNodes[name] = new ModuleReferenceNode(modulePath, sourceName);
    }
  }

  return {
    camelCase: !!options.camelCase,
    customImports: options.customImports,
    defaultScalar:
      options.dialect.adapter.defaultScalar ?? new IdentifierNode('unknown'),
    defaultSchemas:
      options.defaultSchemas && options.defaultSchemas.length > 0
        ? options.defaultSchemas
        : options.dialect.adapter.defaultSchemas,
    definitions: {
      ...GLOBAL_DEFINITIONS,
      ...options.dialect.adapter.definitions,
    },
    dialect: options.dialect,
    enumReferences: new Map(),
    enums: options.metadata.enums,
    imports: {
      ...GLOBAL_IMPORTS,
      ...options.dialect.adapter.imports,
      ...customImportNodes,
    },
    metadata: options.metadata,
    overrides: options.overrides,
    runtimeEnums: options.runtimeEnums ?? false,
    scalars: {
      ...options.dialect.adapter.scalars,
    },
    symbols: new SymbolCollection(),
    typeMapping: options.typeMapping,
  };
};

const createDatabaseExportNode = (context: TransformContext) => {
  const tableProperties: PropertyNode[] = [];

  for (const table of context.metadata.tables) {
    const identifier = getTableIdentifier(table, context);
    const symbolName = context.symbols.getName(getTableSymbolId(identifier));

    if (symbolName) {
      const value = new TableIdentifierNode(symbolName);
      const tableProperty = new PropertyNode(identifier, value);
      tableProperties.push(tableProperty);
    }
  }

  tableProperties.sort((a, b) => compareStrings(a.key, b.key));

  const body = new ObjectExpressionNode(tableProperties);
  const argument = new InterfaceDeclarationNode(new IdentifierNode('DB'), body);
  return new ExportStatementNode(argument);
};

const createRuntimeEnumDefinitionNodes = (context: TransformContext) => {
  const exportStatements: ExportStatementNode[] = [];

  for (const { symbol } of context.symbols.entries()) {
    if (symbol.type !== 'RuntimeEnumDefinition') {
      continue;
    }

    const exportStatement = new ExportStatementNode(symbol.node);
    exportStatements.push(exportStatement);
  }

  return exportStatements.sort((a, b) => {
    return compareStrings(a.argument.id.name, b.argument.id.name);
  });
};

const createDefinitionNodes = (context: TransformContext) => {
  const definitionNodes: ExportStatementNode[] = [];

  for (const { name, symbol } of context.symbols.entries()) {
    if (symbol.type !== 'Definition') {
      continue;
    }

    const argument = new AliasDeclarationNode(name, symbol.node);
    const definitionNode = new ExportStatementNode(argument);
    definitionNodes.push(definitionNode);
  }

  return definitionNodes.sort((a, b) =>
    compareStrings(a.argument.id.name, b.argument.id.name),
  );
};

const createImportNodes = (context: TransformContext) => {
  const imports: Record<string, ImportClauseNode[] | undefined> = {};
  const importNodes: ImportStatementNode[] = [];

  for (const { id, name, symbol } of context.symbols.entries()) {
    if (symbol.type !== 'ModuleReference') {
      continue;
    }

    // Handle named imports with source name:
    const importName = symbol.node.sourceName || id;
    const alias = symbol.node.sourceName
      ? importName === name
        ? null
        : // If the source name equals the desired name, no alias is needed:
          name
      : name === id
        ? null
        : name;

    (imports[symbol.node.name] ??= []).push(
      new ImportClauseNode(importName, alias),
    );
  }

  for (const [moduleName, symbolImports] of Object.entries(imports)) {
    importNodes.push(new ImportStatementNode(moduleName, symbolImports!));
  }

  return importNodes.sort((a, b) => compareStrings(a.moduleName, b.moduleName));
};

const getTableIdentifier = (
  table: TableMetadata,
  context: TransformContext,
) => {
  return transformName(getTableName(table, context.defaultSchemas), context);
};

const getTableName = (table: TableMetadata, defaultSchemas: string[]) => {
  return table.schema &&
    defaultSchemas.length > 0 &&
    !defaultSchemas.includes(table.schema)
    ? `${table.schema}.${table.name}`
    : table.name;
};

/**
 * Finds tables and columns that get the same name when camel-cased. Kysely's
 * `CamelCasePlugin` maps all of them to the same SQL name, so only one of each
 * group can be queried.
 */
export const findCamelCaseCollisions = (
  options: Pick<TransformOptions, 'defaultSchemas' | 'dialect' | 'metadata'>,
) => {
  const defaultSchemas = options.defaultSchemas?.length
    ? options.defaultSchemas
    : options.dialect.adapter.defaultSchemas;
  const collisions: CamelCaseCollision[] = [];

  const collect = (names: string[], table?: string) => {
    const groups = new Map<string, Set<string>>();

    for (const name of names) {
      const result = toKyselyCamelCase(name);
      groups.set(result, (groups.get(result) ?? new Set()).add(name));
    }

    for (const [result, group] of groups) {
      if (group.size > 1) {
        collisions.push({ names: [...group], result, table });
      }
    }
  };

  collect(
    options.metadata.tables.map((table) => getTableName(table, defaultSchemas)),
  );

  for (const table of options.metadata.tables) {
    collect(
      table.columns.map((column) => column.name),
      getTableName(table, defaultSchemas),
    );
  }

  return collisions;
};

const isPostgresRangeType = (dataType: string, context: TransformContext) => {
  return (
    context.dialect.adapter.constructor.name === 'PostgresAdapter' &&
    POSTGRES_RANGE_TYPES.has(dataType)
  );
};

const transformColumn = ({
  column,
  context,
  table,
}: {
  column: ColumnMetadata;
  context: TransformContext;
  table: TableMetadata;
}) => {
  const overrides = context.overrides?.columns;
  const isDefaultSchema =
    !!table.schema && context.defaultSchemas.includes(table.schema);
  const path = `${table.name}.${column.name}`;
  const override =
    context.dialect instanceof PostgresDialect
      ? isDefaultSchema
        ? (overrides?.[`${table.schema}.${path}`] ?? overrides?.[path])
        : overrides?.[`${table.schema}.${path}`]
      : overrides?.[path];

  if (override) {
    const node =
      typeof override === 'string'
        ? typeExpressionParser.parse(override)
        : unionize([
            override,
            ...(column.isNullable ? [new IdentifierNode('null')] : []),
          ]);

    collectSymbols(node, context);

    return node;
  }

  let args = transformColumnToArgs(column, context);

  if (column.isArray) {
    const unionizedArgs = unionize(args);
    const isSimpleNode =
      unionizedArgs.type === 'Identifier' &&
      ['boolean', 'number', 'string'].includes(unionizedArgs.name);
    args = isSimpleNode
      ? [new ArrayExpressionNode(unionizedArgs)]
      : [new GenericExpressionNode('ArrayType', [unionizedArgs])];
  }

  if (column.isNullable) {
    args.push(new IdentifierNode('null'));
  }

  let node = unionize(args);

  const isGenerated = column.hasDefaultValue || column.isAutoIncrementing;

  if (isGenerated) {
    node = new GenericExpressionNode('Generated', [node]);
  }

  collectSymbols(node, context);

  return node;
};

const transformColumnToArgs = (
  column: ColumnMetadata,
  context: TransformContext,
) => {
  const dataType = column.dataType.toLowerCase();

  // Check type mapping first:
  const mappedType = get(context.typeMapping ?? {}, dataType);

  if (mappedType) {
    // Used as a unique identifier for the data type:
    const schema = column.dataTypeSchema ?? context.defaultSchemas;
    const dataTypeId = `${schema}.${dataType}`;

    // Only apply mapping if this is a known type in the dialect:
    const isKnownType =
      get(context.scalars, dataType) ||
      context.enums.has(dataTypeId) ||
      isPostgresRangeType(dataType, context);

    if (isKnownType) {
      // Check if the mapped type references a custom import:
      const lastDotIndex = mappedType.lastIndexOf('.');

      if (lastDotIndex !== -1) {
        // It's a namespaced type like "Temporal.Instant":
        const namespace = mappedType.slice(0, Math.max(0, lastDotIndex));
        collectSymbol(namespace, context);
      }

      return [new RawExpressionNode(mappedType)];
    }
  }

  // Used as a unique identifier for the data type:
  const schema = column.dataTypeSchema ?? context.defaultSchemas;
  const dataTypeId = `${schema}.${dataType}`;

  // Used for serializing the name of the symbol:
  const symbolId =
    column.dataTypeSchema &&
    context.defaultSchemas.length > 0 &&
    !context.defaultSchemas.includes(column.dataTypeSchema)
      ? `${column.dataTypeSchema}.${dataType}`
      : dataType;

  const enumValues = context.enums.get(dataTypeId);

  if (enumValues) {
    return [referenceEnum(symbolId, enumValues, context)];
  }

  if (column.enumValues) {
    return transformEnum(column.enumValues);
  }

  const scalarNode = get(context.scalars, dataType);

  if (scalarNode) {
    return [scalarNode];
  }

  return [context.defaultScalar];
};

/**
 * Returns an identifier for an enum type. It is named later, by
 * `nameEnumReferences`, so that built-in definitions keep their names.
 */
const referenceEnum = (
  symbolId: string,
  enumValues: string[],
  context: TransformContext,
) => {
  const id = getTypeSymbolId(symbolId);
  let reference = context.enumReferences.get(id);

  if (!reference) {
    const symbol: SymbolNode = context.runtimeEnums
      ? {
          node: new RuntimeEnumDeclarationNode(symbolId, enumValues, {
            identifierStyle:
              context.runtimeEnums === 'screaming-snake-case'
                ? 'screaming-snake-case'
                : 'kysely-pascal-case',
          }),
          type: 'RuntimeEnumDefinition',
        }
      : { node: unionize(transformEnum(enumValues)), type: 'Definition' };

    reference = { identifiers: [], name: symbolId, symbol };
    context.enumReferences.set(id, reference);
  }

  // An empty name matches no definition or import while symbols are collected.
  const identifier = new IdentifierNode('');
  reference.identifiers.push(identifier);
  return identifier;
};

/**
 * Names the referenced enums. This runs after every column is transformed, so
 * the definitions and imports that columns refer to by name have already
 * claimed their names, and an enum such as `interval` cannot take them.
 */
const nameEnumReferences = (context: TransformContext) => {
  const ids = [...context.enumReferences.keys()].sort(compareStrings);

  for (const id of ids) {
    const { identifiers, name, symbol } = context.enumReferences.get(id)!;
    const symbolName = context.symbols.set(id, symbol, { name });

    if (symbol.type === 'RuntimeEnumDefinition') {
      symbol.node.id.name = symbolName;
    }

    for (const identifier of identifiers) {
      identifier.name = symbolName;
    }
  }
};

const transformEnum = (enumValues: string[]) => {
  return enumValues.map((enumValue) => new LiteralNode(enumValue));
};

const transformName = (name: string, context: TransformContext) => {
  return context.camelCase ? toKyselyCamelCase(name) : name;
};

const transformTables = (context: TransformContext) => {
  const tableNodes: ExportStatementNode[] = [];

  // Names are claimed in a fixed order, so the output does not depend on the
  // order the database returns tables and columns in. Built-in definitions and
  // imports claim their names first, then enums, then tables, so a database
  // object never takes a name that a column type refers to.
  const sortedTables = [...context.metadata.tables].sort((a, b) => {
    return (
      compareStrings(
        getTableIdentifier(a, context),
        getTableIdentifier(b, context),
      ) ||
      compareStrings(
        `${a.schema ?? ''}.${a.name}`,
        `${b.schema ?? ''}.${b.name}`,
      )
    );
  });
  const columnValues = new Map<TableMetadata, ExpressionNode[]>();

  for (const table of sortedTables) {
    const values: ExpressionNode[] = [];
    const indexedColumns = table.columns
      .map((column, index) => ({ column, index }))
      .sort((a, b) => compareStrings(a.column.name, b.column.name));

    for (const { column, index } of indexedColumns) {
      values[index] = transformColumn({ column, context, table });
    }

    columnValues.set(table, values);
  }

  nameEnumReferences(context);

  const tableSymbolNames = new Map<TableMetadata, string>();

  for (const table of sortedTables) {
    const identifier = getTableIdentifier(table, context);
    tableSymbolNames.set(
      table,
      context.symbols.set(
        getTableSymbolId(identifier),
        { type: 'Table' },
        { name: identifier },
      ),
    );
  }

  for (const table of context.metadata.tables) {
    const values = columnValues.get(table)!;
    const tableProperties = table.columns.map((column, index) => {
      const key = transformName(column.name, context);
      return new PropertyNode(key, values[index]!, column.comment);
    });

    const expression = new ObjectExpressionNode(tableProperties);
    const tableNode = new ExportStatementNode(
      new InterfaceDeclarationNode(
        new TableIdentifierNode(tableSymbolNames.get(table)!),
        expression,
      ),
    );
    tableNodes.push(tableNode);
  }

  tableNodes.sort((a, b) =>
    compareStrings(a.argument.id.name, b.argument.id.name),
  );

  return tableNodes;
};

const unionize = (args: ExpressionNode[]) => {
  switch (args.length) {
    case 0:
      return new IdentifierNode('never');
    case 1:
      return args[0]!;
    default:
      return new UnionExpressionNode(args);
  }
};

export const transform = (options: TransformOptions) => {
  const context = createContext(options);
  const tableNodes = transformTables(context);
  const importNodes = createImportNodes(context);
  const runtimeEnumDefinitionNodes = createRuntimeEnumDefinitionNodes(context);
  const definitionNodes = createDefinitionNodes(context);
  const databaseNode = createDatabaseExportNode(context);

  return [
    ...importNodes,
    ...runtimeEnumDefinitionNodes,
    ...definitionNodes,
    ...tableNodes,
    databaseNode,
  ];
};

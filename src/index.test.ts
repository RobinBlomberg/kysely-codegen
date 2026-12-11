import * as api from './index';

describe('public API', () => {
  it.each([
    'Cli',
    'ConfigError',
    'ConnectionStringParser',
    'DiffChecker',
    'Logger',
    'PostgresAdapter',
    'PostgresDialect',
    'MysqlDialect',
    'MssqlAdapter',
    'MssqlDialect',
    'SqliteDialect',
    'LibsqlDialect',
    'TypeScriptSerializer',
    'defineConfig',
    'generate',
    'getDialect',
    'serializeFromMetadata',
    'transform',
    'IdentifierNode',
    'RawExpressionNode',
    'LiteralNode',
    'UnionExpressionNode',
    'ObjectExpressionNode',
    'ArrayExpressionNode',
    'GenericExpressionNode',
    'JsonColumnTypeNode',
    'ColumnTypeNode',
    'ModuleReferenceNode',
    'RuntimeEnumDeclarationNode',
    'DatabaseMetadata',
    'TableMetadata',
    'ColumnMetadata',
    'EnumCollection',
  ])('should export %s', (name) => {
    expect(api).toHaveProperty(name);
    expect((api as Record<string, unknown>)[name]).toBeDefined();
  });

  it('should be usable to run a custom config end to end', async () => {
    const output = await new api.Cli().run({
      argv: [],
      config: defineSqliteConfig(),
    });

    expect(output).toContain('export interface DB {');
  });
});

const defineSqliteConfig = () =>
  api.defineConfig({
    dialect: 'sqlite',
    logLevel: 'silent',
    outFile: null,
    url: ':memory:',
  });

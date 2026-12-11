import { KyselyBunSqliteIntrospectorDialect } from './kysely-bun-sqlite-dialect';

describe(KyselyBunSqliteIntrospectorDialect.name, () => {
  it('should refuse to create a connection outside of Bun', async () => {
    const dialect = new KyselyBunSqliteIntrospectorDialect();

    await expect(
      dialect.createKyselyDialect({ connectionString: ':memory:' }),
    ).rejects.toThrow(
      new ReferenceError(
        "Dialect 'kysely-bun-sqlite' is only available in a Bun environment.",
      ),
    );
  });
});

import { LibsqlIntrospectorDialect } from './libsql-dialect';

const constructorCalls = vi.hoisted(() => [] as unknown[]);

vi.mock('@libsql/kysely-libsql', () => ({
  LibsqlDialect: class {
    constructor(options: unknown) {
      constructorCalls.push(options);
    }
  },
}));

describe(LibsqlIntrospectorDialect.name, () => {
  const dialect = new LibsqlIntrospectorDialect();

  beforeEach(() => {
    constructorCalls.length = 0;
  });

  it('should pass a plain URL through unchanged', async () => {
    await dialect.createKyselyDialect({
      connectionString: 'libsql://localhost:8080?tls=0',
    });

    expect(constructorCalls).toEqual([
      { url: 'libsql://localhost:8080?tls=0' },
    ]);
  });

  it('should move the username into the auth token and strip it from the URL', async () => {
    await dialect.createKyselyDialect({
      connectionString: 'libsql://my-token@host.example.com:8080/db',
    });

    expect(constructorCalls).toEqual([
      { authToken: 'my-token', url: 'libsql://host.example.com:8080/db' },
    ]);
  });

  it('should keep the query string when extracting the token', async () => {
    await dialect.createKyselyDialect({
      connectionString: 'libsql://tok@host:8080?tls=0',
    });

    expect(constructorCalls).toEqual([
      { authToken: 'tok', url: 'libsql://host:8080?tls=0' },
    ]);
  });

  it('should reject a malformed URL when no token is present', async () => {
    // A bare path is not a valid URL, so extraction fails before the driver is created.
    await expect(
      dialect.createKyselyDialect({ connectionString: 'not a url' }),
    ).rejects.toThrow(TypeError);
    expect(constructorCalls).toEqual([]);
  });
});

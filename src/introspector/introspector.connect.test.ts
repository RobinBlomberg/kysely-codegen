import type { Dialect } from 'kysely';
import {
  DummyDriver,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from 'kysely';
import type { CreateKyselyDialectOptions } from './dialect';
import { IntrospectorDialect } from './dialect';
import { Introspector } from './introspector';

class StubIntrospector extends Introspector<any> {
  introspect(): Promise<never> {
    return Promise.reject(new Error('not used'));
  }
}

const createKyselyDialect = (): Dialect => ({
  createAdapter: () => new PostgresAdapter(),
  createDriver: () => new DummyDriver(),
  createIntrospector: (db) => new PostgresIntrospector(db),
  createQueryCompiler: () => new PostgresQueryCompiler(),
});

class StubDialect extends IntrospectorDialect {
  readonly introspector = new StubIntrospector();
  readonly createKyselyDialectMock = vi.fn(
    (_options: CreateKyselyDialectOptions) =>
      Promise.resolve(createKyselyDialect()),
  );

  async createKyselyDialect(options: CreateKyselyDialectOptions) {
    return await this.createKyselyDialectMock(options);
  }
}

describe(`${Introspector.name}.connect`, () => {
  const connectionString = 'stub://connection';

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const stubConnectionCheck = (impl: () => Promise<unknown>) =>
    vi
      .spyOn(
        Introspector.prototype as unknown as {
          establishDatabaseConnection: () => Promise<unknown>;
        },
        'establishDatabaseConnection',
      )
      .mockImplementation(impl);

  it('should try SSL first and return the connection on success', async () => {
    const dialect = new StubDialect();
    const check = stubConnectionCheck(() => Promise.resolve(undefined));

    const db = await dialect.introspector.connect({
      connectionString,
      dialect,
    });

    expect(db).toBeDefined();
    expect(check).toHaveBeenCalledTimes(1);
    expect(dialect.createKyselyDialectMock).toHaveBeenCalledOnce();
    expect(dialect.createKyselyDialectMock).toHaveBeenCalledWith({
      connectionString,
      ssl: true,
    });
  });

  it('should retry without SSL when the server rejects SSL', async () => {
    const dialect = new StubDialect();
    const check = stubConnectionCheck(() => Promise.resolve(undefined));
    check.mockRejectedValueOnce(
      new Error('The server does not support SSL connections'),
    );

    await dialect.introspector.connect({ connectionString, dialect });

    expect(
      dialect.createKyselyDialectMock.mock.calls.map(([o]) => o.ssl),
    ).toEqual([true, false]);
  });

  it('should not retry on an error unrelated to SSL', async () => {
    const dialect = new StubDialect();
    stubConnectionCheck(() =>
      Promise.reject(new Error('password authentication failed')),
    );

    await expect(
      dialect.introspector.connect({ connectionString, dialect }),
    ).rejects.toThrow('password authentication failed');
    expect(dialect.createKyselyDialectMock).toHaveBeenCalledOnce();
  });

  it('should not retry on a non-Error rejection', async () => {
    const dialect = new StubDialect();
    // eslint-disable-next-line prefer-promise-reject-errors -- non-Error rejection is the case under test
    stubConnectionCheck(() => Promise.reject('SSL'));

    await expect(
      dialect.introspector.connect({ connectionString, dialect }),
    ).rejects.toBe('SSL');
    expect(dialect.createKyselyDialectMock).toHaveBeenCalledOnce();
  });

  it('should throw when the connection also fails without SSL', async () => {
    const dialect = new StubDialect();
    stubConnectionCheck(() => Promise.reject(new Error('SSL required')));

    await expect(
      dialect.introspector.connect({ connectionString, dialect }),
    ).rejects.toThrow('SSL required');
    expect(dialect.createKyselyDialectMock).toHaveBeenCalledTimes(2);
  });

  it('should only treat "SSL" as a whole word as an SSL error', async () => {
    const dialect = new StubDialect();
    stubConnectionCheck(() =>
      Promise.reject(new Error('SSLv3 alert handshake failure')),
    );

    await expect(
      dialect.introspector.connect({ connectionString, dialect }),
    ).rejects.toThrow('SSLv3');
    expect(dialect.createKyselyDialectMock).toHaveBeenCalledOnce();
  });

  it('should propagate dialect creation failures', async () => {
    const dialect = new StubDialect();
    dialect.createKyselyDialectMock.mockRejectedValue(
      new Error('missing driver'),
    );

    await expect(
      dialect.introspector.connect({ connectionString, dialect }),
    ).rejects.toThrow('missing driver');
  });
});

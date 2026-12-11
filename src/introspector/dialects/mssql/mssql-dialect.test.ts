import { MssqlIntrospectorDialect } from './mssql-dialect';

type TediousConfig = {
  authentication: {
    options: { password?: string; userName?: string };
    type: string;
  };
  options: Record<string, unknown>;
  server: string;
};

const captured = vi.hoisted(() => ({
  dialectOptions: [] as {
    tedious: { connectionFactory: () => { config: TediousConfig } };
  }[],
}));

vi.mock('kysely', async (importOriginal) => ({
  ...(await importOriginal<typeof import('kysely')>()),
  MssqlDialect: class {
    constructor(options: (typeof captured.dialectOptions)[number]) {
      captured.dialectOptions.push(options);
    }
  },
}));

vi.mock('tedious', async (importOriginal) => ({
  ...(await importOriginal<typeof import('tedious')>()),
  Connection: class {
    readonly config: TediousConfig;

    constructor(config: TediousConfig) {
      this.config = config;
    }
  },
}));

describe(MssqlIntrospectorDialect.name, () => {
  const dialect = new MssqlIntrospectorDialect();

  const configFor = async (connectionString: string, ssl?: boolean) => {
    captured.dialectOptions.length = 0;
    await dialect.createKyselyDialect({ connectionString, ssl });
    return captured.dialectOptions[0]!.tedious.connectionFactory().config;
  };

  it('should use the default port and extract the credentials', async () => {
    const config = await configFor(
      'Server=db.example.com;Database=app;User Id=sa;Password=secret-value',
    );

    expect(config.server).toBe('db.example.com');
    expect(config.authentication).toEqual({
      options: { password: 'secret-value', userName: 'sa' },
      type: 'default',
    });
    expect(config.options).toMatchObject({
      database: 'app',
      instanceName: undefined,
      port: 1433,
    });
  });

  it('should parse a custom port after the server name', async () => {
    const config = await configFor(
      'Server=localhost,14330;Database=app;User Id=sa;Password=x',
    );

    expect(config.server).toBe('localhost');
    expect(config.options.port).toBe(14_330);
  });

  it('should use the instance name and omit the port for a named instance', async () => {
    const config = await configFor(
      'Server=localhost\\SQLEXPRESS;Database=app;User Id=sa;Password=x',
    );

    expect(config.server).toBe('localhost');
    expect(config.options.instanceName).toBe('SQLEXPRESS');
    expect(config.options.port).toBeUndefined();
  });

  it('should prefer the instance name over an explicit port', async () => {
    const config = await configFor(
      'Server=localhost\\SQLEXPRESS,1500;User Id=sa;Password=x',
    );

    expect(config.options.instanceName).toBe('SQLEXPRESS');
    expect(config.options.port).toBeUndefined();
  });

  it('should be case-insensitive about the connection string keys', async () => {
    const config = await configFor(
      'SERVER=localhost;DATABASE=app;USER ID=sa;PASSWORD=x',
    );

    expect(config.options.database).toBe('app');
    expect(config.authentication.options.userName).toBe('sa');
  });

  it('should encrypt by default and always trust the server certificate', async () => {
    const config = await configFor('Server=localhost;User Id=sa;Password=x');

    expect(config.options).toMatchObject({
      encrypt: true,
      trustServerCertificate: true,
    });
  });

  it('should honor ssl: false', async () => {
    const config = await configFor(
      'Server=localhost;User Id=sa;Password=x',
      false,
    );

    expect(config.options.encrypt).toBe(false);
  });

  it('should limit the pool to a single connection', async () => {
    captured.dialectOptions.length = 0;
    await dialect.createKyselyDialect({
      connectionString: 'Server=localhost;User Id=sa;Password=x',
    });

    expect(
      (captured.dialectOptions[0] as unknown as { tarn: { options: unknown } })
        .tarn.options,
    ).toEqual({ max: 1, min: 0 });
  });

  it('should reject a connection string without a server', async () => {
    await expect(
      dialect.createKyselyDialect({ connectionString: 'Database=app' }),
    ).rejects.toThrow(TypeError);
  });
});

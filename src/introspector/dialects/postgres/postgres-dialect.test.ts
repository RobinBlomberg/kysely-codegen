import pg from 'pg';
import { PostgresIntrospectorDialect } from './postgres-dialect';

const NUMERIC_OID = 1700;
const DATE_OID = 1082;

describe(PostgresIntrospectorDialect.name, () => {
  const poolOptions = async (
    options?: ConstructorParameters<typeof PostgresIntrospectorDialect>[0],
    ssl?: boolean,
  ) => {
    const pool = vi.spyOn(pg, 'Pool');

    try {
      await new PostgresIntrospectorDialect(options).createKyselyDialect({
        connectionString: 'postgres://user:password@localhost:1/database',
        ssl,
      });

      return pool.mock.calls[0]![0]!;
    } finally {
      pool.mockRestore();
    }
  };

  const getTypeParser = async (
    oid: number,
    options?: ConstructorParameters<typeof PostgresIntrospectorDialect>[0],
  ) => {
    const { types } = await poolOptions(options);
    return types!.getTypeParser(oid) as (value: string) => unknown;
  };

  const parseNumeric = async (
    value: string,
    options?: ConstructorParameters<typeof PostgresIntrospectorDialect>[0],
  ) => (await getTypeParser(NUMERIC_OID, options))(value);
  const parseDate = async (
    value: string,
    options?: ConstructorParameters<typeof PostgresIntrospectorDialect>[0],
  ) => (await getTypeParser(DATE_OID, options))(value);

  describe('numeric parser', () => {
    it('should leave numerics as strings by default', async () => {
      expect(await parseNumeric('1.50')).toBe('1.50');
    });

    it('should parse numerics as numbers with "number"', async () => {
      const options = { numericParser: 'number' } as const;

      expect(await parseNumeric('1.50', options)).toBe(1.5);
      expect(await parseNumeric('-7', options)).toBe(-7);
    });

    it('should return a number or a string depending on safety with "number-or-string"', async () => {
      const options = { numericParser: 'number-or-string' } as const;

      expect(await parseNumeric('42', options)).toBe(42);
      expect(await parseNumeric('-0.5', options)).toBe(-0.5);
      expect(await parseNumeric(String(Number.MAX_SAFE_INTEGER), options)).toBe(
        Number.MAX_SAFE_INTEGER,
      );
      expect(await parseNumeric('9007199254740993', options)).toBe(
        '9007199254740993',
      );
      expect(await parseNumeric('-9007199254740993', options)).toBe(
        '-9007199254740993',
      );
    });
  });

  describe('date parser', () => {
    it('should return Date objects by default', async () => {
      expect(await parseDate('2024-10-14')).toBeInstanceOf(Date);
    });

    it('should return the raw string with "string"', async () => {
      expect(await parseDate('2024-10-14', { dateParser: 'string' })).toBe(
        '2024-10-14',
      );
    });
  });

  it('should fall back to the global parsers for other types', async () => {
    const INT4_OID = 23;

    expect(await getTypeParser(INT4_OID)).toBe(
      pg.types.getTypeParser(INT4_OID),
    );
  });

  // pg's global parsers are shared with the host app.
  it('should not change the global parsers', async () => {
    const numeric = pg.types.getTypeParser(NUMERIC_OID);
    const date = pg.types.getTypeParser(DATE_OID);

    await poolOptions({ dateParser: 'string', numericParser: 'number' });

    expect(pg.types.getTypeParser(NUMERIC_OID)).toBe(numeric);
    expect(pg.types.getTypeParser(DATE_OID)).toBe(date);
  });

  describe('connection pool', () => {
    it('should pass the connection string through', async () => {
      expect(await poolOptions()).toMatchObject({
        connectionString: 'postgres://user:password@localhost:1/database',
      });
    });

    it('should enable SSL without certificate verification when requested', async () => {
      expect(await poolOptions(undefined, true)).toMatchObject({
        ssl: { rejectUnauthorized: false },
      });
    });

    it('should disable SSL when not requested', async () => {
      expect(await poolOptions(undefined, false)).toMatchObject({ ssl: false });
      expect(await poolOptions()).toMatchObject({ ssl: false });
    });
  });
});

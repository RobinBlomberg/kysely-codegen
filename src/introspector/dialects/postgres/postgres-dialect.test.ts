import pg from 'pg';
import { PostgresIntrospectorDialect } from './postgres-dialect';

const NUMERIC_OID = 1700;
const DATE_OID = 1082;

describe(PostgresIntrospectorDialect.name, () => {
  const originalNumeric = pg.types.getTypeParser(NUMERIC_OID);
  const originalDate = pg.types.getTypeParser(DATE_OID);

  const create = async (
    options?: ConstructorParameters<typeof PostgresIntrospectorDialect>[0],
  ) => {
    await new PostgresIntrospectorDialect(options).createKyselyDialect({
      connectionString: 'postgres://user:password@localhost:1/database',
    });
  };

  const parseNumeric = (value: string) =>
    pg.types.getTypeParser(NUMERIC_OID)(value);
  const parseDate = (value: string) => pg.types.getTypeParser(DATE_OID)(value);

  afterEach(() => {
    // pg's type parsers are process-wide, so undo what the dialect installed.
    pg.types.setTypeParser(NUMERIC_OID, originalNumeric);
    pg.types.setTypeParser(DATE_OID, originalDate);
  });

  describe('numeric parser', () => {
    it('should leave numerics as strings by default', async () => {
      await create();

      expect(parseNumeric('1.50')).toBe('1.50');
    });

    it('should parse numerics as numbers with "number"', async () => {
      await create({ numericParser: 'number' });

      expect(parseNumeric('1.50')).toBe(1.5);
      expect(parseNumeric('-7')).toBe(-7);
    });

    it('should return a number or a string depending on safety with "number-or-string"', async () => {
      await create({ numericParser: 'number-or-string' });

      expect(parseNumeric('42')).toBe(42);
      expect(parseNumeric('-0.5')).toBe(-0.5);
      expect(parseNumeric(String(Number.MAX_SAFE_INTEGER))).toBe(
        Number.MAX_SAFE_INTEGER,
      );
      expect(parseNumeric('9007199254740993')).toBe('9007199254740993');
      expect(parseNumeric('-9007199254740993')).toBe('-9007199254740993');
    });
  });

  describe('date parser', () => {
    it('should return Date objects by default', async () => {
      await create();

      expect(parseDate('2024-10-14')).toBeInstanceOf(Date);
    });

    it('should return the raw string with "string"', async () => {
      await create({ dateParser: 'string' });

      expect(parseDate('2024-10-14')).toBe('2024-10-14');
    });
  });

  // pg's parsers are process-wide, so a default dialect must not inherit the
  // ones installed by an earlier dialect.
  describe('creating several dialects in one process', () => {
    it('should not leak the numeric parser into a default dialect', async () => {
      await create({ numericParser: 'number' });
      await create();

      expect(parseNumeric('1.50')).toBe('1.50');
    });

    it('should not leak the date parser into a default dialect', async () => {
      await create({ dateParser: 'string' });
      await create();

      expect(parseDate('2024-10-14')).toBeInstanceOf(Date);
    });

    it('should keep a parser that the host app set after an earlier dialect', async () => {
      const appParser = (value: string) => `app:${value}`;

      await create({ numericParser: 'number' });
      pg.types.setTypeParser(NUMERIC_OID, appParser);
      await create();

      expect(parseNumeric('1.50')).toBe('app:1.50');
    });

    it('should restore the host app parser that a dialect replaced', async () => {
      const appParser = (value: string) => `app:${value}`;

      pg.types.setTypeParser(DATE_OID, appParser);
      await create({ dateParser: 'string' });
      await create({ dateParser: 'string' });
      await create();

      expect(parseDate('2024-10-14')).toBe('app:2024-10-14');
    });
  });

  describe('connection pool', () => {
    const poolOptions = async (ssl?: boolean) => {
      const pool = vi.spyOn(pg, 'Pool');

      try {
        await new PostgresIntrospectorDialect().createKyselyDialect({
          connectionString: 'postgres://user:password@localhost:1/database',
          ssl,
        });

        return pool.mock.calls[0]![0];
      } finally {
        pool.mockRestore();
      }
    };

    it('should pass the connection string through', async () => {
      expect(await poolOptions()).toMatchObject({
        connectionString: 'postgres://user:password@localhost:1/database',
      });
    });

    it('should enable SSL without certificate verification when requested', async () => {
      expect(await poolOptions(true)).toMatchObject({
        ssl: { rejectUnauthorized: false },
      });
    });

    it('should disable SSL when not requested', async () => {
      expect(await poolOptions(false)).toMatchObject({ ssl: false });
      expect(await poolOptions()).toMatchObject({ ssl: false });
    });
  });
});

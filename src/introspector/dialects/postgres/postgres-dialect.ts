import { PostgresDialect as KyselyPostgresDialect } from 'kysely';
import type { CreateKyselyDialectOptions } from '../../dialect';
import { IntrospectorDialect } from '../../dialect';
import type { DateParser } from './date-parser';
import { DEFAULT_DATE_PARSER } from './date-parser';
import type { NumericParser } from './numeric-parser';
import { DEFAULT_NUMERIC_PARSER } from './numeric-parser';
import { PostgresIntrospector } from './postgres-introspector';

type TypeParsers = {
  getTypeParser: (oid: number) => (value: string) => unknown;
  setTypeParser: (oid: number, parser: (value: string) => unknown) => void;
};

const DATE_OID = 1082;
const NUMERIC_OID = 1700;

type TypeParser = (value: string) => unknown;

const STRING_DATE_PARSER: TypeParser = (date) => date;

const NUMERIC_PARSERS: Record<NumericParser, TypeParser | undefined> = {
  number: Number,
  'number-or-string': (value) => {
    const number = Number(value);
    return number > Number.MAX_SAFE_INTEGER || number < Number.MIN_SAFE_INTEGER
      ? value
      : number;
  },
  string: undefined,
};

/** The parsers this module installed, and the ones they replaced. */
const installedParsers = new Map<
  number,
  { installed: TypeParser; previous: TypeParser }
>();

/**
 * Sets the parser for a type. `undefined` removes a parser this module
 * installed earlier, but leaves a parser that someone else set since then.
 */
const setTypeParser = (
  types: TypeParsers,
  oid: number,
  parser: TypeParser | undefined,
) => {
  const current = types.getTypeParser(oid);
  const entry = installedParsers.get(oid);
  const isOwnParser = entry?.installed === current;

  if (parser === undefined) {
    if (entry && isOwnParser) {
      types.setTypeParser(oid, entry.previous);
    }

    installedParsers.delete(oid);
    return;
  }

  types.setTypeParser(oid, parser);
  installedParsers.set(oid, {
    installed: parser,
    previous: entry && isOwnParser ? entry.previous : current,
  });
};

type PostgresDialectOptions = {
  dateParser?: DateParser;
  defaultSchemas?: string[];
  domains?: boolean;
  numericParser?: NumericParser;
  partitions?: boolean;
};

export class PostgresIntrospectorDialect extends IntrospectorDialect {
  protected readonly options: PostgresDialectOptions;
  override readonly introspector: PostgresIntrospector;

  constructor(options?: PostgresDialectOptions) {
    super();

    this.introspector = new PostgresIntrospector({
      defaultSchemas: options?.defaultSchemas,
      domains: options?.domains,
      partitions: options?.partitions,
    });
    this.options = {
      dateParser: options?.dateParser ?? DEFAULT_DATE_PARSER,
      defaultSchemas: options?.defaultSchemas,
      domains: options?.domains ?? true,
      numericParser: options?.numericParser ?? DEFAULT_NUMERIC_PARSER,
    };
  }

  async createKyselyDialect(options: CreateKyselyDialectOptions) {
    const { default: pg } = await import('pg');

    // pg's type parsers are process-wide, so every option must be applied
    // explicitly or a dialect created earlier would leak its parsers into this one.
    const dateParser =
      this.options.dateParser === 'string' ? STRING_DATE_PARSER : undefined;
    const numericParser =
      NUMERIC_PARSERS[this.options.numericParser ?? DEFAULT_NUMERIC_PARSER];
    setTypeParser(pg.types, DATE_OID, dateParser);
    setTypeParser(pg.types, NUMERIC_OID, numericParser);

    return new KyselyPostgresDialect({
      pool: new pg.Pool({
        connectionString: options.connectionString,
        ssl: options.ssl ? { rejectUnauthorized: false } : false,
      }),
    });
  }
}

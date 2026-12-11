import { PostgresDialect as KyselyPostgresDialect } from 'kysely';
import type { CreateKyselyDialectOptions } from '../../dialect';
import { IntrospectorDialect } from '../../dialect';
import type { DateParser } from './date-parser';
import { DEFAULT_DATE_PARSER } from './date-parser';
import type { NumericParser } from './numeric-parser';
import { DEFAULT_NUMERIC_PARSER } from './numeric-parser';
import { PostgresIntrospector } from './postgres-introspector';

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

    // The parsers apply to this pool only, so they never leak into the host app
    // or into another dialect.
    const parsers = new Map<number, TypeParser>();
    const numericParser =
      NUMERIC_PARSERS[this.options.numericParser ?? DEFAULT_NUMERIC_PARSER];

    if (this.options.dateParser === 'string') {
      parsers.set(DATE_OID, STRING_DATE_PARSER);
    }

    if (numericParser) {
      parsers.set(NUMERIC_OID, numericParser);
    }

    return new KyselyPostgresDialect({
      pool: new pg.Pool({
        connectionString: options.connectionString,
        ssl: options.ssl ? { rejectUnauthorized: false } : false,
        types: {
          getTypeParser: (oid, format) => {
            return parsers.get(oid) ?? pg.types.getTypeParser(oid, format);
          },
        },
      }),
    });
  }
}

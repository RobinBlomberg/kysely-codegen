import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { typecheck } from './test/typecheck';

const SNAPSHOTS_DIR = join(__dirname, 'snapshots');

const snapshotNames = () =>
  readdirSync(SNAPSHOTS_DIR)
    .filter((name) => name.endsWith('.snapshot.ts'))
    .map((name) => name.replace('.snapshot.ts', ''))
    .sort((a, b) => a.localeCompare(b));

const readSnapshots = () =>
  Object.fromEntries(
    snapshotNames().map((name) => [
      `${name}.snapshot.ts`,
      readFileSync(join(SNAPSHOTS_DIR, `${name}.snapshot.ts`), 'utf8'),
    ]),
  );

describe('generated snapshots', () => {
  it('should find every dialect snapshot', () => {
    expect(snapshotNames()).toEqual([
      'libsql',
      'mssql',
      'mysql',
      'postgres',
      'postgres2',
      'sqlite',
    ]);
  });

  it('should all be valid TypeScript that type-checks under strict mode', () => {
    const files = readSnapshots();

    expect(typecheck(files)).toEqual(
      Object.fromEntries(Object.keys(files).map((name) => [name, []])),
    );
  });
});

describe('generated snapshots used through Kysely', () => {
  // The expected select types of `FooBar['true']` and `FooBar['userStatus']`.
  const EXPECTED: Record<string, { boolean: string; status: string }> = {
    libsql: { boolean: 'number', status: 'string | null' },
    mssql: { boolean: 'boolean', status: 'string | null' },
    mysql: { boolean: 'number', status: '"CONFIRMED" | "UNCONFIRMED" | null' },
    postgres: {
      boolean: 'boolean',
      status: '"CONFIRMED" | "UNCONFIRMED" | null',
    },
    postgres2: {
      boolean: 'boolean',
      status: "import('./postgres2.snapshot').Status | null",
    },
    sqlite: { boolean: 'number', status: 'string | null' },
  };

  const EQUALS = `
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)
    ? true
    : false;
`;

  const assertions = (name: string) => `
import type { Insertable, Kysely, Selectable, Updateable } from 'kysely';
import type { DB, FooBar } from './${name}.snapshot';
${EQUALS}
export const selectId: Equals<Selectable<FooBar>['id'], number> = true;
export const selectBoolean: Equals<Selectable<FooBar>['true'], ${EXPECTED[name]!.boolean}> = true;
export const selectStatus: Equals<Selectable<FooBar>['userStatus'], ${EXPECTED[name]!.status}> = true;
export const selectOverridden: Equals<Selectable<FooBar>['overridden'], "OVERRIDDEN" | null> = true;

// Generated columns may be omitted on insert, required ones may not.
export const idIsOptional: {} extends Pick<Insertable<FooBar>, 'id'> ? true : false = true;
export const trueIsRequired: {} extends Pick<Insertable<FooBar>, 'true'> ? false : true = true;
export const everythingIsOptionalOnUpdate: {} extends Updateable<FooBar> ? true : false = true;

declare const db: Kysely<DB>;
export const validQuery = db.selectFrom('fooBar').select(['id', 'true']);

// @ts-expect-error unknown table
export const unknownTable = db.selectFrom('doesNotExist');
// @ts-expect-error unknown column
export const unknownColumn = db.selectFrom('fooBar').select('doesNotExist');
`;

  it.each(Object.keys(EXPECTED))(
    'should give %s the expected select, insert and update types',
    (name) => {
      const files = { ...readSnapshots(), 'assertions.ts': assertions(name) };

      expect(typecheck(files)['assertions.ts']).toEqual([]);
    },
  );

  it('should reject wrong types (guards the assertions themselves)', () => {
    const files = {
      ...readSnapshots(),
      'assertions.ts': assertions('postgres').replace(
        "Selectable<FooBar>['id'], number",
        "Selectable<FooBar>['id'], string",
      ),
    };

    expect(typecheck(files)['assertions.ts']).not.toEqual([]);
  });

  it('should make the PostgreSQL date, numeric, JSON and array columns behave', () => {
    const source = `
import type { Insertable, Selectable } from 'kysely';
import type { FooBar } from './postgres.snapshot';
${EQUALS}
export const date: Equals<Selectable<FooBar>['date'], Date | null> = true;
export const dateInsert: Equals<Insertable<FooBar>['date'], Date | string | null | undefined> = true;
export const numeric: Equals<Selectable<FooBar>['numeric1'], string | null> = true;
export const numericInsert: Equals<Insertable<FooBar>['numeric1'], number | string | null | undefined> = true;
export const timestamps: Equals<Selectable<FooBar>['timestamps'], Date[] | null> = true;
export const jsonTyped: Equals<Selectable<FooBar>['jsonTyped'], { foo: "bar" } | null> = true;
export const jsonTypedInsert: Equals<Insertable<FooBar>['jsonTyped'], string | null | undefined> = true;
export const array: Equals<Selectable<FooBar>['array'], string[] | null> = true;
`;

    expect(
      typecheck({ ...readSnapshots(), 'assertions.ts': source })[
        'assertions.ts'
      ],
    ).toEqual([]);
  });
});

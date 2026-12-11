import type { ColumnMetadata } from 'kysely';
import { EnumCollection } from '../../enum-collection';
import type { PostgresDomainInspector } from './postgres-introspector';
import { PostgresIntrospector } from './postgres-introspector';

describe(PostgresIntrospector.name, () => {
  describe('createDatabaseMetadata', () => {
    it('should use the root type of a subclass that overrides getRootType', () => {
      class CitextAsTextIntrospector extends PostgresIntrospector {
        override getRootType(
          column: ColumnMetadata,
          domains: PostgresDomainInspector[],
        ) {
          return column.dataType === 'citext'
            ? 'text'
            : super.getRootType(column, domains);
        }
      }

      const metadata = new CitextAsTextIntrospector().createDatabaseMetadata({
        domains: [],
        enums: new EnumCollection(),
        partitions: [],
        tables: [
          {
            columns: [
              {
                dataType: 'citext',
                dataTypeSchema: 'public',
                hasDefaultValue: false,
                isAutoIncrementing: false,
                isNullable: false,
                name: 'email',
              },
            ],
            isView: false,
            name: 'users',
            schema: 'public',
          },
        ],
      });

      expect(metadata.tables[0]!.columns[0]!.dataType).toBe('text');
    });
  });
});

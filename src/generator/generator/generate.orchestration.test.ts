import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseMetadata } from '../../introspector/metadata/database-metadata';
import { SqliteDialect } from '../dialects/sqlite/sqlite-dialect';
import { Logger } from '../logger/logger';
import { generate } from './generate';

const createMetadata = (tableNames: string[]) =>
  new DatabaseMetadata({
    tables: tableNames.map((name) => ({
      columns: [{ dataType: 'text', name: 'id' }],
      name,
    })),
  });

const createHarness = (metadata: DatabaseMetadata) => {
  const dialect = new SqliteDialect();
  const introspect = vi.fn().mockResolvedValue(metadata);
  Object.defineProperty(dialect, 'introspector', { value: { introspect } });

  return { db: {} as never, dialect, introspect };
};

const createLogger = () => {
  const logger = new Logger('debug');
  vi.spyOn(logger, 'info').mockImplementation(() => {});
  vi.spyOn(logger, 'success').mockImplementation(() => {});
  vi.spyOn(logger, 'error').mockImplementation(() => {});
  vi.spyOn(logger, 'debug').mockImplementation(() => {});
  return logger;
};

describe('generate() orchestration', () => {
  let directory: string;
  let outFile: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'kysely-codegen-generate-'));
    outFile = join(directory, 'nested', 'db.d.ts');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(directory, { force: true, recursive: true });
  });

  describe('introspection', () => {
    it.each<
      [
        {
          excludePattern?: string | null;
          includePattern?: string | null;
          partitions?: boolean;
        },
      ]
    >([
      [{ excludePattern: 'a.*', includePattern: 'b.*', partitions: true }],
      [{ excludePattern: null, includePattern: null, partitions: false }],
      [{}],
    ])('should forward %j to the introspector', async (patterns) => {
      const harness = createHarness(createMetadata(['a']));

      await generate({ ...harness, outFile: null, ...patterns });

      expect(harness.introspect).toHaveBeenCalledWith({
        db: harness.db,
        excludePattern: patterns.excludePattern,
        includePattern: patterns.includePattern,
        partitions: patterns.partitions,
      });
    });

    it('should propagate introspection failures without writing a file', async () => {
      const harness = createHarness(createMetadata([]));
      harness.introspect.mockRejectedValue(new Error('connection refused'));

      await expect(generate({ ...harness, outFile })).rejects.toThrow(
        'connection refused',
      );
      expect(() => readFileSync(outFile)).toThrow(/ENOENT/);
    });
  });

  describe('postprocess', () => {
    it('should serialize the metadata returned by postprocess', async () => {
      const harness = createHarness(createMetadata(['before']));
      const postprocess = vi.fn().mockResolvedValue(createMetadata(['after']));

      const output = await generate({ ...harness, outFile: null, postprocess });

      expect(postprocess).toHaveBeenCalledWith({
        db: harness.db,
        metadata: await harness.introspect.mock.results[0]!.value,
      });
      expect(output).toContain('after');
      expect(output).not.toContain('before');
    });

    it('should propagate postprocess failures', async () => {
      const harness = createHarness(createMetadata(['a']));

      await expect(
        generate({
          ...harness,
          outFile,
          postprocess: () => Promise.reject(new Error('boom')),
        }),
      ).rejects.toThrow('boom');
      expect(() => readFileSync(outFile)).toThrow(/ENOENT/);
    });
  });

  describe('output', () => {
    it('should create missing directories and write the file', async () => {
      const harness = createHarness(createMetadata(['a']));

      const output = await generate({ ...harness, outFile });

      expect(readFileSync(outFile, 'utf8')).toBe(output);
    });

    it('should resolve a relative outFile against the current directory', async () => {
      const harness = createHarness(createMetadata(['a']));
      const cwd = vi.spyOn(process, 'cwd').mockReturnValue(directory);

      await generate({ ...harness, outFile: 'relative.d.ts' });

      cwd.mockRestore();

      expect(readFileSync(join(directory, 'relative.d.ts'), 'utf8')).toContain(
        'interface A',
      );
    });

    it('should skip writing when outFile is null', async () => {
      const logger = createLogger();
      const output = await generate({
        ...createHarness(createMetadata(['a'])),
        logger,
        outFile: null,
      });

      expect(output).toContain('interface A');
      expect(logger.success).toHaveBeenCalledWith(
        'No output file specified. Skipping file write.',
      );
    });

    it('should print instead of writing, even when outFile is set', async () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => {});

      const output = await generate({
        ...createHarness(createMetadata(['a'])),
        outFile,
        print: true,
      });

      expect(info).toHaveBeenLastCalledWith(output);
      expect(() => readFileSync(outFile)).toThrow(/ENOENT/);
    });

    it('should log singular and plural table counts', async () => {
      const logger = createLogger();

      await generate({
        ...createHarness(createMetadata(['a'])),
        logger,
        outFile,
      });
      await generate({
        ...createHarness(createMetadata([])),
        logger,
        outFile,
      });
      await generate({
        ...createHarness(createMetadata(['a', 'b'])),
        logger,
        outFile,
      });

      const messages = vi.mocked(logger.success).mock.calls.map(([m]) => m);

      expect(messages[0]).toMatch(/^Introspected 1 table and generated /);
      expect(messages[1]).toMatch(/^Introspected 0 tables and generated /);
      expect(messages[2]).toMatch(/^Introspected 2 tables and generated /);
    });

    it('should use a custom serializer', async () => {
      const serializeFile = vi.fn().mockReturnValue('custom');
      const output = await generate({
        ...createHarness(createMetadata(['a'])),
        outFile,
        serializer: { serializeFile },
      });

      expect(output).toBe('custom');
      expect(readFileSync(outFile, 'utf8')).toBe('custom');
    });
  });

  describe('verify', () => {
    it('should succeed when the file is up to date and not rewrite it', async () => {
      const harness = createHarness(createMetadata(['a']));
      const output = await generate({ ...harness, outFile: null });
      mkdirSync(join(directory, 'nested'));
      writeFileSync(outFile, output);
      const logger = createLogger();

      await expect(
        generate({ ...harness, logger, outFile, verify: true }),
      ).resolves.toBe(output);
      expect(logger.success).toHaveBeenCalledWith(
        expect.stringMatching(/^Generated types are up-to-date!/),
      );
    });

    it('should throw and log the diff when the file is stale', async () => {
      const harness = createHarness(createMetadata(['a']));
      mkdirSync(join(directory, 'nested'));
      writeFileSync(outFile, 'stale');
      const logger = createLogger();

      await expect(
        generate({ ...harness, logger, outFile, verify: true }),
      ).rejects.toThrow('Generated types are not up-to-date!');
      expect(logger.error).toHaveBeenCalledOnce();
      expect(readFileSync(outFile, 'utf8')).toBe('stale');
    });

    it('should throw when the file does not exist', async () => {
      const harness = createHarness(createMetadata(['a']));

      await expect(
        generate({ ...harness, outFile, verify: true }),
      ).rejects.toThrow(/ENOENT/);
    });

    it('should not verify when outFile is null', async () => {
      const harness = createHarness(createMetadata(['a']));

      await expect(
        generate({ ...harness, outFile: null, verify: true }),
      ).resolves.toContain('interface A');
    });
  });
});

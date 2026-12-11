import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configSchema, defineConfig, loadConfig } from './config';
import { ConfigError } from './config-error';

describe('loadConfig', () => {
  let directory: string;
  let originalCwd: string;

  const write = (name: string, contents: string) => {
    const path = join(directory, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, contents);
    return path;
  };

  beforeEach(() => {
    originalCwd = process.cwd();
    directory = realpathSync(mkdtempSync(join(tmpdir(), 'kysely-codegen-')));
  });

  afterEach(() => {
    process.chdir(originalCwd);
    rmSync(directory, { force: true, recursive: true });
  });

  describe('explicit config file', () => {
    it.each([
      ['config.json', '{"camelCase":true}'],
      ['config.yaml', 'camelCase: true\n'],
      ['config.yml', 'camelCase: true\n'],
      ['config.cjs', 'module.exports = { camelCase: true };'],
      ['config.js', 'module.exports = { camelCase: true };'],
    ])('should load %s', (name, contents) => {
      const filepath = write(name, contents);

      expect(loadConfig({ configFile: filepath })).toEqual({
        config: { camelCase: true },
        filepath,
      });
    });

    it('should load the "kysely-codegen" key from a package.json', () => {
      const filepath = write(
        'package.json',
        JSON.stringify({ 'kysely-codegen': { camelCase: true }, name: 'x' }),
      );

      expect(loadConfig({ configFile: filepath })?.config).toEqual({
        camelCase: true,
      });
    });

    it('should throw for a missing file', () => {
      expect(() =>
        loadConfig({ configFile: join(directory, 'missing.json') }),
      ).toThrow(/ENOENT/);
    });

    it('should throw for a malformed file', () => {
      const filepath = write('bad.json', '{ nope');

      expect(() => loadConfig({ configFile: filepath })).toThrow();
    });

    it('should throw for a module that throws while loading', () => {
      const filepath = write('boom.cjs', 'throw new Error("boom");');

      expect(() => loadConfig({ configFile: filepath })).toThrow('boom');
    });
  });

  describe('search', () => {
    it.each([
      ['.kysely-codegenrc.json', '{"camelCase":true}'],
      ['.kysely-codegenrc.yaml', 'camelCase: true\n'],
      ['.kysely-codegenrc.cjs', 'module.exports = { camelCase: true };'],
      ['kysely-codegen.config.cjs', 'module.exports = { camelCase: true };'],
    ])('should discover %s in the current directory', (name, contents) => {
      const filepath = write(name, contents);
      process.chdir(directory);

      expect(loadConfig()).toEqual({ config: { camelCase: true }, filepath });
    });

    it('should only search the current directory, not its parents', () => {
      write('.kysely-codegenrc.json', '{"camelCase":true}');
      mkdirSync(join(directory, 'a', 'b'), { recursive: true });
      process.chdir(join(directory, 'a', 'b'));

      expect(loadConfig()).toBeNull();
    });

    it('should prefer the config in the current directory over a parent', () => {
      write('.kysely-codegenrc.json', '{"camelCase":true}');
      const nested = write('a/.kysely-codegenrc.json', '{"camelCase":false}');
      process.chdir(join(directory, 'a'));

      expect(loadConfig()).toEqual({
        config: { camelCase: false },
        filepath: nested,
      });
    });

    it('should return null when no config exists', () => {
      process.chdir(directory);

      expect(loadConfig()).toBeNull();
    });
  });
});

describe('configSchema', () => {
  const issueFor = (config: unknown) => {
    const result = configSchema.safeParse(config);
    return result.success ? undefined : result.error.issues[0];
  };

  it('should accept an empty config', () => {
    expect(configSchema.safeParse({}).success).toBe(true);
  });

  it('should accept null for the nullable options', () => {
    const result = configSchema.safeParse({
      dialect: null,
      envFile: null,
      excludePattern: null,
      includePattern: null,
      outFile: null,
    });

    expect(result.success).toBe(true);
  });

  it('should accept all runtimeEnums and singularize forms', () => {
    for (const runtimeEnums of [
      true,
      false,
      'pascal-case',
      'screaming-snake-case',
    ]) {
      expect(configSchema.safeParse({ runtimeEnums }).success).toBe(true);
    }

    for (const singularize of [true, false, { people: 'person' }]) {
      expect(configSchema.safeParse({ singularize }).success).toBe(true);
    }
  });

  it('should accept string overrides', () => {
    expect(
      configSchema.safeParse({ overrides: { columns: { 't.c': 'string' } } })
        .success,
    ).toBe(true);
  });

  it.each([
    ['camelCase', 'yes'],
    ['dateParser', 'number'],
    ['defaultSchemas', 'public'],
    ['dialect', 'oracle'],
    ['logLevel', 'loud'],
    ['numericParser', 'bigint'],
    ['outFile', 5],
    ['overrides', { columns: { 't.c': 5 } }],
    ['runtimeEnums', 'camel-case'],
    ['singularize', 'yes'],
    ['url', null],
  ])('should reject an invalid %s', (key, value) => {
    expect(issueFor({ [key]: value })?.path[0]).toBe(key);
  });

  it('should reject a postprocess that is not a function', () => {
    expect(issueFor({ postprocess: 'nope' })?.path).toEqual(['postprocess']);
  });

  it('should reject a logger that is not a Logger instance', () => {
    expect(issueFor({ logger: console })?.path).toEqual(['logger']);
  });
});

describe(ConfigError.name, () => {
  it('should format the option path and message', () => {
    const error = new ConfigError({ message: 'bad', path: ['a', 'b'] });

    expect(error).toBeInstanceOf(TypeError);
    expect(error.name).toBe('ConfigError');
    expect(error.message).toBe('Invalid value for option "a,b": bad');
  });
});

describe(defineConfig.name, () => {
  it('should return the config unchanged', () => {
    const config = { camelCase: true };

    expect(defineConfig(config)).toBe(config);
  });
});

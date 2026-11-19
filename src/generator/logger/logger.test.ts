import { stripVTControlCharacters } from 'node:util';
import type { LogLevel } from './log-level';
import { Logger } from './logger';

const stripAnsi = (value: unknown) => stripVTControlCharacters(String(value));

describe(Logger.name, () => {
  const methods = {
    debug: vi.spyOn(console, 'debug').mockImplementation(() => {}),
    error: vi.spyOn(console, 'error').mockImplementation(() => {}),
    info: vi.spyOn(console, 'info').mockImplementation(() => {}),
    log: vi.spyOn(console, 'log').mockImplementation(() => {}),
    warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
  };

  const calls = () =>
    Object.fromEntries(
      Object.entries(methods).map(([name, spy]) => [
        name,
        spy.mock.calls.map((args) => args.map((arg) => stripAnsi(arg))),
      ]),
    );

  beforeEach(() => {
    for (const spy of Object.values(methods)) {
      spy.mockClear();
    }
  });

  afterAll(() => {
    for (const spy of Object.values(methods)) {
      spy.mockRestore();
    }
  });

  const emitAll = (logger: Logger) => {
    logger.debug('d');
    logger.error('e');
    logger.info('i');
    logger.log('l');
    logger.success('s');
    logger.warn('w');
  };

  it('should default to the "info" level', () => {
    expect(new Logger().logLevel).toBe('info');
  });

  it.each<[LogLevel, Record<string, string[][]>]>([
    ['silent', { debug: [], error: [], info: [], log: [], warn: [] }],
    ['error', { debug: [], error: [['✗', 'e']], info: [], log: [], warn: [] }],
    [
      'warn',
      {
        debug: [],
        error: [['✗', 'e']],
        info: [],
        log: [],
        warn: [['⚠', 'w']],
      },
    ],
    [
      'info',
      {
        debug: [],
        error: [['✗', 'e']],
        info: [['•', 'i']],
        log: [['l'], ['✓', 's']],
        warn: [['⚠', 'w']],
      },
    ],
    [
      'debug',
      {
        debug: [['d']],
        error: [['✗', 'e']],
        info: [['•', 'i']],
        log: [['l'], ['✓', 's']],
        warn: [['⚠', 'w']],
      },
    ],
  ])('should route and filter messages at level "%s"', (level, expected) => {
    emitAll(new Logger(level));

    expect(calls()).toEqual(expected);
  });

  it('should indent continuation lines of prefixed messages', () => {
    new Logger('info').info('a\nb\r\nc');

    expect(calls().info).toEqual([['•', 'a\n  b\r\n  c']]);
  });

  it('should not indent continuation lines of unprefixed messages', () => {
    new Logger('debug').debug('a\nb');

    expect(calls().debug).toEqual([['a\nb']]);
  });

  it('should inspect non-string values', () => {
    new Logger('info').info({ a: 1 }, [2]);

    expect(calls().info).toEqual([['•', '{ a: 1 }', '[ 2 ]']]);
  });

  it('should pass values through untouched in log()', () => {
    const value = { a: 1 };
    new Logger('info').log(value, 'x');

    expect(methods.log.mock.calls).toEqual([[value, 'x']]);
  });
});

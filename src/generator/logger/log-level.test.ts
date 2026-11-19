import type { LogLevel } from './log-level';
import { getLogLevelNumber, isValidLogLevel, matchLogLevel } from './log-level';

test(isValidLogLevel.name, () => {
  for (const level of ['silent', 'error', 'warn', 'info', 'debug']) {
    expect(isValidLogLevel(level)).toBe(true);
  }

  for (const value of ['', 'INFO', 'verbose', undefined, null, 1]) {
    expect(isValidLogLevel(value)).toBe(false);
  }
});

test(getLogLevelNumber.name, () => {
  expect(getLogLevelNumber('invalid' as LogLevel)).toStrictEqual(-1);
  expect(getLogLevelNumber('silent')).toStrictEqual(0);
  expect(getLogLevelNumber('error')).toStrictEqual(1);
  expect(getLogLevelNumber('warn')).toStrictEqual(2);
  expect(getLogLevelNumber('info')).toStrictEqual(3);
  expect(getLogLevelNumber('debug')).toStrictEqual(4);
});

test(matchLogLevel.name, () => {
  expect(matchLogLevel({ actual: 'error', expected: 'error' })).toStrictEqual(
    true,
  );
  expect(matchLogLevel({ actual: 'error', expected: 'warn' })).toStrictEqual(
    false,
  );
  expect(matchLogLevel({ actual: 'warn', expected: 'error' })).toStrictEqual(
    true,
  );
  expect(matchLogLevel({ actual: 'warn', expected: 'warn' })).toStrictEqual(
    true,
  );
  expect(matchLogLevel({ actual: 'warn', expected: 'info' })).toStrictEqual(
    false,
  );
  expect(matchLogLevel({ actual: 'debug', expected: 'error' })).toStrictEqual(
    true,
  );
  expect(matchLogLevel({ actual: 'debug', expected: 'info' })).toStrictEqual(
    true,
  );
  expect(matchLogLevel({ actual: 'debug', expected: 'debug' })).toStrictEqual(
    true,
  );
});

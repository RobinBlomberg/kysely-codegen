import { deepStrictEqual } from 'node:assert';
import { IdentifierNode } from '../ast/identifier-node';
import { ModuleReferenceNode } from '../ast/module-reference-node';
import type { SymbolEntry, SymbolNode } from './symbol-collection';
import { SymbolCollection } from './symbol-collection';

test(SymbolCollection.name, () => {
  const symbols = new SymbolCollection();
  const symbol: SymbolNode = {
    node: new IdentifierNode('FooBar'),
    type: 'Definition',
  };

  symbols.set('foo-bar', symbol);
  symbols.set('foo__bar__', symbol);
  symbols.set('__foo__bar__', symbol);
  symbols.set('Foo, Bar!', symbol);
  symbols.set('Foo$Bar', symbol);
  symbols.set('0x123', symbol);
  symbols.set('!', symbol);
  symbols.set('"', symbol);
  symbols.set('用户', symbol);

  deepStrictEqual(
    { ...symbols.symbolNames },
    {
      'foo-bar': 'FooBar',
      foo__bar__: 'FooBar2',
      __foo__bar__: '_FooBar',
      'Foo, Bar!': 'FooBar3',
      Foo$Bar: 'Foo$Bar',
      '0x123': '_0x123',
      '!': '_',
      '"': '_2',
      用户: '用户',
    },
  );
});

describe(`${SymbolCollection.name} API`, () => {
  const table: SymbolNode = { type: 'Table' };
  const definition = (name: string): SymbolNode => ({
    node: new IdentifierNode(name),
    type: 'Definition',
  });

  it('should return the symbol and name for a known id', () => {
    const symbols = new SymbolCollection();
    const name = symbols.set('user_account', table);

    expect(name).toBe('UserAccount');
    expect(symbols.has('user_account')).toBe(true);
    expect(symbols.get('user_account')).toBe(table);
    expect(symbols.getName('user_account')).toBe('UserAccount');
  });

  it('should report unknown ids as missing', () => {
    const symbols = new SymbolCollection();

    expect(symbols.has('nope')).toBe(false);
    expect(symbols.get('nope')).toBeUndefined();
    expect(symbols.getName('nope')).toBeUndefined();
  });

  it('should return the existing name and keep the first symbol on a repeated set', () => {
    const symbols = new SymbolCollection();
    const first = definition('First');

    symbols.set('foo', first);

    expect(symbols.set('foo', definition('Second'))).toBe('Foo');
    expect(symbols.get('foo')).toBe(first);
    expect(symbols.entries()).toHaveLength(1);
  });

  it('should disambiguate across different symbol kinds', () => {
    const symbols = new SymbolCollection();

    symbols.set('users', table);
    symbols.set('Users', definition('Users'));
    symbols.set('USERS', definition('USERS'));

    expect(symbols.symbolNames).toEqual({
      USERS: 'USERS',
      Users: 'Users2',
      users: 'Users',
    });
  });

  it('should skip suffixes that are already taken', () => {
    const symbols = new SymbolCollection();

    symbols.set('a', table);
    symbols.set('a2', table);
    symbols.set('A', table);

    expect(symbols.getName('a')).toBe('A');
    expect(symbols.getName('a2')).toBe('A2');
    expect(symbols.getName('A')).toBe('A3');
  });

  it('should not give a name starting with a digit an existing prefixed name', () => {
    const symbols = new SymbolCollection();

    symbols.set('_1foo', table);
    symbols.set('1foo', table);

    expect(symbols.getName('_1foo')).toBe('_1foo');
    expect(symbols.getName('1foo')).toBe('_1foo2');
  });

  it('should return entries sorted by id', () => {
    const symbols = new SymbolCollection();

    symbols.set('b', table);
    symbols.set('a', table);
    symbols.set('c', table);

    expect(symbols.entries().map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  });

  it('should preserve module reference names verbatim', () => {
    const symbols = new SymbolCollection();

    expect(
      symbols.set('MY_CUSTOM_TYPE', {
        node: new ModuleReferenceNode('./types'),
        type: 'ModuleReference',
      }),
    ).toBe('MY_CUSTOM_TYPE');
  });

  it('should use screaming snake case when requested', () => {
    const symbols = new SymbolCollection({
      identifierStyle: 'screaming-snake-case',
    });

    symbols.set('fooBar', table);

    expect(symbols.getName('fooBar')).toBe('FOO_BAR');
  });

  it('should assign names independently of the constructor entry order', () => {
    const entries: SymbolEntry[] = [
      ['b-c', table],
      ['b_c', table],
      ['bC', table],
    ];
    const forward = new SymbolCollection({ entries: [...entries] });
    const reversed = new SymbolCollection({ entries: [...entries].reverse() });

    expect(reversed.symbolNames).toEqual(forward.symbolNames);
    expect(
      Object.values(forward.symbolNames).sort((a, b) => a!.localeCompare(b!)),
    ).toEqual(['BC', 'BC2', 'BC3']);
  });

  it.each([
    'constructor',
    'toString',
    '__proto__',
    'hasOwnProperty',
    'valueOf',
  ])('should treat %s as an ordinary id', (id) => {
    const symbols = new SymbolCollection();

    expect(symbols.has(id)).toBe(false);
    expect(symbols.get(id)).toBeUndefined();
    expect(symbols.getName(id)).toBeUndefined();

    symbols.set(id, table);

    expect(symbols.has(id)).toBe(true);
    expect(symbols.get(id)).toBe(table);
    expect(typeof symbols.getName(id)).toBe('string');
    expect(symbols.entries().map((entry) => entry.id)).toEqual([id]);
  });
});

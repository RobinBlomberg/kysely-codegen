import { EnumCollection } from './enum-collection';

describe(EnumCollection.name, () => {
  it('should return null for an unknown key', () => {
    expect(new EnumCollection().get('a.b')).toBeNull();
    expect(new EnumCollection().has('a.b')).toBe(false);
  });

  it('should accumulate values with add()', () => {
    const enums = new EnumCollection();

    enums.add('public.status', 'b');
    enums.add('public.status', 'a');

    expect(enums.has('public.status')).toBe(true);
    expect(enums.get('public.status')).toEqual(['a', 'b']);
  });

  it('should sort values on get()', () => {
    const enums = new EnumCollection({ 'public.x': ['c', 'a', 'B'] });

    expect(enums.get('public.x')).toEqual(['a', 'B', 'c']);
  });

  it('should treat keys case-insensitively', () => {
    const enums = new EnumCollection({ 'Public.Status': ['a'] });

    expect(enums.has('public.status')).toBe(true);
    expect(enums.get('PUBLIC.STATUS')).toEqual(['a']);
  });

  it('should merge enums whose names differ only by case', () => {
    const enums = new EnumCollection();

    enums.add('public.Status', 'a');
    enums.add('public.status', 'b');

    expect(enums.get('public.status')).toEqual(['a', 'b']);
  });

  it('should replace the values with set()', () => {
    const enums = new EnumCollection({ 'a.b': ['x'] });

    enums.set('a.b', ['y', 'z']);

    expect(enums.get('a.b')).toEqual(['y', 'z']);
  });

  it('should keep an explicitly empty enum', () => {
    const enums = new EnumCollection();

    enums.set('a.b', []);

    expect(enums.has('a.b')).toBe(true);
    expect(enums.get('a.b')).toEqual([]);
  });

  it('should not share state between instances', () => {
    const first = new EnumCollection();
    const second = new EnumCollection();

    first.add('a.b', 'x');

    expect(second.has('a.b')).toBe(false);
  });
});

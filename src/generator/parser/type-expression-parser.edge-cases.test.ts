import { describe, expect, it } from 'vitest';
import { GenericExpressionNode } from '../ast/generic-expression-node';
import { IdentifierNode } from '../ast/identifier-node';
import { RawExpressionNode } from '../ast/raw-expression-node';
import { TypeExpressionParser } from './type-expression-parser';

describe('TypeExpressionParser edge cases', () => {
  const parser = new TypeExpressionParser();

  describe('extractTypeIdentifiers', () => {
    it.each([
      ['Foo', ['Foo']],
      ['Foo | Bar', ['Foo', 'Bar']],
      ['Foo & Bar', ['Foo', 'Bar']],
      ['Foo[]', ['Foo']],
      ['(Foo | Bar)[]', ['Foo', 'Bar']],
      ['(Foo)', ['Foo']],
      ['Foo<Bar<Baz>>', ['Foo', 'Bar', 'Baz']],
      ['[Foo, Bar]', ['Foo', 'Bar']],
      ['[a: Foo, b?: Bar]', ['Foo', 'Bar']],
      ['Foo["a"]', ['Foo']],
      ['Foo[Bar]', ['Foo', 'Bar']],
      ['{ [K in Keys]: Foo }', ['Keys', 'Foo']],
      ['{ [K in keyof Foo as Bar]: Baz }', ['Foo', 'Bar', 'Baz']],
      ['Foo extends Bar ? Baz : Qux', ['Foo', 'Bar', 'Baz', 'Qux']],
      ['ns.Foo', ['ns.Foo']],
      ['ns.Foo<Bar>', ['ns.Foo', 'Bar']],
      ['Foo | Foo', ['Foo']],
    ])('should extract the references in %s', (expression, expected) => {
      expect(parser.extractTypeIdentifiers(expression)).toEqual(expected);
    });

    it.each(['', '   ', 'string', 'string | null', '"a" | "b"', '1 | 2'])(
      'should extract nothing from %j',
      (expression) => {
        expect(parser.extractTypeIdentifiers(expression)).toEqual([]);
      },
    );

    it.each([
      ['{ a: Foo }', ['Foo']],
      ['{ a: Foo; b: Bar }', ['Foo', 'Bar']],
      ['{ a?: Foo; readonly b: Bar[] }', ['Foo', 'Bar']],
      ['{ m(x: Foo): Bar }', ['Foo', 'Bar']],
      ['{ [key: string]: Foo }', ['Foo']],
      ['{ (x: Foo): Bar }', ['Foo', 'Bar']],
      ['{ a: { b: Foo } }', ['Foo']],
      ['readonly Foo[]', ['Foo']],
      ['keyof Foo', ['Foo']],
      ['(x: Foo) => Bar', ['Foo', 'Bar']],
      ['(x: Foo, y: Bar) => Baz<Qux>', ['Foo', 'Bar', 'Baz', 'Qux']],
      ['new (x: Foo) => Bar', ['Foo', 'Bar']],
      ['`a${Foo}b${Bar}`', ['Foo', 'Bar']],
      ['[Foo?, ...Bar[]]', ['Foo', 'Bar']],
      ['Foo | { a: Bar }', ['Foo', 'Bar']],
    ])('should extract the references nested in %s', (expression, expected) => {
      expect(parser.extractTypeIdentifiers(expression)).toEqual(expected);
    });

    it('should not report an empty identifier for malformed input', () => {
      expect(parser.extractTypeIdentifiers('Foo | ')).not.toContain('');
      expect(parser.extractTypeIdentifiers('Foo | ')).toEqual(['Foo']);
    });
  });

  describe('parse', () => {
    it.each(['Foo | ', 'Foo<', '{ a: ', 'Foo[', '<<<'])(
      'should keep malformed input %j verbatim as a raw expression',
      (expression) => {
        expect(parser.parse(expression)).toEqual(
          new RawExpressionNode(expression),
        );
      },
    );

    it.each(['', '   ', '\n'])(
      'should return the input as a raw expression for blank input %j',
      (expression) => {
        expect(parser.parse(expression)).toEqual(
          new RawExpressionNode(expression),
        );
      },
    );

    it.each([
      ['Foo[]'],
      ['readonly Foo[]'],
      ['Foo & Bar'],
      ['{ a: Foo }'],
      ['[Foo, Bar]'],
      ['[a: Foo, b?: Bar, ...Baz[]]'],
      ['{ [K in Keys]: Foo }'],
      ['(Foo)'],
      ['Foo["a"]'],
      ['keyof Foo'],
      ['typeof foo'],
      ['(x: Foo) => Bar'],
      ['`a${Foo}`'],
      ['import("x").Foo'],
      ['Foo extends Bar ? Baz : Qux'],
      ['-1'],
      ['1n'],
      ['void'],
      ['object'],
      ['bigint'],
      ['symbol'],
      ['unique symbol'],
    ])('should preserve %s verbatim as a raw expression', (expression) => {
      expect(parser.parse(expression)).toEqual(
        new RawExpressionNode(expression),
      );
    });

    it('should keep qualified names intact', () => {
      expect(parser.parse('ns.Foo')).toEqual(new IdentifierNode('ns.Foo'));
      expect(parser.parse('ns.Foo<Bar>')).toEqual(
        new GenericExpressionNode('ns.Foo', [new IdentifierNode('Bar')]),
      );
    });

    it('should parse keyword types as identifiers', () => {
      for (const keyword of [
        'string',
        'number',
        'boolean',
        'null',
        'undefined',
        'never',
        'any',
        'unknown',
      ]) {
        expect(parser.parse(keyword)).toEqual(new IdentifierNode(keyword));
      }
    });

    it('should parse boolean literal types as identifiers', () => {
      expect(parser.parse('true')).toEqual(new IdentifierNode('true'));
      expect(parser.parse('false')).toEqual(new IdentifierNode('false'));
    });

    it('should be reusable across calls', () => {
      expect(parser.parse('A')).toEqual(new IdentifierNode('A'));
      expect(parser.parse('B')).toEqual(new IdentifierNode('B'));
      expect(parser.extractTypeIdentifiers('C')).toEqual(['C']);
    });
  });
});

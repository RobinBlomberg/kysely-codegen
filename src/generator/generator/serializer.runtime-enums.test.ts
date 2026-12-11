import { RuntimeEnumDeclarationNode } from '../ast/runtime-enum-declaration-node';
import { TypeScriptSerializer } from './serializer';
import { typecheck } from './test/typecheck';

const serialize = (
  style: 'pascal-case' | 'screaming-snake-case',
  values: string[],
) => {
  const serializer = new TypeScriptSerializer({ runtimeEnums: style });
  return serializer.serializeRuntimeEnum(
    new RuntimeEnumDeclarationNode('Color', values),
  );
};

const compileErrors = (output: string) =>
  typecheck({ 'out.ts': output })['out.ts']!;

const memberNames = (output: string) =>
  [...output.matchAll(/^ {2}(.*?) = /gm)].map((match) => match[1]!);

describe('TypeScriptSerializer.serializeRuntimeEnum', () => {
  it('should emit members sorted by raw value in screaming snake case', () => {
    expect(serialize('screaming-snake-case', ['dark blue', 'red'])).toBe(
      'enum Color {\n  DARK_BLUE = "dark blue",\n  RED = "red",\n}',
    );
  });

  it('should emit members in pascal case', () => {
    expect(serialize('pascal-case', ['dark_blue', 'red'])).toBe(
      'enum Color {\n  DarkBlue = "dark_blue",\n  Red = "red",\n}',
    );
  });

  it('should emit an empty enum body for no values', () => {
    expect(serialize('screaming-snake-case', [])).toBe('enum Color {\n}');
  });

  it('should keep the original value as the initializer', () => {
    expect(serialize('screaming-snake-case', ['it\'s "x"'])).toContain(
      '= "it\'s \\"x\\""',
    );
  });

  describe.each(['screaming-snake-case', 'pascal-case'] as const)(
    'values that are not valid member names (%s)',
    (style) => {
      it('should give values that normalize identically distinct member names', () => {
        const names = memberNames(serialize(style, ['foo-bar', 'foo_bar']));

        expect(new Set(names).size).toBe(2);
      });

      it('should not emit members that start with a digit', () => {
        const [name] = memberNames(serialize(style, ['1st']));

        expect(name).toMatch(/^[A-Z_a-z$]/);
      });

      it('should not emit empty member names', () => {
        expect(memberNames(serialize(style, ['', '!']))).not.toContain('');
      });

      it('should keep the original value as the initializer', () => {
        const output = serialize(style, ['', '!', '1st', 'foo-bar', 'foo_bar']);

        for (const value of ['', '!', '1st', 'foo-bar', 'foo_bar']) {
          expect(output).toContain(`= ${JSON.stringify(value)},`);
        }
      });

      it('should compile', () => {
        const output = serialize(style, ['', '!', '1st', 'foo-bar', 'foo_bar']);

        expect(compileErrors(output)).toEqual([]);
      });
    },
  );

  it('should number colliding names in sorted value order', () => {
    expect(
      memberNames(serialize('screaming-snake-case', ['foo_bar', 'foo-bar'])),
    ).toEqual(['FOO_BAR', 'FOO_BAR2']);
    expect(serialize('screaming-snake-case', ['foo_bar', 'foo-bar'])).toContain(
      'FOO_BAR = "foo_bar"',
    );
  });
});

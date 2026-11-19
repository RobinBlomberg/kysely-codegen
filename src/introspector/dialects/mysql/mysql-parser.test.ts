import { MysqlParser } from './mysql-parser';

describe(MysqlParser.name, () => {
  const parse = (data: string) => new MysqlParser(data).parseEnum();

  it('should parse simple enums', () => {
    expect(parse("enum('a','b','c')")).toEqual(['a', 'b', 'c']);
  });

  it('should parse an empty enum body', () => {
    expect(parse('enum()')).toEqual([]);
  });

  it('should parse an empty string value', () => {
    expect(parse("enum('')")).toEqual(['']);
    expect(parse("enum('a','')")).toEqual(['a', '']);
  });

  it('should unescape doubled quotes', () => {
    expect(parse("enum('it''s','''')")).toEqual(["it's", "'"]);
  });

  it('should keep commas, parentheses and spaces inside values', () => {
    expect(parse("enum('a,b','(c)','d e')")).toEqual(['a,b', '(c)', 'd e']);
  });

  it('should keep non-ASCII characters', () => {
    expect(parse("enum('å','日本','😀')")).toEqual(['å', '日本', '😀']);
  });

  it('should reject input that does not start with "enum("', () => {
    expect(() => parse("set('a')")).toThrow(SyntaxError);
    expect(() => parse('')).toThrow('Unexpected character EOF at index 0');
  });

  it('should report the offending character and index', () => {
    expect(() => parse("enum('a' 'b')")).toThrow(
      'Unexpected character " " at index 8',
    );
  });

  it('should reject a missing closing parenthesis', () => {
    expect(() => parse("enum('a'")).toThrow(SyntaxError);
  });

  it('should reject an unquoted value', () => {
    expect(() => parse('enum(a)')).toThrow(SyntaxError);
  });

  it('should reject a trailing comma', () => {
    expect(() => parse("enum('a',)")).toThrow(SyntaxError);
  });

  it('should reject an unterminated value that runs to the end of the input', () => {
    expect(() => parse("enum('a")).toThrow(SyntaxError);
  });
});

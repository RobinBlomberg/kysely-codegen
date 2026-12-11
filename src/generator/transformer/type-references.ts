import type { ExpressionNode } from '../ast/expression-node';
import type { TemplateNode } from '../ast/template-node';
import { typeExpressionParser } from '../parser/type-expression-parser';

// Globals that generated types refer to, which a table or enum must not shadow:
export const GLOBAL_TYPE_NAMES = new Set(['Buffer', 'Date']);

/**
 * Returns the names of the types that a type expression refers to, in the order
 * they appear.
 */
export const getReferencedTypeNames = (
  node: ExpressionNode | TemplateNode,
): string[] => {
  switch (node.type) {
    case 'ArrayExpression':
      return getReferencedTypeNames(node.values);
    case 'ExtendsClause':
      return [node.extendsType, node.trueType, node.falseType].flatMap(
        (type) => {
          return getReferencedTypeNames(type);
        },
      );
    case 'GenericExpression':
      return [
        node.name,
        ...node.args.flatMap((arg) => {
          return getReferencedTypeNames(arg);
        }),
      ];
    case 'Identifier':
      return [node.name];
    case 'InferClause':
    case 'Literal':
      return [];
    case 'MappedType':
      return getReferencedTypeNames(node.value);
    case 'ObjectExpression':
      return node.properties.flatMap((property) => {
        return getReferencedTypeNames(property.value);
      });
    case 'RawExpression':
      return typeExpressionParser.extractTypeIdentifiers(node.expression);
    case 'Template':
      return getReferencedTypeNames(node.expression);
    case 'UnionExpression':
      return node.args.flatMap((arg) => {
        return getReferencedTypeNames(arg);
      });
  }
};

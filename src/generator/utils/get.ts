/**
 * Retrieves an object property without walking up the prototype chain.
 */
export const get = <T extends Record<PropertyKey, unknown>>(
  object: T,
  key: keyof T,
): T[keyof T] | undefined => {
  return Object.hasOwn(object, key) ? object[key] : undefined;
};

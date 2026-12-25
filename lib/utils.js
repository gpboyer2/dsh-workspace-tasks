/** Shared backend helpers for value coercion, error text, and optional service lookup. */

/** True for a non-null object that is not an array. */
export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Normalize an optional id-like value to a string; absent values become ''. */
export function toIdString(value) {
  return value !== undefined && value !== null ? String(value) : '';
}

/** Normalize an optional id-like value to a trimmed string; absent values become ''. */
export function toTrimmedIdString(value) {
  return toIdString(value).trim();
}

/** Read a thrown value's message as text, falling back to the value itself. */
export function errorText(error) {
  return String((error && error.message) || error);
}

/** Resolve a Cordis service safely, preferring `scope.get(name)` over property access. */
export function resolveService(scope, name) {
  if (!scope) return null;
  if (typeof scope.get === 'function') {
    try {
      return scope.get(name) || null;
    } catch (_e) {
      return null;
    }
  }
  try {
    return scope[name] || null;
  } catch (_e) {
    return null;
  }
}

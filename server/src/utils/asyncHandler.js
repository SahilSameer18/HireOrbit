/**
 * Explicit async wrapper for Express controller/middleware handlers.
 */
export function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

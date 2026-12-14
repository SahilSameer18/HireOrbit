/** Validate the parsed JSON request body against a Zod schema. */
export function validateBody(schema) {
  return async (req, _res, next) => {
    try {
      req.validatedBody = await schema.parseAsync(req.body);
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Validate URL query parameters against a Zod schema. */
export function validateQuery(schema) {
  return async (req, _res, next) => {
    try {
      req.validatedQuery = await schema.parseAsync(req.query);
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Validate URL route parameters against a Zod schema. */
export function validateParams(schema) {
  return async (req, _res, next) => {
    try {
      req.validatedParams = await schema.parseAsync(req.params);
      next();
    } catch (err) {
      next(err);
    }
  };
}

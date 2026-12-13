import { ZodError } from 'zod';

import { AppError } from '../utils/errors.js';

export function createErrorHandler(logger) {
  return function errorHandler(err, req, res, _next) {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details: err.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
          requestId: req.requestId,
        },
      });
      return;
    }

    if (err instanceof AppError) {
      res.status(err.status).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
          requestId: req.requestId,
        },
      });
      return;
    }

    let status = 500;

    if (typeof err?.status === 'number' && err.status >= 400 && err.status < 600) {
      status = err.status;
    }

    // Parser and third-party errors can embed submitted data in their messages.
    // Use fixed messages so request content cannot escape through error text.
    let code = 'INTERNAL_ERROR';
    let message = 'Internal server error';

    if (err?.type === 'entity.parse.failed') {
      code = 'INVALID_JSON';
      message = 'Invalid JSON payload';
    } else if (status === 413) {
      code = 'PAYLOAD_TOO_LARGE';
      message = 'Request payload too large';
    } else if (status < 500) {
      code = 'BAD_REQUEST';
      message = 'Request could not be processed';
    }

    logger.error(
      {
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        status,
        errCode: code,
        errMessage: message,
      },
      'Unhandled request error',
    );

    res.status(status).json({
      error: {
        code,
        message,
        requestId: req.requestId,
      },
    });
  };
}

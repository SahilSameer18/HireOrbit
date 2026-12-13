export class AppError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Invalid request payload', details = undefined) {
    super(400, 'VALIDATION_ERROR', message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required', code = 'UNAUTHORIZED') {
    super(401, code, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden', code = 'FORBIDDEN') {
    super(403, code, message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found', code = 'NOT_FOUND') {
    super(404, code, message);
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Version or state conflict', code = 'CONFLICT') {
    super(409, code, message);
  }
}

export class DomainError extends AppError {
  constructor(message = 'Invalid domain transition', code = 'DOMAIN_ERROR') {
    super(422, code, message);
  }
}

export function assertOwned(record, message = 'Resource not found') {
  if (!record) {
    throw new NotFoundError(message);
  }
  return record;
}

import type { NextFunction, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../config/logger.js';
import { AppError } from '../utils/errors.js';

export const metricsState = {
  totalRequests: 0,
  errorRequests: 0,
  conflictResponses: 0,
  startedAt: Date.now(),
};

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = (req.headers['x-request-id'] as string) || uuidv4();
  req.requestId = requestId;
  res.setHeader('x-request-id', requestId);

  const start = performance.now();
  metricsState.totalRequests += 1;

  res.on('finish', () => {
    const durationMs = Math.round((performance.now() - start) * 100) / 100;
    if (res.statusCode >= 500) metricsState.errorRequests += 1;
    if (res.statusCode === 409) metricsState.conflictResponses += 1;

    logger.info('HTTP request completed', {
      requestId,
      method: req.method,
      path: req.originalUrl,
      statusCode: res.statusCode,
      durationMs,
      organizationId: req.auth?.organizationId,
    });
  });

  next();
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const requestId = req.requestId ?? 'unknown';

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        details: err.details,
        requestId,
      },
    });
    return;
  }

  logger.error('Unhandled server error', {
    requestId,
    errorName: err instanceof Error ? err.name : 'UnknownError',
    errorMessage: err instanceof Error ? err.message : String(err),
  });

  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred. Reference the requestId for support.',
      requestId,
    },
  });
}

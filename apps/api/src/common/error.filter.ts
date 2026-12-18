import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Inject } from '@nestjs/common';
import type { ErrorCode, ErrorEnvelope } from '@socialbot/contracts';
import type { Request, Response } from 'express';
import { AppError } from './app-error.js';
import { LOGGER } from '../infra/tokens.js';
import type { Logger } from './logger.js';

const HTTP_TO_CODE: Record<number, ErrorCode> = {
  400: 'bad_request',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'bad_request',
  415: 'bad_request',
  429: 'rate_limited',
};

/** Standard error envelope {code,message,requestId}. Never returns stack traces or provider errors. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  constructor(@Inject(LOGGER) private readonly log: Logger) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const requestId = req.requestId ?? 'unknown';
    let status = 500;
    let body: ErrorEnvelope['error'] = {
      code: 'internal_error',
      message: 'Something went wrong.',
      requestId,
    };

    if (exception instanceof AppError) {
      status = exception.status;
      body = { code: exception.code, message: exception.message, requestId, details: exception.details };
      if (exception.headers) for (const [k, v] of Object.entries(exception.headers)) res.setHeader(k, v);
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const code = HTTP_TO_CODE[status] ?? (status >= 500 ? 'internal_error' : 'bad_request');
      body = {
        code,
        message:
          status === 404
            ? 'Not found.'
            : code === 'internal_error'
              ? 'Something went wrong.'
              : 'Bad request.',
        requestId,
      };
    }
    if (status >= 500 && !(exception instanceof AppError && exception.code !== 'internal_error'))
      this.log.error({ err: exception, requestId, path: req.path }, 'request failed');
    if (res.headersSent) return;
    res.status(status).json({ error: body });
  }
}

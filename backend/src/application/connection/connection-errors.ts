import { HttpException } from '@nestjs/common';

const REASONS: Record<number, string> = {
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  429: 'Too Many Requests',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
};

/** `{statusCode, error, code, message}`: the shape callers branch on. Messages never carry provider text. */
export function connectionError(
  status: number,
  code: string,
  message: string,
): HttpException {
  return new HttpException(
    { statusCode: status, error: REASONS[status] ?? 'Error', code, message },
    status,
  );
}

export const connectionsDisabled = () =>
  connectionError(503, 'CONNECTIONS_DISABLED', 'Connection not available.');
export const notConnected = () =>
  connectionError(404, 'NOT_CONNECTED', 'No connection for this family.');
export const connectionExpired = () =>
  connectionError(409, 'CONNECTION_EXPIRED', 'The connection has expired.');
export const providerUnavailable = () =>
  connectionError(502, 'PROVIDER_UNAVAILABLE', 'The provider is unavailable.');

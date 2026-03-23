export type ApiErrorPayload = {
  code: string;
  message: string;
  details?: unknown;
  statusCode?: number;
};

export class ApiError extends Error {
  code: string;
  details?: unknown;
  statusCode: number;

  constructor(payload: ApiErrorPayload) {
    super(payload.message);
    this.code = payload.code;
    this.details = payload.details;
    this.statusCode = payload.statusCode ?? 400;
  }
}

export const toErrorResponse = (code: string, message: string, details?: unknown) => ({
  error: {
    code,
    message,
    details: details ?? null
  }
});

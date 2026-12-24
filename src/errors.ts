// Every error has the same shape (see docs/API_CONTRACT.md).
import type { NextFunction, Request, Response } from "express";

export function sendError(res: Response, status: number, code: string, message: string) {
  res.status(status).json({ error: { code, message } });
}

// Last handler in the app: catches anything a route threw.
export function errorHandler(error: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) {
  // Errors from express.json(), for example broken JSON, carry a 4xx status.
  if (error.status && error.status < 500) {
    return sendError(res, error.status, "VALIDATION_FAILED", "The request body could not be read");
  }
  // Print the message only, and tell the caller nothing about our internals.
  console.error("Request failed:", error.message);
  sendError(res, 500, "INTERNAL_ERROR", "Something went wrong");
}

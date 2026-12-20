import type { ErrorRequestHandler, RequestHandler } from "express";
import { z, ZodError } from "zod";

/** An error with an HTTP status, safe to show to the client. */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "ERROR",
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new HttpError(404, `${what} not found`, "NOT_FOUND");
export const conflict = (message: string) => new HttpError(409, message, "CONFLICT");

/** Parse and validate input; throws a ZodError that the error handler turns into a 400. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  return schema.parse(input);
}

export const idParam = z.object({ id: z.string().uuid() });

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new HttpError(404, `Route ${req.method} ${req.path} not found`, "NOT_FOUND"));
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: { code: "VALIDATION_ERROR", message: "Invalid request", issues: err.issues },
    });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  // Prisma unique-constraint violation
  if (err?.code === "P2002") {
    res.status(409).json({ error: { code: "CONFLICT", message: "A record with that value already exists" } });
    return;
  }
  if (err?.type === "entity.parse.failed") {
    res.status(400).json({ error: { code: "BAD_JSON", message: "Malformed JSON body" } });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong" } });
};

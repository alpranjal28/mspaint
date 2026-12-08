import type { NextFunction, Request, Response } from "express";

type Issues = { issues: { path: (string | number)[]; message: string }[] };
/** A zod schema, as far as parse() needs one (the schemas live in @repo/common). */
type Schema<T> = { safeParse(value: unknown): { success: true; data: T } | { success: false; error: Issues } };

/**
 * Turns a zod error into a response the frontend can show as-is: the first
 * issue, after its field name unless `bare` (for messages that say it all,
 * like "Invalid room ID").
 */
export function validationError(error: Issues, bare = false) {
  const issue = error.issues[0];
  const field = bare ? "" : issue?.path.join(".");
  return {
    message: issue ? `${field ? `${field}: ` : ""}${issue.message}` : "Invalid request",
    issues: error.issues,
  };
}

/**
 * Checks a request part (params, query or body) against its schema. Answers
 * 400 and returns null when it doesn't fit. Path params answer with the bare
 * message: the field name means nothing to a reader there.
 */
export function parse<T>(schema: Schema<T>, value: unknown, res: Response, bare = false): T | null {
  const parsed = schema.safeParse(value ?? {});
  if (parsed.success) return parsed.data;
  res.status(400).json(validationError(parsed.error, bare));
  return null;
}

/**
 * A route handler with the usual ending: anything thrown is logged under
 * `label` and answered 500 with `failure` (Express 4 doesn't catch async
 * errors by itself; an uncaught one would leave the request hanging).
 */
export function handle(
  label: string,
  failure: string,
  fn: (req: Request, res: Response) => Promise<unknown> | unknown
) {
  return async (req: Request, res: Response, _next: NextFunction) => {
    try {
      await fn(req, res);
    } catch (error) {
      console.error(`${label} error:`, error);
      if (!res.headersSent) res.status(500).json({ message: failure });
    }
  };
}

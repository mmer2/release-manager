import { ApiError } from "../../api/client";

/** The server's message for one field, when it refused the request because of that field. */
export function fieldError(error: unknown, field: string): string | undefined {
  return error instanceof ApiError
    ? error.fields?.find((f) => f.field === field)?.message
    : undefined;
}

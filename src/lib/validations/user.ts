import { z } from "zod";

export const userNameSchema = z
  .string()
  .trim()
  .min(1, { message: "Name cannot be empty." })
  .max(32, { message: "Please use 32 characters at maximum." });

export type UserNameInput = z.infer<typeof userNameSchema>;

export const MAX_USER_SEARCH_QUERY_LENGTH = 200;

/** Teammate search text (REST, Server Action, MCP resolve_user). */
export const userSearchQuerySchema = z
  .string()
  .max(MAX_USER_SEARCH_QUERY_LENGTH, {
    message: `Query must be at most ${MAX_USER_SEARCH_QUERY_LENGTH} characters`,
  });

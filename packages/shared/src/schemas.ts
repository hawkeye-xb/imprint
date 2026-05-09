import { z } from "zod";

/**
 * Memory paths: `users/preferences.md`, `projects/foo/decisions.md`,
 * `dev/notes`, etc. Must start and end with alphanumeric, allow `.` for
 * file extensions and `_-/` as separators in between, and reject `..` to
 * keep them from looking like relative-path traversal.
 */
export const pathSchema = z
  .string()
  .min(1, "path required")
  .max(256, "path too long")
  .regex(
    /^[a-zA-Z0-9][a-zA-Z0-9_\-\/.]*[a-zA-Z0-9_\-]$|^[a-zA-Z0-9]$/,
    "path must be alphanumeric with /, -, _, . separators",
  )
  .refine((p) => !p.includes("//"), "path must not contain //")
  .refine((p) => !p.startsWith("/"), "path must not start with /")
  .refine((p) => !p.includes(".."), "path must not contain ..");

/** Path or empty string (used by `ls`). */
export const pathOrRootSchema = z.union([z.literal(""), z.literal("/"), pathSchema]);

export const memoryContentSchema = z
  .string()
  .min(1, "content required")
  .max(64 * 1024, "content too long (>64KB)");

export const tokenNameSchema = z.string().min(1).max(64);

export const createTokenRequestSchema = z.object({
  name: tokenNameSchema,
});

export const writeMemoryRequestSchema = z.object({
  path: pathSchema,
  content: memoryContentSchema,
});

export const updateMemoryRequestSchema = z.object({
  content: memoryContentSchema,
});

export const recallQuerySchema = z.object({
  q: z.string().min(1).max(512).optional(),
  path: pathSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

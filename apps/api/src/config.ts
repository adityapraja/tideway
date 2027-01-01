import { z } from "zod";

// Single module responsible for reading and validating API environment config.
const envSchema = z.object({
  API_PORT: z.coerce.number().int().min(1).max(65535),
  DATABASE_URL: z
    .string()
    .min(1)
    .refine(
      (url) => url.startsWith("postgres://") || url.startsWith("postgresql://"),
      "must start with postgres:// or postgresql://"
    ),
});

export type ApiConfig = z.infer<typeof envSchema>;

export function loadConfig(): ApiConfig {
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("\n");

    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        service: "api",
        level: "error",
        message: "Invalid or missing environment configuration",
        details: issues,
      })
    );
    process.exit(1);
  }

  return result.data;
}

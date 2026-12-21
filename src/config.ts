import * as z from 'zod';

const list = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0),
  )
  .optional();

const schema = z.object({
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  ALLOWED_HOSTS: list,
  ALLOWED_ORIGINS: list,
});

export interface Config {
  host: string;
  port: number;
  allowedHosts?: string[];
  allowedOrigins?: string[];
}

/** Reads configuration from environment variables, failing fast on bad values. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(parsed.error)}`);
  }
  const { HOST, PORT, ALLOWED_HOSTS, ALLOWED_ORIGINS } = parsed.data;
  return {
    host: HOST,
    port: PORT,
    ...(ALLOWED_HOSTS?.length ? { allowedHosts: ALLOWED_HOSTS } : {}),
    ...(ALLOWED_ORIGINS?.length ? { allowedOrigins: ALLOWED_ORIGINS } : {}),
  };
}

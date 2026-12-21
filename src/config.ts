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

const port = z.coerce.number().int().min(0).max(65535);

const schema = z.object({
  HOST: z.string().default('127.0.0.1'),
  PORT: port.default(3000),
  ALLOWED_HOSTS: list,
  ALLOWED_ORIGINS: list,
  PUBLIC_URL: z.url({ protocol: /^https?$/ }).optional(),
  PAY_PORT: port.default(0),
});

export interface Config {
  host: string;
  port: number;
  allowedHosts?: string[];
  allowedOrigins?: string[];
  /** Origin buyers reach this server at. Payment links are built from it. */
  publicUrl?: string;
  /** Port of the loopback payment page when serving MCP over stdio. 0 picks a free one. */
  payPort: number;
}

/** Reads configuration from environment variables, failing fast on bad values. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(parsed.error)}`);
  }
  const { HOST, PORT, ALLOWED_HOSTS, ALLOWED_ORIGINS, PUBLIC_URL, PAY_PORT } = parsed.data;
  return {
    host: HOST,
    port: PORT,
    ...(ALLOWED_HOSTS?.length ? { allowedHosts: ALLOWED_HOSTS } : {}),
    ...(ALLOWED_ORIGINS?.length ? { allowedOrigins: ALLOWED_ORIGINS } : {}),
    ...(PUBLIC_URL ? { publicUrl: PUBLIC_URL } : {}),
    payPort: PAY_PORT,
  };
}

/** The origin to put in links when none is configured: the address the server bound to. */
export function localOrigin(host: string, boundPort: number): string {
  const name = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
  return `http://${name.includes(':') ? `[${name}]` : name}:${boundPort}`;
}

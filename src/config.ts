import * as z from 'zod';
import { STRIPE_TEST_KEY } from './adapters/payment/keys.ts';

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
  DATABASE_PATH: z.string().min(1).optional(),
  PAYMENT_PROVIDER: z.enum(['mock', 'stripe']).default('mock'),
  STRIPE_SECRET_KEY: z
    .string()
    .regex(STRIPE_TEST_KEY, 'must be a Stripe test-mode key (sk_test_… or rk_test_…)')
    .optional(),
});

/** How buyers pay. The Stripe key is a secret: it is never logged or returned by a tool. */
export type PaymentConfig =
  { readonly provider: 'mock' } | { readonly provider: 'stripe'; readonly secretKey: string };

export interface Config {
  host: string;
  port: number;
  allowedHosts?: string[];
  allowedOrigins?: string[];
  /** Origin buyers reach this server at. Payment links are built from it. */
  publicUrl?: string;
  /** Port of the loopback payment page when serving MCP over stdio. 0 picks a free one. */
  payPort: number;
  payment: PaymentConfig;
  /** SQLite file that carts, checkouts and orders are kept in. Unset keeps them in memory. */
  databasePath?: string;
}

/** Reads configuration from environment variables, failing fast on bad values. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(parsed.error)}`);
  }
  const { HOST, PORT, ALLOWED_HOSTS, ALLOWED_ORIGINS, PUBLIC_URL, PAY_PORT } = parsed.data;
  const { PAYMENT_PROVIDER, STRIPE_SECRET_KEY, DATABASE_PATH } = parsed.data;
  if (PAYMENT_PROVIDER === 'stripe' && !STRIPE_SECRET_KEY) {
    throw new Error(
      'Invalid configuration:\nSTRIPE_SECRET_KEY is required when PAYMENT_PROVIDER is stripe',
    );
  }
  return {
    host: HOST,
    port: PORT,
    ...(ALLOWED_HOSTS?.length ? { allowedHosts: ALLOWED_HOSTS } : {}),
    ...(ALLOWED_ORIGINS?.length ? { allowedOrigins: ALLOWED_ORIGINS } : {}),
    ...(PUBLIC_URL ? { publicUrl: PUBLIC_URL } : {}),
    payPort: PAY_PORT,
    payment:
      PAYMENT_PROVIDER === 'stripe' && STRIPE_SECRET_KEY
        ? { provider: 'stripe', secretKey: STRIPE_SECRET_KEY }
        : { provider: 'mock' },
    ...(DATABASE_PATH ? { databasePath: DATABASE_PATH } : {}),
  };
}

/** The origin to put in links when none is configured: the address the server bound to. */
export function localOrigin(host: string, boundPort: number): string {
  const name = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
  return `http://${name.includes(':') ? `[${name}]` : name}:${boundPort}`;
}

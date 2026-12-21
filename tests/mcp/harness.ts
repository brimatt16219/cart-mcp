import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StaticCatalog } from '../../src/adapters/demo/catalog.ts';
import type { MockPaymentProvider } from '../../src/adapters/payment/mock.ts';
import type { Product } from '../../src/domain/catalog.ts';
import { createHttpApp, type HttpApp } from '../../src/http/app.ts';
import { createRuntime, type Runtime } from '../../src/runtime.ts';
import { FakeClock, PRODUCTS, sequentialIds } from '../app/harness.ts';

export const BASE = 'http://127.0.0.1';

type Fetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface ElicitationSeen {
  readonly message: string;
  readonly url: string;
}

export interface ModernClientOptions {
  /** Called when the server asks the host to open a link. Returns what the buyer did. */
  readonly onPaymentLink: (seen: ElicitationSeen) => 'accept' | 'decline' | 'cancel';
}

export interface TestApp {
  readonly http: HttpApp;
  readonly runtime: Runtime;
  readonly clock: FakeClock;
  readonly catalog: StaticCatalog;
  readonly payments: MockPaymentProvider;
  /** Sends a request to the app in-process, with the Host header a real client would send. */
  request(input: string | URL, init?: RequestInit): Promise<Response>;
  /** A client that speaks the 2025 protocol, as most hosts still do. */
  legacyClient(): Promise<Client>;
  /** A client that speaks 2026-07-28, optionally able to open payment links. */
  modernClient(options?: ModernClientOptions): Promise<Client>;
  close(): Promise<void>;
}

export function createTestApp(products: readonly Product[] = PRODUCTS): TestApp {
  const clock = new FakeClock();
  const catalog = new StaticCatalog(products);
  const runtime = createRuntime({
    publicUrl: BASE,
    overrides: { catalog, clock, ids: sequentialIds() },
  });
  const payments = runtime.mockPayments;
  if (!payments) {
    throw new Error('The test app expects simulated payments');
  }
  const http = createHttpApp({ runtime, host: '127.0.0.1' });
  const clients: Client[] = [];

  const request: Fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set('host', new URL(input).host);
    return http.app.request(input, { ...init, headers });
  };

  async function connect(client: Client): Promise<Client> {
    clients.push(client);
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: request }),
    );
    return client;
  }

  return {
    http,
    runtime,
    clock,
    catalog,
    payments,
    request,
    legacyClient: () => connect(new Client({ name: 'legacy-host', version: '0.0.0' })),
    modernClient(options) {
      const client = new Client(
        { name: 'modern-host', version: '0.0.0' },
        {
          capabilities: options ? { elicitation: { url: {} } } : {},
          versionNegotiation: { mode: 'auto' },
        },
      );
      if (options) {
        client.setRequestHandler('elicitation/create', async (elicitation) => {
          const params = elicitation.params as { message: string; url?: string };
          return {
            action: options.onPaymentLink({ message: params.message, url: params.url ?? '' }),
          };
        });
      }
      return connect(client);
    },
    async close() {
      await Promise.all(clients.map((client) => client.close()));
      await http.mcp.close();
    },
  };
}

export interface ToolOutcome<T> {
  readonly data: T;
  readonly text: string;
  readonly isError: boolean;
}

/** Calls a tool and returns its structured content, text and error flag. */
export async function call<T>(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolOutcome<T>> {
  const result = await client.callTool({ name, arguments: args });
  const content = (result.content ?? []) as { type: string; text?: string }[];
  return {
    data: result.structuredContent as T,
    text: content.map((block) => block.text ?? '').join('\n'),
    isError: result.isError === true,
  };
}

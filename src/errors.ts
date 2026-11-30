import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

export type ErrorKind =
  | 'no_key'
  | 'invalid_key'
  | 'key_unusable'
  | 'timeout'
  | 'network'
  | 'http'
  | 'bad_response'
  | 'not_found'
  | 'invalid_input';

export class OpenLuxError extends Error {
  override name = 'OpenLuxError';
  constructor(
    readonly kind: ErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(redactSecrets(message));
  }
}

/** Masks anything that looks like an API key so it never reaches the model context or logs. */
export function redactSecrets(text: string): string {
  return text
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, 'sk-***')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]{6,}=*/gi, '$1***');
}

export function noKeyMessage(siteUrl: string): string {
  return (
    'This tool needs your OpenLux API key. Set the OPENLUX_API_KEY environment variable in your MCP client ' +
    `configuration, then restart the server. You can create a key at ${siteUrl}/console/token`
  );
}

export function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: redactSecrets(message) }] };
}

/** Converts any thrown value into an MCP tool error result instead of a protocol error. */
export function toToolError(err: unknown): CallToolResult {
  if (err instanceof OpenLuxError) return errorResult(err.message);
  if (err instanceof Error) return errorResult(`Unexpected error: ${err.message}`);
  return errorResult('Unexpected error');
}

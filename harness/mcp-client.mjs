// Small MCP client: JSON-RPC 2.0 over HTTP. No packages.
export class McpClient {
  constructor(url, token) {
    this.url = url;
    this.token = token;
    this.id = 0;
  }

  async rpc(method, params) {
    this.id += 1;
    const res = await fetch(this.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: this.id, method, params }),
    });
    if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
    const msg = await res.json();
    if (msg.error) throw new Error(`${method}: ${msg.error.message}`);
    return msg.result;
  }

  async init() { return this.rpc('initialize', { protocolVersion: '2025-06-18' }); }
  async tools() { return (await this.rpc('tools/list', {})).tools; }

  async call(name, args = {}) {
    const result = await this.rpc('tools/call', { name, arguments: args });
    if (result.structuredContent) return result.structuredContent;
    const text = result.content?.find((c) => c.type === 'text')?.text ?? '{}';
    return JSON.parse(text);
  }
}

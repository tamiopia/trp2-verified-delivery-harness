// Small OpenAI-compatible model client for the builder stage.
// Returns null when no gateway is configured, so the builder falls back to
// the template path.
export async function callModel(gateway, messages, { timeoutMs = 120000 } = {}) {
  const base = String(gateway?.base_url ?? gateway?.baseUrl ?? process.env.SIMHOURS_MODEL_OPENAI_BASE_URL ?? '').replace(/\/+$/, '');
  const key = gateway?.api_key ?? gateway?.apiKey ?? process.env.SIMHOURS_MODEL_API_KEY ?? '';
  if (!base) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ model: gateway?.model ?? process.env.SIMHOURS_MODEL ?? 'gpt-4o-mini', messages, temperature: 0.2 }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const j = await res.json();
    return j?.choices?.[0]?.message?.content ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

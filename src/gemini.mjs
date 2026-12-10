// Direct Gemini call (no proxy). JSON output. Retries only on 500/503, never on 429.

export const GEMINI_MODEL = 'gemini-3.1-flash-lite';
const ENDPOINT = (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

export class GeminiError extends Error {
  constructor(message, { status, kind } = {}) {
    super(message);
    this.status = status;
    this.kind = kind; // 'quota' | 'auth' | 'bad_request' | 'server' | 'parse'
  }
}

const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));

export async function askGemini({
  apiKey,
  question,
  model = GEMINI_MODEL,
  fetchImpl = fetch,
  sleep = sleepReal,
  maxRetries = 2,
}) {
  const body = {
    systemInstruction: {
      parts: [{ text: 'You are a concise, helpful assistant. Answer in plain text inside the "answer" field.' }],
    },
    contents: [{ role: 'user', parts: [{ text: question }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: { answer: { type: 'STRING' } },
        required: ['answer'],
      },
    },
  };

  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl(ENDPOINT(model), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
    });

    if (res.ok) {
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') ?? '';
      try {
        const parsed = JSON.parse(text);
        if (typeof parsed.answer !== 'string') throw new Error('no answer field');
        return parsed.answer;
      } catch {
        throw new GeminiError('Gemini returned an unexpected response', { status: 200, kind: 'parse' });
      }
    }

    const { status } = res;
    if ((status === 500 || status === 503) && attempt < maxRetries) {
      await sleep(1000 * 2 ** attempt);
      continue;
    }
    if (status === 429) throw new GeminiError('Gemini rate limit or quota reached', { status, kind: 'quota' });
    if (status === 401 || status === 403) throw new GeminiError('Gemini rejected the API key', { status, kind: 'auth' });
    if (status === 400) {
      // Google returns 400 INVALID_ARGUMENT for malformed or invalid keys too.
      let reason = '';
      try {
        reason = JSON.stringify((await res.json())?.error?.details ?? '');
      } catch {
        /* ignore */
      }
      const kind = reason.includes('API_KEY_INVALID') ? 'auth' : 'bad_request';
      throw new GeminiError(kind === 'auth' ? 'Gemini rejected the API key' : 'Gemini rejected the request', {
        status,
        kind,
      });
    }
    throw new GeminiError(`Gemini is unavailable (HTTP ${status})`, { status, kind: 'server' });
  }
}

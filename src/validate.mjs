// Input validation.

// Google AI Studio keys: "AIza" followed by 35 URL-safe characters.
const GEMINI_KEY = /^AIza[0-9A-Za-z_-]{35}$/;
export const MAX_QUESTION_CHARS = 2000;

export function validateGeminiKey(raw) {
  const key = (raw || '').trim();
  if (!key) return { ok: false, error: 'Usage: /setkey <your Gemini API key>' };
  if (!GEMINI_KEY.test(key)) {
    return { ok: false, error: 'That does not look like a Gemini API key (expected AIza... , 39 characters).' };
  }
  return { ok: true, value: key };
}

export function validateQuestion(raw) {
  const q = (raw || '').trim();
  if (!q) return { ok: false, error: 'Usage: /ask <your question>' };
  if (q.length > MAX_QUESTION_CHARS) {
    return { ok: false, error: `Question too long (${q.length}/${MAX_QUESTION_CHARS} characters).` };
  }
  return { ok: true, value: q };
}

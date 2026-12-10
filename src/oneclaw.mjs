// Minimal 1Claw REST client using only endpoints documented in docs/llms-full.txt:
//   POST   /v1/auth/agent-token                     (agent authentication)
//   GET    /v1/vaults/:vault_id/secrets/:path       (fetch a secret)
//   PUT    /v1/vaults/:vault_id/secrets/:path       (create or update a secret)
//   DELETE /v1/vaults/:vault_id/secrets/:path       (delete a secret)
//   GET    /v1/vaults/:vault_id/secrets?prefix=...  (list metadata, no values)
// Every HTTP call is counted so usage against the monthly quota is visible.

export const BASE_URL = 'https://api.1claw.co';
const REFRESH_MARGIN_MS = 60_000; // refresh the JWT a minute before expiry
const MIN_EXCHANGE_INTERVAL_MS = 60_000; // never hit agent-token more than once a minute

export class OneClawError extends Error {
  constructor(message, { status, type } = {}) {
    super(message);
    this.status = status;
    this.type = type;
  }
}

export function encodePath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

export function createOneClaw({ apiKey, agentId, vaultId, baseUrl = BASE_URL, fetchImpl = fetch, now = Date.now }) {
  const stats = { total: 0, byOp: {}, quotaUsed: null };
  let token = null;
  let tokenExpiresAt = 0;
  let lastExchangeAt = -Infinity;

  async function call(op, url, init) {
    stats.total += 1;
    stats.byOp[op] = (stats.byOp[op] || 0) + 1;
    const res = await fetchImpl(url, init);
    const used = res.headers?.get?.('X-RateLimit-Requests-Used');
    if (used) stats.quotaUsed = used;
    return res;
  }

  async function problem(res, fallback) {
    let detail = '';
    let type;
    try {
      const body = await res.json();
      detail = body.detail || body.title || '';
      type = body.type;
    } catch {
      /* no JSON body */
    }
    return new OneClawError(`${fallback} (HTTP ${res.status}${detail ? `: ${detail}` : ''})`, {
      status: res.status,
      type,
    });
  }

  async function getToken() {
    if (token && now() < tokenExpiresAt - REFRESH_MARGIN_MS) return token;
    if (now() - lastExchangeAt < MIN_EXCHANGE_INTERVAL_MS) {
      throw new OneClawError('1Claw token exchange throttled (max once per 60s); check agent credentials', {
        status: 429,
      });
    }
    lastExchangeAt = now();
    const res = await call('auth', `${baseUrl}/v1/auth/agent-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agent_id: agentId, api_key: apiKey }),
    });
    if (!res.ok) throw await problem(res, '1Claw agent authentication failed');
    const body = await res.json();
    token = body.access_token;
    tokenExpiresAt = now() + (Number(body.expires_in) || 900) * 1000;
    return token;
  }

  async function authed(op, method, url, body) {
    const send = async () =>
      call(op, url, {
        method,
        headers: {
          Authorization: `Bearer ${await getToken()}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    let res = await send();
    if (res.status === 401) {
      // Token revoked or expired early: drop it and retry once (exchange is still rate-guarded).
      token = null;
      res = await send();
    }
    return res;
  }

  const secretUrl = (path) => `${baseUrl}/v1/vaults/${vaultId}/secrets/${encodePath(path)}`;

  return {
    stats,

    /** Returns the secret value, or null when it does not exist or was deleted. */
    async getSecret(path) {
      const res = await authed('get', 'GET', secretUrl(path));
      if (res.status === 404 || res.status === 410) return null;
      if (!res.ok) throw await problem(res, `1Claw read failed for ${path}`);
      const body = await res.json();
      return body.value;
    },

    async putSecret(path, value, metadata = {}) {
      const res = await authed('put', 'PUT', secretUrl(path), { type: 'api_key', value, metadata });
      if (!res.ok) throw await problem(res, `1Claw write failed for ${path}`);
    },

    /** Returns true if something was deleted, false if it did not exist. */
    async deleteSecret(path) {
      const res = await authed('delete', 'DELETE', secretUrl(path));
      if (res.status === 404 || res.status === 410) return false;
      if (!res.ok) throw await problem(res, `1Claw delete failed for ${path}`);
      return true;
    },

    /** Checks existence through the list endpoint, which never returns values. */
    async hasSecret(path) {
      const url = `${baseUrl}/v1/vaults/${vaultId}/secrets?prefix=${encodeURIComponent(path)}`;
      const res = await authed('list', 'GET', url);
      if (res.status === 404) return false;
      if (!res.ok) throw await problem(res, `1Claw list failed for ${path}`);
      const body = await res.json();
      return (body.secrets || []).some((s) => s.path === path);
    },
  };
}

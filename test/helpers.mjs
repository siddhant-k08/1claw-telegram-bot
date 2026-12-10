// Test helpers: a scripted fetch mock and a fake grammY context.

export function jsonResponse(status, body, headers = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (k) => headers[k] ?? null },
    json: async () => {
      if (body === undefined) throw new Error('no body');
      return body;
    },
  };
}

/** fetch mock: routes is an array of [matcher(url, init) => bool, response | fn]. Records calls. */
export function mockFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, init });
    for (const [match, res] of routes) {
      if (match(url, init)) return typeof res === 'function' ? res(url, init) : res;
    }
    throw new Error(`unmocked request ${init.method || 'GET'} ${url}`);
  };
  fn.calls = calls;
  return fn;
}

export function fakeCtx({ id = 42, chatType = 'private', match = '', deleteFails = false } = {}) {
  const events = [];
  return {
    events,
    from: { id },
    chat: { type: chatType },
    match,
    deleteMessage: async () => {
      events.push('delete');
      if (deleteFails) throw new Error('cannot delete');
    },
    reply: async (text) => {
      events.push(`reply:${text}`);
    },
    replyWithChatAction: async () => {},
  };
}

export const silentLog = { info() {}, ok() {}, warn() {}, error() {} };

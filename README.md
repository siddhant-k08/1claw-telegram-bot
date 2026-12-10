# 1Claw Telegram Bot

A small Telegram bot that answers questions with Google Gemini. The twist: every user brings their own Gemini API key, and the bot never keeps those keys on its own server. They live in a [1Claw](https://1claw.co) vault under `users/<telegram_id>/gemini`. The Telegram bot token is in the vault too, so the only secret on disk is the 1Claw agent key.

![Bot startup](assets/startup.png)

## Commands

- `/setkey <key>` saves your Gemini key. The bot deletes your message first, checks the key, then stores it. Only works in a private chat.
- `/ask <question>` asks Gemini using your key.
- `/status` tells you whether a key is saved. It never shows the key.
- `/removekey` deletes your key from the vault.

![Telegram chat](assets/telegram-chat.png)

## Running it

You need Node.js 20.6+, a 1Claw account (the free tier is fine), and a bot token from [@BotFather](https://t.me/BotFather). Users get their own keys from [Google AI Studio](https://aistudio.google.com/apikey).

**In the 1Claw dashboard:**

1. Create a vault and note its ID.
2. Add a secret at `bot/telegram-token` (type `api_key`) holding your BotFather token. Don't put the token in `.env`.
3. Register an agent and copy its ID and API key (`ocv_...`, shown once).
4. Give the agent two policies on that vault:
   - `bot/telegram-token`: `read`
   - `users/*/gemini`: `read`, `write`, `delete`

   `delete` has to be granted on its own; `write` doesn't include it. `read` also covers listing metadata, which `/status` relies on.
5. Optionally, bind the agent to this vault only (Token Scoping card). Worth doing.

**Then:**

```bash
npm install
cp .env.example .env   # fill in ONECLAW_API_KEY, ONECLAW_AGENT_ID, VAULT_ID
npm test
npm start
```

When you stop it with `Ctrl+C`, it prints how many 1Claw calls it made:

```
  1Claw requests this run: 6  (auth=1 get=2 put=1 list=1 delete=1)  |  month-to-date per API: 23
```

![Shutdown counter](assets/shutdown-counter.png)

## Staying inside the free tier

1Claw's free tier gives you 100 API calls a month and 10 secrets, and every HTTP request counts (including the token exchange). Older orgs keep 1,000 calls and 50 secrets until Jan 1, 2027. So the bot is stingy:

- Startup costs 2 calls: get a JWT, read the Telegram token.
- The JWT is refreshed only when a request actually needs it, about once per 15 minutes of activity at most.
- `/setkey` and `/removekey` cost 1 call each.
- `/ask` costs 1 call, then the key is cached in memory for 5 minutes, so follow-up questions are free.
- `/status` is free if the key is cached, otherwise 1 metadata call (no secret value is fetched).

There's no polling of 1Claw. With the bot token taking one secret slot, the free tier fits 9 users. If the vault is full or the monthly quota runs out, users get a plain message saying so.

## How it's put together

```
index.mjs          startup, command wiring, shutdown counter
src/handlers.mjs   command logic, rate limits, 5 min key cache
src/oneclaw.mjs    1Claw REST client with JWT caching and request counting
src/gemini.mjs     Gemini call, JSON output, retries on 500/503
src/validate.mjs   key format and question length checks
src/config.mjs     env validation
src/log.mjs        masked IDs and pseudonymous user tags for logs
```

The bot talks to 1Claw's REST API with plain `fetch` rather than `@1claw/sdk`, mainly so every request can be counted. That leaves grammY as the only runtime dependency. Endpoints used:

- `POST /v1/auth/agent-token`
- `GET / PUT / DELETE /v1/vaults/{vault}/secrets/{path}`
- `GET /v1/vaults/{vault}/secrets?prefix=...` (for `/status`, metadata only)

Gemini is called at `v1beta/models/gemini-3.1-flash-lite:generateContent` with JSON output (`{ "answer": string }`). The key goes in the `x-goog-api-key` header, not the URL, so it won't show up in proxy logs. 500 and 503 errors are retried twice; 429 is not.

Each user is rate limited: `/ask` 5 per minute, `/setkey` 3 per 10 minutes, `/status` and `/removekey` 5 per minute.

## Security

### What it does

- Keys are never logged, echoed back, or written to disk. Tests check that error messages don't leak them.
- Logs only show the first segment of agent and vault IDs. Telegram users appear as per-run pseudonyms like `u-3abec022` (an HMAC with a random salt), so screenshots are safe to share.
- The vault path is built from Telegram's `from.id`, never from user input, so nobody can touch someone else's key.
- `/setkey` is refused in groups, and the message is deleted right away. If deletion fails, the bot asks the user to delete it manually.

### If the server gets compromised

To be upfront: the bot has to read users' keys to do its job, so anyone who takes over the server can read them too. 1Claw doesn't change that. What it changes is how far the damage spreads and how quickly you can shut it down.

An attacker on the box could take the agent key from `.env` and use it to read, overwrite, or delete any user key, read the bot token, and grab whatever keys are sitting in the 5 minute cache.

They could not reach other secrets in your 1Claw org (the policies and vault binding stop that), find keys in a disk image or backup (there aren't any), or hide their reads (1Claw's audit log records them).

If it happens:

1. Deactivate or rotate the agent key in the 1Claw dashboard. This cuts off vault access immediately.
2. Revoke the bot token in @BotFather and save the new one at `bot/telegram-token`.
3. Check the audit log to see which `users/*/gemini` secrets were read and when.
4. Ask those users to revoke their Gemini keys and `/setkey` a new one.
5. Rebuild the server, put the new agent key in `.env`, and restart.

### Things to keep in mind

- Telegram bot chats aren't end-to-end encrypted, so a key passes through Telegram's servers before the bot deletes it. Rotating keys now and then is a good habit.
- Keep `.env` at `chmod 600` and out of git (it's already in `.gitignore`). Setting `api_key_expires_at` on the agent means a forgotten key eventually stops working.

## Tests

`npm test` runs 40 tests with Node's built-in runner, no network needed. They cover the 1Claw client (JWT caching, refresh, 401 handling, error masking), Gemini (JSON mode, retry rules), the handlers (delete-first `/setkey`, caching, `/status` privacy, rate limits), config validation, and log redaction.

## Notes

- The model name comes from the project brief. If Google renames it, update `GEMINI_MODEL` in `src/gemini.mjs`.
- Key validation expects the AI Studio format (`AIza` plus 35 characters).
- 1Claw API details follow [docs.1claw.co](https://docs.1claw.co).

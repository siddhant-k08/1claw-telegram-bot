# 1Claw Telegram Bot

A Telegram bot that answers questions with Google Gemini, using **each user's own Gemini API key**. Keys are never stored on the bot server or in a database: they live in a [1Claw](https://1claw.co) vault at `users/<telegram_id>/gemini`. Even the Telegram bot token is read from the vault at startup.

![Bot startup: 1Claw banner, masked agent and vault IDs, Telegram token loaded from the vault](assets/startup.png)

## Commands

| Command | What it does |
|---|---|
| `/setkey <key>` | Deletes your message immediately, validates the key, stores it in the vault. Private chat only. |
| `/ask <question>` | Fetches your key (cached in memory for 5 minutes), asks Gemini, replies with the answer. |
| `/removekey` | Deletes your secret from the vault. |
| `/status` | Says whether a key is stored. Never shows the key. |

![Telegram chat: /start lists the commands](assets/telegram-chat.png)

## Requirements

- Node.js 20.6 or newer (uses `node --env-file`)
- A 1Claw account (Free tier is enough; no Shroud or paid features are used)
- A Telegram bot token from [@BotFather](https://t.me/BotFather)
- Each user brings their own Gemini key from [Google AI Studio](https://aistudio.google.com/apikey)

## Setup

### 1. Create the bot in Telegram

Talk to @BotFather, run `/newbot`, and copy the token. Do not put it in `.env`.

### 2. Prepare 1Claw (dashboard)

1. **Vault:** create a vault (or use your existing one) and copy its UUID.
2. **Telegram token:** in that vault, add a secret at path `bot/telegram-token`, type `api_key`, value = the BotFather token.
3. **Agent:** register an agent (for example "telegram-bot"). Copy its **agent ID** and **API key** (`ocv_...`, shown only once).
4. **Policies** for the agent on that vault (least privilege):

   | Path pattern | Permissions |
   |---|---|
   | `bot/telegram-token` | `read` |
   | `users/*/gemini` | `read`, `write`, `delete` |

   `write` does not include delete in 1Claw, so `delete` must be granted explicitly. There is no separate `list` permission: `read` also covers listing metadata, which `/status` uses.
5. **Recommended hardening:** on the agent's Token Scoping card, bind it to this one vault only.

### 3. Configure and run

```bash
cd 1claw-telegram-bot
npm install
cp .env.example .env
# edit .env: ONECLAW_API_KEY, ONECLAW_AGENT_ID, VAULT_ID
npm test
npm start
```

Stop with `Ctrl+C`. The bot prints how many 1Claw requests it made during the run, and the month-to-date count when the API reports it:

```
  1Claw requests this run: 6  (auth=1 get=2 put=1 list=1 delete=1)  |  month-to-date per API: 23
```

![Shutdown: 1Claw request counter for the run and month to date](assets/shutdown-counter.png)

## Quota budget

1Claw's Free tier allows **100 API calls per month and 10 secrets** (organizations created before Nov 17, 2026 keep 1,000 calls and 50 secrets until Jan 1, 2027). Every HTTP call counts, including the token exchange. This bot is built to spend as little as possible:

| Action | 1Claw calls |
|---|---|
| Startup | 2 (token exchange + read Telegram token) |
| JWT refresh | 1 per token lifetime (default 15 min, only when a request needs it) |
| `/setkey` | 1 |
| `/ask` | 1 per user per 5 minutes, 0 when cached |
| `/status` | 0 if cached, else 1 (metadata list, no value) |
| `/removekey` | 1 |

There is no polling of 1Claw at all; tokens are refreshed lazily and at most once per 60 seconds. One secret is used by the bot token, so the Free tier fits **9 users**. When the vault is full or the quota is gone, users get a clear message instead of an error.

## Architecture

```
Telegram user
     |  /setkey /ask /status /removekey  (long polling via grammY)
     v
+---------------------------- bot process (Node 20, ESM) ----------------------------+
| index.mjs        startup, banner, command wiring, shutdown counter                 |
| src/handlers.mjs command logic, per-user rate limits, 5 min in-memory key cache    |
| src/oneclaw.mjs  1Claw REST client: JWT cached in memory, request counter          |
| src/gemini.mjs   direct Gemini call, JSON output, retries only on 500/503          |
| src/validate.mjs key format and question length checks                             |
| src/config.mjs   fail-fast env validation (3 variables only)                       |
+------------------------------------------------------------------------------------+
     |                                                  |
     | HTTPS, Bearer JWT (agent)                        | HTTPS, x-goog-api-key header
     v                                                  v
1Claw vault (HSM-backed)                          Gemini API
  bot/telegram-token                              gemini-3.1-flash-lite
  users/<telegram_id>/gemini
```

**1Claw endpoints used** (all from the official docs, called with `fetch`, no SDK needed):

- `POST /v1/auth/agent-token` exchange the agent key for a short-lived JWT
- `GET /v1/vaults/{vault}/secrets/{path}` read a key
- `PUT /v1/vaults/{vault}/secrets/{path}` store a key (`type: api_key`)
- `DELETE /v1/vaults/{vault}/secrets/{path}` remove a key
- `GET /v1/vaults/{vault}/secrets?prefix=...` existence check for `/status` (metadata only, never values)

The REST API is used directly instead of `@1claw/sdk` so every request can be counted exactly and the only runtime dependency is grammY.

**Gemini** is called at `generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent` with `responseMimeType: application/json` and a schema of `{ "answer": string }`. 500 and 503 are retried twice with backoff; 429 is never retried. The key goes in a header, never the URL, so it cannot leak through proxy or access logs.

**Rate limits per Telegram user:** `/ask` 5 per minute, `/setkey` 3 per 10 minutes, `/status` and `/removekey` 5 per minute.

## Threat model

### What is protected and how

| Asset | Where it lives | Protection |
|---|---|---|
| Users' Gemini keys | 1Claw vault only | HSM envelope encryption, agent policy scoped to `users/*/gemini` |
| Telegram bot token | 1Claw vault, then process memory | Never on disk |
| 1Claw agent key | `.env` on the bot server | The one secret on disk; scoped by policy |
| Keys in transit | Telegram chat | `/setkey` message deleted immediately; refused in groups |

The bot never logs, echoes, or writes keys to disk. Error messages are checked in tests to never contain keys. Logs show only the first segment of the agent and vault IDs, and Telegram user IDs appear as per-run pseudonyms (`u-3abec022`, an HMAC with a random salt generated at startup), so terminal output and screenshots are safe to share.

### What happens if the bot server is breached

Be honest about this: **the bot must be able to read every user's key in order to work, so an attacker who controls the server can too.** 1Claw does not change that fact; it changes how much damage is possible and how fast you can recover.

An attacker with code execution on the server can:

- Read `.env` and get the agent key, then read, overwrite, or delete any `users/*/gemini` secret and read `bot/telegram-token`.
- Read keys already cached in process memory (at most 5 minutes' worth of active users).
- Impersonate the bot on Telegram with the bot token.

An attacker **cannot**:

- Read other secrets in your 1Claw organization. The agent policy covers only `bot/telegram-token` and `users/*/gemini`, and vault binding keeps it out of other vaults.
- Get keys from a database dump, backup, or disk image of the bot server: there is no key database, and keys are never written to disk.
- Erase the trail: every read is recorded in the 1Claw audit log, so you can see exactly which secrets were accessed and when.

Compared with keeping keys in a local database, a server breach is still serious, but it is containable: one action in the dashboard (rotate or deactivate the agent key) immediately cuts the attacker off from every user key, even if they still sit on the server.

### Incident response

1. In the 1Claw dashboard, **deactivate or rotate the agent key**. This stops all vault access from the stolen `.env`.
2. In @BotFather, **revoke the bot token** (`/revoke`), and store the new one at `bot/telegram-token`.
3. Check the **1Claw audit log** for reads of `users/*/gemini` from unexpected times or IPs to find which users were exposed.
4. Tell affected users to **revoke their Gemini key** in Google AI Studio and run `/setkey` with a new one.
5. Rebuild the server from a clean image, put the new agent key in `.env`, restart.

### Other risks

- **Telegram itself:** the `/setkey` message passes through Telegram's servers before deletion. Bot chats are not end-to-end encrypted. Users who need more should rotate keys regularly.
- **Message deletion can fail** (for example, very old messages). The bot tells the user to delete it manually.
- **Malicious users:** rate limiting and input validation prevent quota draining. Each user can only touch their own path, because the path is built from Telegram's authenticated `from.id`, never from user input.
- **Agent key on disk:** keep `.env` at `chmod 600`, out of git (already in `.gitignore`), and set an `api_key_expires_at` on the agent so a forgotten key stops working.

## Tests

```bash
npm test
```

40 tests with Node's built-in runner, no network: 1Claw client (JWT caching, refresh, 401 handling, error masking), Gemini (JSON mode, retry on 500/503 only), handlers (delete-first `/setkey`, cache, `/status` privacy, per-user rate limits), config fail-fast, ID masking and bot token redaction in logs.

## Notes

- The Gemini model name `gemini-3.1-flash-lite` is taken from the project brief. If Google renames it, change `GEMINI_MODEL` in `src/gemini.mjs`.
- Gemini key validation expects the AI Studio format (`AIza` + 35 characters).
- Every 1Claw call follows the official docs at [docs.1claw.co](https://docs.1claw.co) ([full text](https://docs.1claw.co/llms-full.txt)).

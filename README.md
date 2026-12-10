# 1Claw Telegram Bot

A Telegram bot that answers questions with Google Gemini. Each user brings their own Gemini key, which is stored in a [1Claw](https://1claw.co) vault at `users/<telegram_id>/gemini` instead of on the bot server. The Telegram bot token lives in the vault too, so the only secret on disk is the 1Claw agent key.

![Bot startup](assets/startup.png)

## Commands

- `/setkey <key>` saves your Gemini key. Private chat only; your message is deleted right away.
- `/ask <question>` asks Gemini using your key.
- `/status` tells you if a key is saved. It never shows the key.
- `/removekey` deletes your key from the vault.

![Telegram chat](assets/telegram-chat.png)

## Setup

You need Node.js 20.6+, a 1Claw account (free tier works) and a bot token from [@BotFather](https://t.me/BotFather). Users get their keys from [Google AI Studio](https://aistudio.google.com/apikey).

In the 1Claw dashboard:

1. Create a vault and add the bot token as a secret at `bot/telegram-token`.
2. Register an agent and copy its ID and API key (`ocv_...`, shown once).
3. Give the agent `read` on `bot/telegram-token`, and `read`, `write`, `delete` on `users/*/gemini`. Binding it to this vault only is a good extra step.

Then:

```bash
npm install
cp .env.example .env   # set ONECLAW_API_KEY, ONECLAW_AGENT_ID, VAULT_ID
npm test
npm start
```

When you stop the bot with `Ctrl+C`, it prints how many 1Claw calls it made:

```
  1Claw requests this run: 6  (auth=1 get=2 put=1 list=1 delete=1)  |  month-to-date per API: 23
```

## Quota

The 1Claw free tier allows 100 API calls and 10 secrets per month. To stay inside that, the bot caches each user's key in memory for 5 minutes, only refreshes its token when needed, and never polls. With one secret taken by the bot token, the free tier fits 9 users.

## Security

- Keys are never logged, echoed back or written to disk.
- Each user can only touch their own key, since the vault path comes from Telegram's user ID, not from input.
- Logs mask vault and agent IDs and show users as per-run pseudonyms, so screenshots are safe to share.

The bot has to read users' keys to work, so a compromised server means those keys are exposed. If that happens, rotate the agent key in the 1Claw dashboard to cut off access, revoke the bot token in @BotFather, and check the 1Claw audit log to see which keys were read.

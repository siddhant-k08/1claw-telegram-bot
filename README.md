# 1Claw Telegram Bot

A Telegram bot that answers questions with Google Gemini. Each user brings their own Gemini key, which is stored in a [1Claw](https://1claw.co) vault instead of on the bot server. The Telegram bot token lives in the vault too.

![Bot startup](assets/startup.png)

## Commands

- `/setkey <key>` saves your Gemini key (private chat only; your message is deleted right away)
- `/ask <question>` asks Gemini
- `/status` tells you if a key is saved
- `/removekey` deletes your key

![Telegram chat](assets/telegram-chat.png)

## Setup

You need Node.js 20.6+, a 1Claw account (free tier works) and a bot token from [@BotFather](https://t.me/BotFather).

In 1Claw:

1. Create a vault and add the bot token as a secret at `bot/telegram-token`.
2. Create an agent and give it access to that vault: `read` on `bot/telegram-token`, and `read`, `write`, `delete` on `users/*/gemini`.

Then:

```bash
npm install
cp .env.example .env   # set ONECLAW_API_KEY, ONECLAW_AGENT_ID, VAULT_ID
npm start
```

Run the tests with `npm test`.

## Notes

- The free tier allows 100 API calls a month, so the bot caches keys in memory for 5 minutes and prints its 1Claw call count when it shuts down.
- Keys are never logged or written to disk. If the server is compromised, rotate the agent key in the 1Claw dashboard to cut off access.

# Telegram setup

1. Create a bot with BotFather.
2. Put the token in `TELEGRAM_BOT_TOKEN`.
3. Add authorised numeric user IDs to `TELEGRAM_AUTHORIZED_USER_IDS`.
4. Local development: `TELEGRAM_POLLING=true` and `npm run worker`.
5. Production: set the webhook to `/api/telegram/webhook` with `TELEGRAM_WEBHOOK_SECRET`.

Callbacks are signed, single-use, and bound to the authorised Telegram user. Facebook and LinkedIn drafts are approved independently. Nothing is published without human approval of that exact text.

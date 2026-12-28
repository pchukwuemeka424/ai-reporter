# Telegram setup

1. Create a bot with BotFather.
2. Put the token in `TELEGRAM_BOT_TOKEN`, or save it in the dashboard's Integrations settings.
3. Add authorised numeric user IDs to `TELEGRAM_AUTHORIZED_USER_IDS`, or save them in the dashboard.
4. Send `/start` to the bot in a private chat.
5. Keep the background worker running. Polling is enabled by default with `TELEGRAM_POLLING=true`. Start the worker with `npm run worker`, or use Docker Compose or the macOS service to run it continuously.
6. Optional webhook: set `TELEGRAM_POLLING=false` and set the webhook to `/api/telegram/webhook` with `TELEGRAM_WEBHOOK_SECRET`.

## Reviewing drafts

Each LinkedIn and Facebook draft arrives as a separate Telegram message. Long drafts are split into several messages, and the buttons are on the last one. All actions are processed by the background worker, so the dashboard does not need to be open.

- **APPROVE** approves that draft. It is scheduled for the next available posting slot when a social account is connected; otherwise it is saved as approved for manual posting.
- **REJECT** rejects the draft and cancels any pending publication.
- **REGENERATE** creates a new version and runs the fact, safety, and quality checks. The new version is sent to the same chat with fresh buttons. A version that fails checks can only be regenerated or rejected.
- **EDIT** asks for revision instructions in your next message.
- **VIEW SOURCES** shows the draft's sources.

After a decision, the buttons are replaced with the draft's status, including when the decision is made in the dashboard. If the draft was edited after it was sent, the bot sends the current version for review.

Send `/pending` to retrieve all drafts waiting for review, including older drafts. Use **SHOW MORE** or `/pending 2` to see additional pages. Review buttons expire after seven days; `/pending` sends fresh ones.

If automation is paused, approve and reject still work. Regeneration waits until automation resumes, for example with `/run`.

Callbacks are signed, single-use, and bound to the authorised Telegram user. Facebook and LinkedIn drafts are approved independently. Nothing is published without human approval of that exact text.

The worker must remain running and the host must be online for Telegram actions to be processed.

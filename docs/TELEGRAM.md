# Telegram setup

1. Create a bot with BotFather.
2. Put the token in `TELEGRAM_BOT_TOKEN`, or save it in the dashboard's Integrations settings.
3. Add authorised numeric user IDs to `TELEGRAM_AUTHORIZED_USER_IDS`, or save them in the dashboard.
4. Send `/start` to the bot in a private chat.
5. Keep the background worker running. Polling is enabled by default with `TELEGRAM_POLLING=true`. Start the worker with `npm run worker`, or use Docker Compose or the macOS service to run it continuously.
6. Optional webhook: set `TELEGRAM_POLLING=false` and set the webhook to `/api/telegram/webhook` with `TELEGRAM_WEBHOOK_SECRET`.

## Reviewing posts

One post is written per day and shared by LinkedIn and Facebook. Each message shows the post's date, status, platforms and scores. Long messages are split, and the buttons are on the last part. All actions are processed by the background worker, so the dashboard does not need to be open.

- **APPROVE** approves the post for both platforms. It is scheduled on the post's date for each connected social account; otherwise it is saved as approved for manual posting.
- **REJECT** rejects the post and cancels any pending publication. No replacement is generated automatically.
- **EDIT** replaces the text with your next message, up to 3,000 characters. Editing an approved post sends it back for approval. Send `/cancel` to stop.
- **AI REWRITE** asks for revision instructions in your next message.
- **REGENERATE** writes a new version of the same post and runs every check again. It is also available after a rejection. If the new version fails, the previous version is kept and the reason is shown.
- **DELETE** asks for confirmation, then removes the post from the calendar and cancels its publications.
- **VIEW SOURCES** shows the post's sources.

Telegram and the dashboard update the same record. After a decision in either place, the buttons are replaced with the post's status and any actions still available. Tap the status to see the date and current state. If the post was edited after it was sent, the bot sends the current version.

## Commands

| Command | Purpose |
| --- | --- |
| `/today` | Open today's post |
| `/post YYYY-MM-DD` | Open the post for that date |
| `/calendar` | List recent and upcoming saved posts with their status |
| `/pending` | Retrieve posts waiting for review, including older ones. Use **SHOW MORE** or `/pending 2` for more |
| `/cancel` | Cancel an edit in progress |
| `/status` | Show the latest workflow run |
| `/stop`, `/run` | Pause or resume automation (administrators only) |

Review buttons expire after seven days. Opening the post again sends fresh ones.

If automation is paused, approve, reject, edit and delete still work. Regeneration waits until automation resumes, for example with `/run`.

Callbacks are signed, single-use, and bound to the authorised Telegram user. Nothing is published without human approval of that exact text.

The worker must remain running and the host must be online for Telegram actions to be processed.

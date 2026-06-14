# Liquid Co-Invest Chat Agent

Node chatbot for a Liquid co-invest demo. It receives Twilio SMS webhooks or Telegram updates, reads/writes `data.json`, uses OpenAI for natural-language replies, and sends proactive reminders with `node-cron`.

## Quick Start

```bash
npm install
cp .env.example .env
npm start
```

`npm start` (or `npm run sms`) runs the SMS/Twilio server.

For Telegram, fill `TELEGRAM_BOT_TOKEN` in `.env`, then run:

```bash
npm run telegram:setup
npm run telegram
```

`npm run telegram:setup` configures the bot description and command menu. Open [@tryliquiddemo_bot](https://t.me/tryliquiddemo_bot) and send `/start`, `positions`, `buy 0.5 ETH`, or any of the demo commands below. The first Telegram chat that talks to the bot is saved to `data.json` as `telegramChatId`; set `TELEGRAM_CHAT_ID` in `.env` if you want to lock access to a specific chat before first use.

In another terminal:

```bash
ngrok http 3000
```

Set your Twilio Messaging webhook to:

```text
https://YOUR-NGROK-SUBDOMAIN.ngrok-free.app/sms
```

For Telegram webhook mode instead of polling, set your Telegram webhook to:

```text
https://YOUR-NGROK-SUBDOMAIN.ngrok-free.app/telegram
```

If you set `TELEGRAM_WEBHOOK_SECRET`, pass it as Telegram's `secret_token` when calling `setWebhook`. For local demos, `npm run telegram` is simpler because it uses `getUpdates` long polling and does not need ngrok.

Then text your Twilio number:

```text
positions
buy 0.5 ETH
remind me daily at 9am
alert me if BTC < 60000
trade history
```

## Poke-Style Demo Commands

These are deterministic demo responses, so they work even without real market data:

```text
What are the odds for knicks vs Spurs looking like
Research what's happening with Anthropic right now and suggest a good trade for me.
make a reminder in 2 minutes to trade on the nba game
when I say nba edge reply Knicks YES under 64%, Spurs spread over 40%.
nba edge
```

Custom commands are stored in `data.json` under `customCommands`. One-off reminders are stored as `type: "custom"` reminders with a `dueAt` timestamp and are checked every minute by the scheduler.

## Environment

Fill `.env` from `.env.example`.

```env
OPENAI_API_KEY=...
OPENAI_MODEL=gpt-4o-mini

TELEGRAM_BOT_TOKEN=...
TELEGRAM_CHAT_ID=
TELEGRAM_WEBHOOK_SECRET=
TELEGRAM_DROP_PENDING_UPDATES=false

TWILIO_ACCOUNT_SID=...
TWILIO_AUTH_TOKEN=...
TWILIO_PHONE_NUMBER=+15551234567
MY_PHONE_NUMBER=+15557654321
```

For Twilio API keys, use:

```env
TWILIO_ACCOUNT_SID=...
TWILIO_API_KEY_SID=...
TWILIO_API_KEY_SECRET=...
```

Inbound Twilio replies work through TwiML at `POST /sms`. Outbound proactive SMS needs a Twilio sender number plus valid account credentials.

## Demo Data

`data.json` is pre-seeded with:

- ETH, SOL, BTC demo Liquid co-invest positions
- Positive P&L
- One active daily reminder at 9am America/Toronto
- Two historical trades
- Memory for Subodh: medium-high risk, ETH/SOL preference

All writes are backed up to `data.backup.json` before replacing `data.json`.

## Endpoints

- `GET /health` - basic health check
- `POST /sms` - Twilio inbound SMS webhook
- `POST /telegram` - Telegram inbound webhook
- `POST /demo/send` - send a generated brief to `MY_PHONE_NUMBER`
- `POST /demo/reset-phone` - bind Subodh to `MY_PHONE_NUMBER`

## Smoke Test

```bash
npm run smoke
npm run smoke:http
npm run smoke:reminder
npm run smoke:telegram
```

The smoke test exercises the core demo flow without sending real SMS.
It uses a temp copy of `data.json`, so your seeded demo file stays clean.
The HTTP smoke test starts Express on an ephemeral local port, posts a Twilio-style `/sms` request, then closes the server.
The reminder smoke test creates a one-off reminder and fast-forwards the scheduler tick to prove it sends.
The Telegram smoke test runs fake Telegram updates through the bot, verifies rich HTML formatting, persists a Telegram chat ID, and confirms a due reminder is sent through the Telegram transport.

## Notes

- Trades are simulated. Nothing is executed on-chain or through an exchange.
- Price alerts check seeded `currentPrice` values every 15 minutes.
- Unknown numbers get a greeting unless `ALLOW_UNKNOWN_NUMBERS=true`.
- The assistant keeps the last 60 conversation messages per user and sends the last 20 to OpenAI.

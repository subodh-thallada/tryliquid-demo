# Liquid Co-Invest SMS AI Agent

Node/Express SMS agent for a Liquid co-invest demo. It receives Twilio SMS webhooks, reads/writes `data.json`, uses OpenAI for natural-language replies, and sends proactive reminders with `node-cron`.

## Quick Start

```bash
npm install
cp .env.example .env
node server.js
```

In another terminal:

```bash
ngrok http 3000
```

Set your Twilio Messaging webhook to:

```text
https://YOUR-NGROK-SUBDOMAIN.ngrok-free.app/sms
```

Then text your Twilio number:

```text
positions
buy 0.5 ETH
remind me daily at 9am
alert me if BTC < 60000
trade history
```

## Environment

Fill `.env` from `.env.example`.

```env
OPENAI_API_KEY=...
OPENAI_MODEL=gpt-4o-mini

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
- Memory for Alex: medium-high risk, ETH/SOL preference

All writes are backed up to `data.backup.json` before replacing `data.json`.

## Endpoints

- `GET /health` - basic health check
- `POST /sms` - Twilio inbound SMS webhook
- `POST /demo/send` - send a generated brief to `MY_PHONE_NUMBER`
- `POST /demo/reset-phone` - bind Alex to `MY_PHONE_NUMBER`

## Smoke Test

```bash
npm run smoke
npm run smoke:http
```

The smoke test exercises the core demo flow without sending real SMS.
It uses a temp copy of `data.json`, so your seeded demo file stays clean.
The HTTP smoke test starts Express on an ephemeral local port, posts a Twilio-style `/sms` request, then closes the server.

## Notes

- Trades are simulated. Nothing is executed on-chain or through an exchange.
- Price alerts check seeded `currentPrice` values every 15 minutes.
- Unknown numbers get a greeting unless `ALLOW_UNKNOWN_NUMBERS=true`.
- The assistant keeps the last 60 conversation messages per user and sends the last 20 to OpenAI.

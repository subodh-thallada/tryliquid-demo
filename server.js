require("dotenv").config();

const express = require("express");
const twilio = require("twilio");
const agent = require("./agent");
const scheduler = require("./scheduler");
const store = require("./store");
const telegram = require("./telegram");

const { MessagingResponse } = twilio.twiml;
const PORT = Number(process.env.PORT || 3000);

const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

const twilioClient = createTwilioClient();

app.get("/", (_req, res) => {
  res.json({
    ok: true,
    service: "Liquid co-invest SMS AI agent",
    endpoints: {
      smsWebhook: "POST /sms",
      telegramWebhook: "POST /telegram",
      health: "GET /health",
      demoSend: "POST /demo/send"
    }
  });
});

app.get("/health", (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

app.post("/sms", async (req, res) => {
  const from = req.body.From || req.body.from || "";
  const body = req.body.Body || req.body.body || "";
  const twiml = new MessagingResponse();

  try {
    const reply = await agent.handleIncomingMessage({ from, body });
    splitSms(reply).forEach((part) => twiml.message(part));
  } catch (error) {
    console.error("SMS webhook error:", error);
    twiml.message("Having trouble connecting - try again in a sec.");
  }

  res.type("text/xml").send(twiml.toString());
});

app.post("/telegram", async (req, res) => {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const actualSecret = req.get("x-telegram-bot-api-secret-token");
  if (expectedSecret && actualSecret !== expectedSecret) {
    return res.status(401).json({ ok: false, error: "Invalid Telegram webhook secret." });
  }

  try {
    await telegram.handleTelegramUpdate(req.body);
    return res.json({ ok: true });
  } catch (error) {
    console.error("Telegram webhook error:", error);
    return res.status(500).json({ ok: false, error: error.message });
  }
});

app.post("/demo/send", async (req, res) => {
  const to = req.body.to || process.env.MY_PHONE_NUMBER;
  const message = req.body.message || (await agent.generatePortfolioBrief(store.DEFAULT_USER_ID));

  if (!to) {
    return res.status(400).json({ ok: false, error: "Missing to phone number or MY_PHONE_NUMBER." });
  }

  try {
    const result = await sendSms(to, message);
    return res.json({ ok: true, result });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error.message });
  }
});

app.post("/demo/reset-phone", (req, res) => {
  const phone = req.body.phone || process.env.MY_PHONE_NUMBER || "";
  const data = store.readData();
  data.users[store.DEFAULT_USER_ID].phone = phone;
  store.writeData(data);
  res.json({ ok: true, user: data.users[store.DEFAULT_USER_ID] });
});

async function sendSms(to, body) {
  if (!twilioClient) {
    console.warn(`SMS not sent; Twilio credentials missing. To=${to} Body=${body}`);
    return { skipped: true, reason: "Twilio credentials missing", to, body };
  }

  if (!process.env.TWILIO_PHONE_NUMBER) {
    throw new Error("TWILIO_PHONE_NUMBER is required to send outbound SMS.");
  }

  const messages = [];
  for (const part of splitSms(body)) {
    const sent = await twilioClient.messages.create({
      from: process.env.TWILIO_PHONE_NUMBER,
      to,
      body: part
    });
    messages.push({ sid: sent.sid, status: sent.status });
  }
  return { sent: messages.length, messages };
}

function createTwilioClient() {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const apiKeySid = process.env.TWILIO_API_KEY_SID;
  const apiKeySecret = process.env.TWILIO_API_KEY_SECRET;

  if (accountSid && authToken) return twilio(accountSid, authToken);
  if (accountSid && apiKeySid && apiKeySecret) return twilio(apiKeySid, apiKeySecret, { accountSid });
  return null;
}

function splitSms(text) {
  const clean = String(text || "")
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!clean) return ["OK."];
  if (clean.length <= 160) return [clean];

  const parts = [];
  let remaining = clean;
  while (remaining.length) {
    if (remaining.length <= 153) {
      parts.push(remaining);
      break;
    }

    let cut = Math.max(remaining.lastIndexOf("\n", 153), remaining.lastIndexOf(" ", 153));
    if (cut < 80) cut = 153;
    parts.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }

  return parts.map((part, index) => parts.length > 1 ? `${index + 1}/${parts.length} ${part}` : part);
}

if (require.main === module) {
  scheduler.startScheduler({ sendSms });
  app.listen(PORT, () => {
    console.log(`Liquid SMS agent listening on http://localhost:${PORT}`);
    console.log("Twilio webhook: POST /sms");
    console.log("Telegram webhook: POST /telegram");
  });
}

module.exports = {
  app,
  sendSms,
  splitSms,
  createTwilioClient
};

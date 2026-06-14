const cron = require("node-cron");
const agent = require("./agent");
const store = require("./store");

function startScheduler({ sendSms, sendTelegram } = {}) {
  cron.schedule("* * * * *", async () => {
    await runReminderTick(sendSms, new Date(), { sendTelegram });
  });

  cron.schedule("*/15 * * * *", async () => {
    await runPriceAlertTick(sendSms, { sendTelegram });
  });

  console.log("Scheduler active: reminders every minute, price alerts every 15 minutes.");
}

async function runReminderTick(sendSms, date = new Date(), { sendTelegram } = {}) {
  const data = store.readData();
  let changed = false;

  for (const reminder of data.reminders.filter((item) => item.active)) {
    if (reminder.type === "custom") {
      if (!reminder.dueAt || new Date(reminder.dueAt).getTime() > date.getTime()) continue;

      const user = data.users[reminder.userId];
      if (!canReachUser(user, { sendSms, sendTelegram })) continue;

      await sendUserMessage(user, `Reminder: ${reminder.text}`, { sendSms, sendTelegram });
      reminder.active = false;
      reminder.sentAt = date.toISOString();
      changed = true;
      continue;
    }

    const local = localDateParts(date, reminder.timezone || "America/Toronto");
    if (!isReminderDue(reminder, local)) continue;

    const user = data.users[reminder.userId];
    if (!canReachUser(user, { sendSms, sendTelegram })) continue;

    const message = reminder.type === "weekly_pnl"
      ? weeklyMessage(data, reminder.userId)
      : await agent.generatePortfolioBrief(reminder.userId);

    await sendUserMessage(user, message, { sendSms, sendTelegram });
    reminder.lastSentDate = local.date;
    reminder.lastSentAt = date.toISOString();
    changed = true;
  }

  if (changed) store.writeData(data);
}

async function runPriceAlertTick(sendSms, { sendTelegram } = {}) {
  const data = store.readData();
  let changed = false;

  for (const alert of data.priceAlerts.filter((item) => item.active)) {
    const price = store.getCurrentPrice(data, alert.userId, alert.asset);
    if (!price) continue;

    const crossed = alert.operator === ">" ? price >= alert.targetPrice : price <= alert.targetPrice;
    if (!crossed) continue;

    const user = data.users[alert.userId];
    if (!canReachUser(user, { sendSms, sendTelegram })) continue;

    await sendUserMessage(user, `${alert.asset} alert: demo price is ${formatMoney(price)}, crossed ${alert.operator} ${formatMoney(alert.targetPrice)}.`, { sendSms, sendTelegram });
    alert.active = false;
    alert.lastTriggeredAt = new Date().toISOString();
    changed = true;
  }

  if (changed) store.writeData(data);
}

function canReachUser(user, transports) {
  return Boolean(resolveTelegramChatId(user, transports) || resolveSmsNumber(user, transports));
}

async function sendUserMessage(user, message, transports) {
  const telegramChatId = resolveTelegramChatId(user, transports);
  if (telegramChatId) return transports.sendTelegram(telegramChatId, message);

  const smsNumber = resolveSmsNumber(user, transports);
  if (smsNumber) return transports.sendSms(smsNumber, message);
  return null;
}

function resolveTelegramChatId(user, { sendTelegram } = {}) {
  if (!sendTelegram) return "";
  return user?.telegramChatId || process.env.TELEGRAM_CHAT_ID || "";
}

function resolveSmsNumber(user, { sendSms } = {}) {
  if (!sendSms) return "";
  return user?.phone || process.env.MY_PHONE_NUMBER || "";
}

function isReminderDue(reminder, local) {
  if (reminder.lastSentDate === local.date) return false;
  if (reminder.time !== local.time) return false;
  if (reminder.type === "weekly_pnl" && reminder.weekday && reminder.weekday !== local.weekday) return false;
  return true;
}

function localDateParts(date, timezone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    weekday: "long"
  }).formatToParts(date);

  const value = (type) => parts.find((part) => part.type === type)?.value;
  return {
    date: `${value("year")}-${value("month")}-${value("day")}`,
    time: `${value("hour")}:${value("minute")}`,
    weekday: value("weekday")
  };
}

function weeklyMessage(data, userId) {
  const stats = store.portfolioStats(data, userId);
  return `Weekly P&L: ${signedMoney(stats.pnl)} (${signedPct(stats.pnlPct)}). Value ${formatMoney(stats.value)} across ${stats.positions.length} positions.`;
}

function formatMoney(value) {
  return `$${Number(value).toLocaleString("en-US", { maximumFractionDigits: Number(value) < 10 ? 2 : 0 })}`;
}

function signedMoney(value) {
  return `${Number(value) >= 0 ? "+" : "-"}${formatMoney(Math.abs(value))}`;
}

function signedPct(value) {
  return `${Number(value) >= 0 ? "+" : ""}${Number(value).toFixed(1)}%`;
}

module.exports = {
  startScheduler,
  runReminderTick,
  runPriceAlertTick,
  localDateParts
};

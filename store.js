const fs = require("fs");
const path = require("path");

const DATA_PATH = process.env.LIQUID_DATA_PATH
  ? path.resolve(process.env.LIQUID_DATA_PATH)
  : path.join(__dirname, "data.json");
const BACKUP_PATH = DATA_PATH.replace(/\.json$/i, ".backup.json");
const DEFAULT_USER_ID = "subodh";
const DEFAULT_USER_NAME = "Subodh";

function nowIso() {
  return new Date().toISOString();
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function readData() {
  try {
    const raw = fs.readFileSync(DATA_PATH, "utf8");
    return migrate(JSON.parse(raw));
  } catch (error) {
    throw new Error(`Unable to read data.json: ${error.message}`);
  }
}

function writeData(data) {
  const next = migrate(data);
  const serialized = `${JSON.stringify(next, null, 2)}\n`;
  const tmpPath = `${DATA_PATH}.tmp`;

  try {
    if (fs.existsSync(DATA_PATH)) {
      fs.copyFileSync(DATA_PATH, BACKUP_PATH);
    }
    fs.writeFileSync(tmpPath, serialized, "utf8");
    try {
      fs.renameSync(tmpPath, DATA_PATH);
    } catch (renameError) {
      if (renameError.code !== "EPERM" && renameError.code !== "EACCES") throw renameError;
      fs.writeFileSync(DATA_PATH, serialized, "utf8");
      try {
        fs.unlinkSync(tmpPath);
      } catch (_) {
        // Best effort cleanup only.
      }
    }
    return next;
  } catch (error) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (_) {
      // Best effort cleanup only.
    }
    throw new Error(`Unable to write data.json: ${error.message}`);
  }
}

function migrate(data) {
  const next = data && typeof data === "object" ? data : {};
  next.users ||= {};
  next.positions ||= [];
  next.pendingTrades ||= [];
  next.trades ||= [];
  next.reminders ||= [];
  next.priceAlerts ||= [];
  next.memory ||= {};
  next.conversationHistory ||= {};
  next.customCommands ||= [];

  migrateUserId(next, "alex", DEFAULT_USER_ID);

  if (!next.users[DEFAULT_USER_ID]) {
    next.users[DEFAULT_USER_ID] = { name: DEFAULT_USER_NAME, phone: "", createdAt: nowIso() };
  }
  next.users[DEFAULT_USER_ID].name = DEFAULT_USER_NAME;

  if (!next.memory[DEFAULT_USER_ID]) {
    next.memory[DEFAULT_USER_ID] = {
      name: DEFAULT_USER_NAME,
      riskTolerance: "medium-high",
      preferredAssets: ["ETH", "SOL"],
      timezone: "America/Toronto"
    };
  }
  next.memory[DEFAULT_USER_ID].name = DEFAULT_USER_NAME;

  if (!next.conversationHistory[DEFAULT_USER_ID]) {
    next.conversationHistory[DEFAULT_USER_ID] = [];
  }
  next.conversationHistory[DEFAULT_USER_ID] = next.conversationHistory[DEFAULT_USER_ID].map((message) => ({
    ...message,
    content: String(message.content || "").replace(/\bAlex\b/g, DEFAULT_USER_NAME)
  }));

  return next;
}

function migrateUserId(data, fromUserId, toUserId) {
  if (fromUserId === toUserId || !data.users?.[fromUserId]) return;

  data.users[toUserId] ||= { ...data.users[fromUserId], name: DEFAULT_USER_NAME };
  delete data.users[fromUserId];

  if (data.memory?.[fromUserId]) {
    data.memory[toUserId] ||= data.memory[fromUserId];
    delete data.memory[fromUserId];
  }

  if (data.conversationHistory?.[fromUserId]) {
    data.conversationHistory[toUserId] ||= data.conversationHistory[fromUserId];
    delete data.conversationHistory[fromUserId];
  }

  for (const collection of ["positions", "pendingTrades", "trades", "reminders", "priceAlerts", "customCommands"]) {
    for (const item of data[collection] || []) {
      if (item.userId === fromUserId) item.userId = toUserId;
    }
  }
}

function getUserIdForPhone(data, phone) {
  const normalized = normalizePhone(phone);
  const match = Object.entries(data.users).find(([, user]) => normalizePhone(user.phone) === normalized);
  if (match) return match[0];

  const configuredPhone = normalizePhone(process.env.MY_PHONE_NUMBER || "");
  if (!configuredPhone || configuredPhone === normalized) return DEFAULT_USER_ID;
  return null;
}

function getUserIdForTelegram(data, chatId) {
  const normalized = normalizeTelegramChatId(chatId);
  if (!normalized) return null;

  const match = Object.entries(data.users).find(([, user]) => normalizeTelegramChatId(user.telegramChatId) === normalized);
  if (match) return match[0];

  const defaultChatId = normalizeTelegramChatId(data.users[DEFAULT_USER_ID]?.telegramChatId);
  if (defaultChatId) return defaultChatId === normalized ? DEFAULT_USER_ID : null;

  const configuredChatId = normalizeTelegramChatId(process.env.TELEGRAM_CHAT_ID || "");
  if (!configuredChatId || configuredChatId === normalized) return DEFAULT_USER_ID;
  return null;
}

function assignTelegramChatId(data, userId, chatId) {
  const normalized = normalizeTelegramChatId(chatId);
  if (!normalized || !data.users[userId]) return data.users[userId] || null;
  data.users[userId].telegramChatId = normalized;
  data.users[userId].updatedAt = nowIso();
  return data.users[userId];
}

function normalizePhone(phone) {
  return String(phone || "").replace(/[^\d+]/g, "");
}

function normalizeTelegramChatId(chatId) {
  return String(chatId || "").trim();
}

function getMemory(data, userId) {
  return data.memory[userId] || {};
}

function getPositions(data, userId) {
  return data.positions.filter((position) => position.userId === userId).map(withPnl);
}

function getTrades(data, userId) {
  return data.trades.filter((trade) => trade.userId === userId);
}

function getPendingTrades(data, userId) {
  return data.pendingTrades.filter((trade) => trade.userId === userId);
}

function getHistory(data, userId, limit = 20) {
  return (data.conversationHistory[userId] || []).slice(-limit);
}

function appendHistory(data, userId, role, content) {
  data.conversationHistory[userId] ||= [];
  data.conversationHistory[userId].push({
    role,
    content: String(content || "").trim(),
    at: nowIso()
  });
  data.conversationHistory[userId] = data.conversationHistory[userId].slice(-60);
}

function withPnl(position) {
  const invested = position.amount * position.entryPrice;
  const value = position.amount * position.currentPrice;
  const pnl = value - invested;
  const pnlPct = invested === 0 ? 0 : (pnl / invested) * 100;
  return { ...position, value, invested, pnl, pnlPct };
}

function portfolioStats(data, userId) {
  const positions = getPositions(data, userId);
  const invested = positions.reduce((sum, position) => sum + position.invested, 0);
  const value = positions.reduce((sum, position) => sum + position.value, 0);
  const pnl = value - invested;
  const pnlPct = invested === 0 ? 0 : (pnl / invested) * 100;
  return { positions, invested, value, pnl, pnlPct };
}

function queueTrade(data, userId, trade) {
  const pendingTrade = {
    id: `pending_${Date.now()}`,
    userId,
    side: trade.side,
    asset: trade.asset.toUpperCase(),
    amount: trade.amount || null,
    notionalUsd: trade.notionalUsd || null,
    estimatedPrice: trade.estimatedPrice || getCurrentPrice(data, userId, trade.asset),
    status: "pending",
    createdAt: nowIso(),
    source: "sms"
  };
  data.pendingTrades.push(pendingTrade);
  data.trades.push({ ...clone(pendingTrade), id: `trade_${Date.now()}`, status: "queued" });
  return pendingTrade;
}

function cancelLatestPendingTrade(data, userId) {
  const index = data.pendingTrades.map((trade, i) => ({ trade, i })).reverse().find(({ trade }) => trade.userId === userId)?.i;
  if (index === undefined) return null;
  const [trade] = data.pendingTrades.splice(index, 1);
  data.trades.push({
    ...trade,
    id: `trade_cancel_${Date.now()}`,
    status: "cancelled",
    cancelledAt: nowIso()
  });
  return trade;
}

function upsertDailyReminder(data, userId, time, timezone) {
  const existing = data.reminders.find((reminder) => reminder.userId === userId && reminder.type === "daily_brief");
  if (existing) {
    existing.time = time;
    existing.timezone = timezone;
    existing.active = true;
    existing.updatedAt = nowIso();
    return existing;
  }

  const reminder = {
    id: `rem_${Date.now()}`,
    userId,
    type: "daily_brief",
    time,
    timezone,
    active: true,
    lastSentDate: null,
    createdAt: nowIso()
  };
  data.reminders.push(reminder);
  return reminder;
}

function upsertWeeklyReminder(data, userId, weekday, time, timezone) {
  const existing = data.reminders.find((reminder) => reminder.userId === userId && reminder.type === "weekly_pnl");
  if (existing) {
    existing.weekday = weekday;
    existing.time = time;
    existing.timezone = timezone;
    existing.active = true;
    existing.updatedAt = nowIso();
    return existing;
  }

  const reminder = {
    id: `weekly_${Date.now()}`,
    userId,
    type: "weekly_pnl",
    weekday,
    time,
    timezone,
    active: true,
    lastSentDate: null,
    createdAt: nowIso()
  };
  data.reminders.push(reminder);
  return reminder;
}

function deactivateReminders(data, userId) {
  let count = 0;
  for (const reminder of data.reminders) {
    if (reminder.userId === userId && reminder.active) {
      reminder.active = false;
      reminder.updatedAt = nowIso();
      count += 1;
    }
  }
  return count;
}

function addPriceAlert(data, userId, alert) {
  const priceAlert = {
    id: `alert_${Date.now()}`,
    userId,
    asset: alert.asset.toUpperCase(),
    operator: alert.operator,
    targetPrice: alert.targetPrice,
    active: true,
    lastTriggeredAt: null,
    createdAt: nowIso()
  };
  data.priceAlerts.push(priceAlert);
  return priceAlert;
}

function updateMemory(data, userId, patch) {
  data.memory[userId] ||= {};
  data.memory[userId] = { ...data.memory[userId], ...patch, updatedAt: nowIso() };
  return data.memory[userId];
}

function addCustomReminder(data, userId, reminder) {
  const item = {
    id: `custom_rem_${Date.now()}`,
    userId,
    type: "custom",
    dueAt: reminder.dueAt,
    text: reminder.text,
    timezone: reminder.timezone || null,
    active: true,
    createdAt: nowIso()
  };
  data.reminders.push(item);
  return item;
}

function addCustomCommand(data, userId, command) {
  data.customCommands ||= [];
  const item = {
    id: `cmd_${Date.now()}`,
    userId,
    trigger: command.trigger.toLowerCase(),
    response: command.response,
    active: true,
    createdAt: nowIso()
  };
  data.customCommands.push(item);
  return item;
}

function findCustomCommand(data, userId, body) {
  const text = String(body || "").trim().toLowerCase();
  return (data.customCommands || []).find((command) => {
    if (!command.active || command.userId !== userId) return false;
    return text === command.trigger || text.includes(command.trigger);
  });
}

function getCurrentPrice(data, userId, asset) {
  const position = data.positions.find(
    (item) => item.userId === userId && item.asset.toUpperCase() === String(asset).toUpperCase()
  );
  return position?.currentPrice || null;
}

module.exports = {
  readData,
  writeData,
  getUserIdForPhone,
  getUserIdForTelegram,
  assignTelegramChatId,
  getMemory,
  getPositions,
  getTrades,
  getPendingTrades,
  getHistory,
  appendHistory,
  portfolioStats,
  queueTrade,
  cancelLatestPendingTrade,
  upsertDailyReminder,
  upsertWeeklyReminder,
  deactivateReminders,
  addPriceAlert,
  updateMemory,
  addCustomReminder,
  addCustomCommand,
  findCustomCommand,
  getCurrentPrice,
  nowIso,
  DEFAULT_USER_ID,
  DEFAULT_USER_NAME
};

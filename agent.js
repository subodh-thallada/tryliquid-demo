const OpenAI = require("openai");
const store = require("./store");

const MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;

const SYSTEM_PROMPT = `You are Liquid's co-invest AI assistant - a smart, direct crypto advisor delivered via SMS. You help users manage their Liquid co-invest portfolio. You know the user's positions, trade history, and preferences (provided in context). You're concise (SMS-friendly), never preachy, always useful. When asked about trades, confirm details before logging. When giving portfolio updates, lead with the most important number. You are NOT a financial advisor - always note this briefly if giving specific advice. Liquid's co-invest feature lets users mirror trades from top crypto traders on the platform.`;

async function handleIncomingMessage({ from, body }) {
  const data = store.readData();
  const userId = store.getUserIdForPhone(data, from);
  const allowUnknown = String(process.env.ALLOW_UNKNOWN_NUMBERS || "false").toLowerCase() === "true";

  if (!userId && !allowUnknown) {
    return "Hey! I'm Liquid's co-invest assistant. Text 'help' to get started.";
  }

  const activeUserId = userId || ensureDemoUser(data, from);
  store.appendHistory(data, activeUserId, "user", body);

  let reply;
  try {
    reply = await routeMessage(data, activeUserId, body);
  } catch (error) {
    console.error("Agent error:", error);
    reply = "Having trouble connecting - try again in a sec.";
  }

  store.appendHistory(data, activeUserId, "assistant", reply);
  store.writeData(data);
  return reply;
}

async function routeMessage(data, userId, rawBody) {
  const body = String(rawBody || "").trim();
  const lower = body.toLowerCase();

  if (!body) return "Send me 'positions', 'buy 0.5 ETH', or 'remind me daily at 9am'.";
  if (/^(help|\?)$/i.test(body)) return helpText();
  if (/^cancel$/i.test(body) || /cancel (trade|order|buy|sell)/i.test(lower)) return cancelTrade(data, userId);
  if (/cancel (reminder|brief|alerts?)/i.test(lower)) return cancelReminders(data, userId);
  if (/^(positions?|portfolio|holdings)$/i.test(body) || /what.*positions/i.test(lower)) return formatPortfolio(data, userId);
  if (/total.*pnl|p&l|profit|loss/i.test(lower)) return formatPnl(data, userId);
  if (/trade history|recent trades|last trades/i.test(lower)) return formatTradeHistory(data, userId);

  const tradeIntent = parseTrade(body);
  if (tradeIntent) return queueTrade(data, userId, tradeIntent);

  const dailyReminder = parseDailyReminder(body, data, userId);
  if (dailyReminder) return setDailyReminder(data, userId, dailyReminder);

  const weeklyReminder = parseWeeklyReminder(body, data, userId);
  if (weeklyReminder) return setWeeklyReminder(data, userId, weeklyReminder);

  const priceAlert = parsePriceAlert(body);
  if (priceAlert) return setPriceAlert(data, userId, priceAlert);

  const memoryReply = maybeUpdateMemory(data, userId, body);
  if (memoryReply) return memoryReply;

  const singleAsset = parseAssetQuestion(body);
  if (singleAsset) return formatAsset(data, userId, singleAsset);

  if (/top co-?investors|liquid.*model|how.*co-?invest/i.test(lower)) {
    return "Liquid lets you mirror top crypto traders. In this demo, I track the baskets they move into and queue simulated co-invests.";
  }

  return generateConversationalReply(data, userId, body);
}

function ensureDemoUser(data, phone) {
  const userId = `user_${String(phone || "unknown").replace(/\D/g, "").slice(-8) || Date.now()}`;
  data.users[userId] ||= { name: "Guest", phone, createdAt: store.nowIso() };
  data.memory[userId] ||= { name: "Guest", riskTolerance: "unknown", preferredAssets: [], timezone: "America/Toronto" };
  data.conversationHistory[userId] ||= [];
  return userId;
}

function helpText() {
  return "Try: positions, buy 0.5 ETH, co-invest $500 into SOL, alert me if BTC < 60000, remind me daily at 9am.";
}

function formatPortfolio(data, userId) {
  const stats = store.portfolioStats(data, userId);
  if (!stats.positions.length) return "No positions yet. Try 'co-invest $500 into ETH' to queue a simulated trade.";

  const summary = `${money(stats.value)} total, ${signedMoney(stats.pnl)} (${signedPct(stats.pnlPct)}) PnL.`;
  const lines = stats.positions.map(
    (position) => `${position.asset}: ${formatAmount(position.amount)} @ ${money(position.currentPrice)} (${signedMoney(position.pnl)})`
  );
  return `${summary} ${lines.join(" | ")}`;
}

function formatPnl(data, userId) {
  const stats = store.portfolioStats(data, userId);
  return `PnL: ${signedMoney(stats.pnl)} (${signedPct(stats.pnlPct)}). Value ${money(stats.value)} on ${money(stats.invested)} invested.`;
}

function formatAsset(data, userId, asset) {
  const position = store.getPositions(data, userId).find((item) => item.asset === asset.toUpperCase());
  if (!position) return `I don't see ${asset.toUpperCase()} in your Liquid demo portfolio.`;
  return `${position.asset}: ${formatAmount(position.amount)} worth ${money(position.value)}. Entry ${money(position.entryPrice)}, now ${money(position.currentPrice)}. PnL ${signedMoney(position.pnl)} (${signedPct(position.pnlPct)}).`;
}

function formatTradeHistory(data, userId) {
  const trades = store.getTrades(data, userId).slice(-5).reverse();
  if (!trades.length) return "No trades yet. Try 'buy 0.5 ETH' to queue a simulated co-invest.";
  return trades
    .map((trade) => `${trade.status || "queued"}: ${trade.side.toUpperCase()} ${trade.amount || `$${trade.notionalUsd}`} ${trade.asset}`)
    .join(" | ");
}

function queueTrade(data, userId, intent) {
  const trade = store.queueTrade(data, userId, intent);
  const amount = trade.notionalUsd ? money(trade.notionalUsd) : formatAmount(trade.amount);
  const unit = trade.notionalUsd ? "into" : trade.asset;
  const price = trade.estimatedPrice ? ` @ ~${money(trade.estimatedPrice)}` : "";
  return `Trade queued: ${capitalize(trade.side)} ${amount} ${unit}${trade.notionalUsd ? ` ${trade.asset}` : ""}${price}. Reply CANCEL to undo.`;
}

function cancelTrade(data, userId) {
  const trade = store.cancelLatestPendingTrade(data, userId);
  if (!trade) return "No pending trade to cancel.";
  return `Cancelled pending ${trade.side} ${trade.amount || money(trade.notionalUsd)} ${trade.asset}.`;
}

function setDailyReminder(data, userId, reminder) {
  const saved = store.upsertDailyReminder(data, userId, reminder.time, reminder.timezone);
  return `Daily brief set for ${saved.time} ${saved.timezone}. I'll text your positions then.`;
}

function setWeeklyReminder(data, userId, reminder) {
  const saved = store.upsertWeeklyReminder(data, userId, reminder.weekday, reminder.time, reminder.timezone);
  return `Weekly P&L report set for ${saved.weekday}s at ${saved.time} ${saved.timezone}.`;
}

function cancelReminders(data, userId) {
  const count = store.deactivateReminders(data, userId);
  return count ? `Turned off ${count} reminder${count === 1 ? "" : "s"}.` : "No active reminders to cancel.";
}

function setPriceAlert(data, userId, alert) {
  const saved = store.addPriceAlert(data, userId, alert);
  return `Alert set: ${saved.asset} ${saved.operator} ${money(saved.targetPrice)}. I'll ping you if the demo price crosses it.`;
}

function maybeUpdateMemory(data, userId, body) {
  const lower = body.toLowerCase();
  const patch = {};

  if (/conservative investor|risk.*low|low risk/i.test(lower)) patch.riskTolerance = "conservative";
  if (/aggressive investor|risk.*high|high risk/i.test(lower)) patch.riskTolerance = "high";
  if (/medium risk|moderate risk/i.test(lower)) patch.riskTolerance = "medium";

  const focusMatch = lower.match(/(?:focus on|i like|i prefer|preferred assets are)\s+([a-z0-9,\s]+)/i);
  if (focusMatch) {
    const assets = focusMatch[1]
      .split(/,|and|\s/)
      .map((asset) => asset.trim().toUpperCase())
      .filter((asset) => /^[A-Z]{2,8}$/.test(asset) && !["ON", "LIKE", "PREFER"].includes(asset));
    if (assets.length) patch.preferredAssets = [...new Set(assets)];
  }

  if (!Object.keys(patch).length) return null;
  const memory = store.updateMemory(data, userId, patch);
  const assets = memory.preferredAssets?.length ? ` Focus: ${memory.preferredAssets.join(", ")}.` : "";
  return `Got it. I'll remember your risk style as ${memory.riskTolerance || "set"}.${assets}`;
}

function parseTrade(body) {
  const direct = body.match(/\b(buy|sell)\s+(\d+(?:\.\d+)?)\s+([a-z]{2,8})\b/i);
  if (direct) {
    return {
      side: direct[1].toLowerCase(),
      amount: Number(direct[2]),
      asset: direct[3].toUpperCase()
    };
  }

  const notional = body.match(/\b(?:co-?invest|invest|put)\s+\$?(\d+(?:,\d{3})*(?:\.\d+)?)\s+(?:into|in)\s+([a-z]{2,8})\b/i);
  if (notional) {
    return {
      side: "buy",
      notionalUsd: Number(notional[1].replace(/,/g, "")),
      asset: notional[2].toUpperCase()
    };
  }

  return null;
}

function parseDailyReminder(body, data, userId) {
  if (!/remind|brief|daily|every day/i.test(body)) return null;
  const time = parseTime(body) || "09:00";
  const timezone = store.getMemory(data, userId).timezone || "America/Toronto";
  return { time, timezone };
}

function parseWeeklyReminder(body, data, userId) {
  if (!/weekly|week|p&l report|pnl report/i.test(body)) return null;
  const time = parseTime(body) || "09:00";
  const weekday = parseWeekday(body) || "Monday";
  const timezone = store.getMemory(data, userId).timezone || "America/Toronto";
  return { weekday, time, timezone };
}

function parsePriceAlert(body) {
  const match = body.match(/\b(?:alert|ping|tell|notify).*?\b([a-z]{2,8})\b\s*(?:is|goes|drops|falls|rises|above|below|[<>]=?)?\s*(<=|>=|<|>|below|under|drops below|above|over|rises above)?\s*\$?(\d+(?:,\d{3})*(?:\.\d+)?)/i);
  if (!match) return null;

  const phrase = String(match[2] || "").toLowerCase();
  const operator = phrase.includes(">") || phrase.includes("above") || phrase.includes("over") || phrase.includes("rises") ? ">" : "<";
  return {
    asset: match[1].toUpperCase(),
    operator,
    targetPrice: Number(match[3].replace(/,/g, ""))
  };
}

function parseAssetQuestion(body) {
  const match = body.match(/\b(ETH|BTC|SOL|ARB|OP|LINK|AVAX|MATIC|DOGE)\b/i);
  return match ? match[1].toUpperCase() : null;
}

function parseTime(body) {
  const match = body.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  const meridian = match[3]?.toLowerCase();

  if (meridian === "pm" && hour < 12) hour += 12;
  if (meridian === "am" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function parseWeekday(body) {
  const match = body.match(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i);
  return match ? capitalize(match[1].toLowerCase()) : null;
}

async function generateConversationalReply(data, userId, body) {
  if (!openai) return offlineFallback(data, userId, body);

  const context = buildContext(data, userId);
  const history = store.getHistory(data, userId, 20).map((message) => ({
    role: message.role,
    content: message.content
  }));

  const response = await openai.responses.create({
    model: MODEL,
    temperature: 0.4,
    max_output_tokens: 120,
    input: [
      { role: "system", content: `${SYSTEM_PROMPT}\n\nContext JSON:\n${JSON.stringify(context)}` },
      ...history,
      { role: "user", content: body }
    ]
  });

  return trimSms(response.output_text || "I can help with positions, trades, reminders, and Liquid co-invest context.");
}

async function generatePortfolioBrief(userId) {
  const data = store.readData();
  const stats = store.portfolioStats(data, userId);
  const deterministic = `Morning brief: ${money(stats.value)} total, ${signedMoney(stats.pnl)} (${signedPct(stats.pnlPct)}). Top move: ${topMover(stats.positions)}.`;

  if (!openai) return deterministic;

  try {
    const response = await openai.responses.create({
      model: MODEL,
      temperature: 0.4,
      max_output_tokens: 90,
      input: [
        { role: "system", content: `${SYSTEM_PROMPT}\nWrite one proactive SMS morning portfolio brief under 160 chars.` },
        { role: "user", content: JSON.stringify(buildContext(data, userId)) }
      ]
    });
    return trimSms(response.output_text || deterministic);
  } catch (error) {
    console.error("Brief generation failed:", error);
    return deterministic;
  }
}

function buildContext(data, userId) {
  const stats = store.portfolioStats(data, userId);
  return {
    user: data.users[userId],
    memory: store.getMemory(data, userId),
    portfolio: {
      totalValue: round(stats.value),
      totalInvested: round(stats.invested),
      pnl: round(stats.pnl),
      pnlPct: round(stats.pnlPct),
      positions: stats.positions.map((position) => ({
        asset: position.asset,
        amount: position.amount,
        entryPrice: position.entryPrice,
        currentPrice: position.currentPrice,
        value: round(position.value),
        pnl: round(position.pnl),
        pnlPct: round(position.pnlPct)
      }))
    },
    pendingTrades: store.getPendingTrades(data, userId).slice(-5),
    trades: store.getTrades(data, userId).slice(-5),
    reminders: data.reminders.filter((reminder) => reminder.userId === userId && reminder.active),
    priceAlerts: data.priceAlerts.filter((alert) => alert.userId === userId && alert.active)
  };
}

function offlineFallback(data, userId, body) {
  if (/should|advice|do with/i.test(body)) {
    const stats = store.portfolioStats(data, userId);
    return `You're up ${signedPct(stats.pnlPct)} overall. I'd avoid rushing; rebalance by risk, not vibes. Not financial advice.`;
  }
  return "I can help with positions, trade queueing, reminders, price alerts, and Liquid co-invest context.";
}

function topMover(positions) {
  if (!positions.length) return "no positions yet";
  const best = [...positions].sort((a, b) => Math.abs(b.pnl) - Math.abs(a.pnl))[0];
  return `${best.asset} ${signedMoney(best.pnl)}`;
}

function trimSms(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 480);
}

function money(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "market";
  return `$${Number(value).toLocaleString("en-US", { maximumFractionDigits: Number(value) < 10 ? 2 : 0 })}`;
}

function signedMoney(value) {
  const prefix = Number(value) >= 0 ? "+" : "-";
  return `${prefix}${money(Math.abs(Number(value)))}`;
}

function signedPct(value) {
  const prefix = Number(value) >= 0 ? "+" : "";
  return `${prefix}${Number(value).toFixed(1)}%`;
}

function formatAmount(value) {
  return Number(value).toLocaleString("en-US", { maximumFractionDigits: 6 });
}

function round(value) {
  return Math.round(Number(value) * 100) / 100;
}

function capitalize(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

module.exports = {
  handleIncomingMessage,
  generatePortfolioBrief,
  formatPortfolio,
  buildContext,
  SYSTEM_PROMPT
};

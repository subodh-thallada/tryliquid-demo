const OpenAI = require("openai");
const store = require("./store");

const MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;

const SYSTEM_PROMPT = `You are Liquid's co-invest AI assistant - a smart, direct crypto advisor delivered through chat. You help users manage their Liquid co-invest portfolio. You know the user's positions, trade history, and preferences (provided in context). You're concise, never preachy, always useful. When asked about trades, confirm details before logging. When giving portfolio updates, lead with the most important number. You are NOT a financial advisor - always note this briefly if giving specific advice. Liquid's co-invest feature lets users mirror trades from top crypto traders on the platform.`;

async function handleIncomingMessage({ from, body, channel = "sms" }) {
  const data = store.readData();
  const userId = channel === "telegram"
    ? store.getUserIdForTelegram(data, from)
    : store.getUserIdForPhone(data, from);
  const allowUnknown = String(process.env.ALLOW_UNKNOWN_NUMBERS || "false").toLowerCase() === "true";

  if (!userId && !allowUnknown) {
    return "Hey! I'm Liquid's co-invest assistant. Send 'help' to get started.";
  }

  const activeUserId = userId || ensureDemoUser(data, from, channel);
  if (channel === "telegram") store.assignTelegramChatId(data, activeUserId, from);
  store.appendHistory(data, activeUserId, "user", body);

  let reply;
  try {
    reply = await routeMessage(data, activeUserId, body, { channel });
  } catch (error) {
    console.error("Agent error:", error);
    reply = "Having trouble connecting - try again in a sec.";
  }

  store.appendHistory(data, activeUserId, "assistant", reply);
  store.writeData(data);
  return reply;
}

async function routeMessage(data, userId, rawBody, { channel = "sms" } = {}) {
  const body = String(rawBody || "").trim();
  const lower = body.toLowerCase();

  if (!body) return "Send me 'positions', 'buy 0.5 ETH', 'odds Knicks vs Spurs', or 'remind me in 2 minutes to trade NBA'.";
  if (/^(help|\?)$/i.test(body)) return helpText();
  if (/^(hi|hey|hello|yo|gm)$/i.test(body)) return `Hi ${store.DEFAULT_USER_NAME} - I can track positions, make fake Liquid trade setups, odds, and reminders.`;
  const customCommand = store.findCustomCommand(data, userId, body);
  if (customCommand) return customCommand.response;
  if (/^cancel$/i.test(body) || /cancel (trade|order|buy|sell)/i.test(lower)) return cancelTrade(data, userId);
  if (/cancel (reminder|brief|alerts?)/i.test(lower)) return cancelReminders(data, userId);
  if (isPortfolioQuestion(body, lower)) {
    return channel === "telegram" ? formatPortfolioOverview(data, userId) : formatPortfolio(data, userId);
  }
  if (/total.*pnl|p&l|profit|loss/i.test(lower)) return formatPnl(data, userId);
  if (/trade history|recent trades|last trades/i.test(lower)) return formatTradeHistory(data, userId);

  const customCommandIntent = parseCustomCommand(body);
  if (customCommandIntent) return saveCustomCommand(data, userId, customCommandIntent);

  const oneOffReminder = parseOneOffReminder(body, data, userId);
  if (oneOffReminder) return setCustomReminder(data, userId, oneOffReminder);

  const leverageFollowup = parseLeverageTradeFollowup(body);
  if (leverageFollowup) return leverageFollowup;

  const tradeIntent = parseTrade(body);
  if (tradeIntent) return queueTrade(data, userId, tradeIntent);

  const weeklyReminder = parseWeeklyReminder(body, data, userId);
  if (weeklyReminder) return setWeeklyReminder(data, userId, weeklyReminder);

  const dailyReminder = parseDailyReminder(body, data, userId);
  if (dailyReminder) return setDailyReminder(data, userId, dailyReminder);

  const priceAlert = parsePriceAlert(body);
  if (priceAlert) return setPriceAlert(data, userId, priceAlert);

  const memoryReply = maybeUpdateMemory(data, userId, body);
  if (memoryReply) return memoryReply;

  const singleAsset = parseAssetQuestion(body);
  if (singleAsset) return formatAsset(data, userId, singleAsset);

  if (isOddsQuestion(lower)) return fakeOddsAnswer(body);
  if (isResearchTradeQuestion(lower)) return fakeResearchTradeSuggestion(body);
  if (isPredictionMarketQuestion(lower)) return fakePredictionMarketAnswer(body);

  if (/top co-?investors|liquid.*model|how.*co-?invest/i.test(lower)) {
    return "Liquid lets you mirror top crypto traders. In this demo, I track the baskets they move into and queue simulated co-invests.";
  }

  return generateConversationalReply(data, userId, body);
}

function ensureDemoUser(data, from, channel) {
  const normalized = channel === "telegram"
    ? String(from || "unknown").replace(/[^\w-]/g, "").slice(-16)
    : String(from || "unknown").replace(/\D/g, "").slice(-8);
  const userId = `user_${normalized || Date.now()}`;
  data.users[userId] ||= { name: "Guest", phone: channel === "sms" ? from : "", createdAt: store.nowIso() };
  if (channel === "telegram") data.users[userId].telegramChatId = String(from || "").trim();
  data.memory[userId] ||= { name: "Guest", riskTolerance: "unknown", preferredAssets: [], timezone: "America/Toronto" };
  data.conversationHistory[userId] ||= [];
  return userId;
}

function helpText() {
  return "Try: positions, buy 0.5 ETH, odds Knicks vs Spurs, research Anthropic trade, remind me in 2 minutes to trade NBA, or when I say gm reply GM Subodh.";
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

function formatPortfolioOverview(data, userId) {
  const stats = store.portfolioStats(data, userId);
  if (!stats.positions.length) return "No positions yet. Try 'co-invest $500 into ETH' to queue a simulated trade.";

  const sections = [
    "Portfolio Overview",
    "",
    `Total Value: ${money(stats.value)}`,
    `Total Invested: ${money(stats.invested)}`,
    `PnL: ${signedMoney(stats.pnl)} (${signedPct2(stats.pnlPct)})`,
    "",
    "Positions",
    ""
  ];

  stats.positions.forEach((position, index) => {
    sections.push(
      `${index + 1}. ${position.asset}`,
      `Amount: ${formatAmount(position.amount)}`,
      `Entry Price: ${money(position.entryPrice)}`,
      `Current Price: ${money(position.currentPrice)}`,
      `Value: ${money(position.value)}`,
      `PnL: ${signedMoney(position.pnl)} (${signedPct2(position.pnlPct)})`
    );
    if (index < stats.positions.length - 1) sections.push("");
  });

  return sections.join("\n");
}

function isPortfolioQuestion(body, lower) {
  return /^(positions?|portfolio|holdings)$/i.test(body)
    || /\b(positions?|portfolio|holdings)\b/i.test(lower)
    || /\b(show|send|give|list|what).*\b(whole|full|all|entire).*\bportfolio\b/i.test(lower);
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

function setCustomReminder(data, userId, reminder) {
  const saved = store.addCustomReminder(data, userId, reminder);
  const when = saved.timezone ? `at ${formatLocalDueAt(saved.dueAt, saved.timezone)} ${saved.timezone}` : relativeTime(saved.dueAt);
  return `Reminder set: ${when} - ${saved.text}`;
}

function saveCustomCommand(data, userId, command) {
  const saved = store.addCustomCommand(data, userId, command);
  return `Custom command saved. Say "${saved.trigger}" and I'll reply with: ${saved.response}`;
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

function parseCustomCommand(body) {
  const patterns = [
    /\bwhen i say\s+["']?(.+?)["']?\s+(?:reply|respond|say)\s+["']?(.+?)["']?$/i,
    /\b(?:create|make|add)\s+(?:a\s+)?(?:custom\s+)?command\s+["']?(.+?)["']?\s*(?:=>|->|=|to reply|reply)\s*["']?(.+?)["']?$/i
  ];

  for (const pattern of patterns) {
    const match = body.match(pattern);
    if (!match) continue;
    const trigger = cleanQuoted(match[1]);
    const response = cleanQuoted(match[2]);
    if (trigger && response) return { trigger, response };
  }

  return null;
}

function parseOneOffReminder(body, data, userId) {
  if (!/remind|text me|ping me|notify me/i.test(body)) return null;

  const relative = body.match(/\b(?:in|after)\s+(\d+)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?)\b/i);
  if (relative) {
    const amount = Number(relative[1]);
    const unit = relative[2].toLowerCase();
    const multiplier = unit.startsWith("sec") ? 1000 : unit.startsWith("hour") || unit.startsWith("hr") ? 3600000 : 60000;
    const dueAt = new Date(Date.now() + amount * multiplier).toISOString();

    let text = body
      .replace(/^(make\s+a\s+reminder|set\s+a\s+reminder)\s*/i, "")
      .replace(/^(remind|text|ping|notify)\s+me\s*/i, "")
      .replace(/\b(?:in|after)\s+\d+\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?)\b/i, "")
      .replace(/^\s*(to|about)\s+/i, "")
      .trim();

    if (!text) text = "check Liquid for a new trade setup";
    return { dueAt, text: formatReminderText(text) };
  }

  const absolute = parseAbsoluteReminder(body, store.getMemory(data, userId).timezone || "America/Toronto");
  if (absolute) return absolute;
  return null;
}

function parseAbsoluteReminder(body, timezone) {
  const match = body.match(/\b(?:for|at)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (!match) return null;

  const time = parseTime(match[0]);
  if (!time) return null;

  let text = body.slice(match.index + match[0].length)
    .replace(/^\s*(to|about|for)\s+/i, "")
    .trim();
  if (!text) text = "check Liquid for a new trade setup";

  return {
    dueAt: nextLocalTimeIso(time),
    text: formatReminderText(text),
    timezone
  };
}

function parseDailyReminder(body, data, userId) {
  if (/\b(?:in|after)\s+\d+\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?)\b/i.test(body)) return null;
  if (!/\b(daily|every day|each day|morning brief|daily brief|portfolio brief)\b/i.test(body)) return null;
  const time = parseTime(body) || "09:00";
  const timezone = store.getMemory(data, userId).timezone || "America/Toronto";
  return { time, timezone };
}

function parseLeverageTradeFollowup(body) {
  const lower = body.toLowerCase();
  if (!/\b(buy|long|sell|short)\b/.test(lower)) return null;
  if (!/\b(bitcoin|btc|ethereum|eth|solana|sol|anthropic|openai|spacex)\b/.test(lower)) return null;
  if (!/\b\d+(?:x|×)\s*(?:leverage)?\b|\bleverage\b/.test(lower)) return null;
  if (/(?:\$\s*\d|\b\d+(?:\.\d+)?\s*(?:usd|usdc|btc|eth|sol)\b)/i.test(body)) return null;

  const asset = extractResearchAsset(body) || "BTC";
  const leverage = body.match(/\b(\d+)(?:x|×)\b/i)?.[1] || "2";
  return `Got it: ${asset} ${leverage}x leverage. What size should I use? Example: "$50 BTC 2x" or "0.01 BTC 2x".`;
}

function isOddsQuestion(lower) {
  return /odds|line|spread|moneyline|knicks|spurs|lakers|celtics|nba|nfl|ufc|prediction market/.test(lower)
    && /\bvs\b|versus|game|match|looking like|market/.test(lower);
}

function isResearchTradeQuestion(lower) {
  return /research|what'?s happening|happening with|news|look into|analyze/.test(lower)
    && /trade|suggest|setup|long|short|buy|position/.test(lower);
}

function isPredictionMarketQuestion(lower) {
  return /prediction market|market odds|contract|probability|what are the odds/.test(lower);
}

function fakeOddsAnswer(body) {
  const matchup = extractMatchup(body) || "Knicks vs Spurs";
  return [
    `${matchup.toUpperCase()}`,
    "Prediction market",
    "Knicks 62% / Spurs 38%",
    "Market leans NYK -4.5. Liquid fake flow shows sharp buys on Knicks ML, but Spurs + points has better risk/reward.",
    "Suggested trade: Knicks win YES, $35, max loss $35."
  ].join("\n");
}

function fakeResearchTradeSuggestion(body) {
  const asset = extractResearchAsset(body) || "ANTHROPIC";
  const entry = asset === "ANTHROPIC" ? 1424.05 : seededPrice(asset);
  const tp = entry * 1.036;
  const sl = entry * 0.98;
  return [
    asset,
    "Long",
    "2X",
    "Trade suggestion",
    "",
    "Size: $50.00",
    "Type: Market",
    "Collateral: $25.00",
    `Est. Entry: ${money(entry)}`,
    `TP/SL: ${money(tp)} / ${money(sl)}`,
    tradeRationale(asset),
    "",
    "Confirm buy",
    "Dismiss"
  ].join("\n");
}

function fakePredictionMarketAnswer(body) {
  const topic = body.replace(/\?+$/, "").trim();
  return [
    "LIQUID MARKET SNAP",
    "Probability: 57% YES / 43% NO",
    "Fake flow: YES volume up 18%, whales still split.",
    `My demo read: ${topic || "this market"} is playable small, but don't chase after a 10% move.`
  ].join("\n");
}

function formatReminderText(text) {
  if (/nba|game|knicks|spurs/i.test(text)) {
    return "NBA trade window: check Liquid markets. Fake setup: Knicks YES if market stays under 64%, or Spurs + spread if it drifts past 40%.";
  }
  if (/anthropic/i.test(text)) {
    return "Anthropic watch: fake setup is 2x long, $50 size, TP/SL $1,475/$1,395 if funding stays flat.";
  }
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function extractMatchup(body) {
  const match = body.match(/([A-Za-z]+)\s+(?:vs|versus)\s+([A-Za-z]+)/i);
  if (!match) return null;
  return `${capitalize(match[1].toLowerCase())} vs ${capitalize(match[2].toLowerCase())}`;
}

function extractResearchAsset(body) {
  const known = body.match(/\b(anthropic|openai|stripe|spacex|bitcoin|btc|ethereum|eth|solana|sol|nvidia|nvda|tesla|tsla)\b/i);
  if (!known) return null;
  const value = known[1].toUpperCase();
  const aliases = { BITCOIN: "BTC", ETHEREUM: "ETH", SOLANA: "SOL", NVIDIA: "NVDA", TESLA: "TSLA" };
  return aliases[value] || value;
}

function seededPrice(asset) {
  const prices = {
    BTC: 66500,
    ETH: 3420,
    SOL: 168,
    OPENAI: 612.4,
    STRIPE: 84.25,
    SPACEX: 221.5,
    NVDA: 146.2,
    TSLA: 184.8
  };
  return prices[asset] || 100;
}

function assetTitle(asset) {
  const titles = {
    BTC: "Bitcoin",
    ETH: "Ethereum",
    SOL: "Solana",
    NVDA: "Nvidia",
    TSLA: "Tesla"
  };
  return titles[asset] || asset.charAt(0) + asset.slice(1).toLowerCase();
}

function tradeRationale(asset) {
  if (asset === "ANTHROPIC") {
    return "Anthropic just shipped Claude Opus 4.7 and the NPM mark cooled 1.9% on profit-taking, while secondary bids on Forge hold above the perp and funding is flat - defined-risk 2x long, tight stop.";
  }
  return `${assetTitle(asset)} just caught a fresh narrative bid while perp funding is flat and Liquid demo flow is net-long. Defined-risk 2x long with a tight stop.`;
}

function relativeTime(iso) {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "now";
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return "in under 1 minute";
  if (minutes < 60) return `in ${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.round(minutes / 60);
  return `in ${hours} hour${hours === 1 ? "" : "s"}`;
}

function nextLocalTimeIso(time) {
  const [hour, minute] = time.split(":").map(Number);
  const next = new Date();
  next.setHours(hour, minute, 0, 0);
  if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
  return next.toISOString();
}

function formatLocalDueAt(iso, timezone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(new Date(iso));
  const value = (type) => parts.find((part) => part.type === type)?.value;
  return `${value("hour")}:${value("minute")}`;
}

function cleanQuoted(value) {
  return String(value || "").trim().replace(/^["']|["']$/g, "").trim();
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

function signedPct2(value) {
  const prefix = Number(value) >= 0 ? "+" : "";
  return `${prefix}${Number(value).toFixed(2)}%`;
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
  formatPortfolioOverview,
  buildContext,
  SYSTEM_PROMPT
};

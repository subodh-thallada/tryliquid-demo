require("dotenv").config();

const agent = require("./agent");
const scheduler = require("./scheduler");

const TELEGRAM_API_BASE = process.env.TELEGRAM_API_BASE || "https://api.telegram.org";
const DEFAULT_ALLOWED_UPDATES = ["message"];

async function telegramRequest(method, payload = {}, token = process.env.TELEGRAM_BOT_TOKEN) {
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is required.");

  const response = await fetch(`${TELEGRAM_API_BASE}/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) {
    const description = data?.description || `${response.status} ${response.statusText}`;
    throw new Error(`Telegram ${method} failed: ${description}`);
  }

  return data.result;
}

async function sendTelegramMessage(chatId, body, options = {}) {
  if (!chatId) throw new Error("Telegram chat_id is required.");

  const chunks = splitTelegramMessage(formatTelegramReply(body));
  const results = [];

  for (const text of chunks) {
    results.push(await telegramRequest("sendMessage", {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...options
    }));
  }

  return { sent: results.length, messages: results };
}

async function handleTelegramUpdate(update, { sendMessage = sendTelegramMessage } = {}) {
  const message = update?.message;
  if (!message?.chat?.id) return null;

  const body = normalizeIncomingText(message.text || message.caption || "");
  if (!body) {
    return sendMessage(message.chat.id, "Send me text like positions, buy 0.5 ETH, or remind me in 2 minutes to trade NBA.");
  }

  const reply = await agent.handleIncomingMessage({
    from: String(message.chat.id),
    body,
    channel: "telegram"
  });

  return sendMessage(message.chat.id, reply);
}

async function startPolling() {
  const dropPendingUpdates = String(process.env.TELEGRAM_DROP_PENDING_UPDATES || "false").toLowerCase() === "true";
  await telegramRequest("deleteWebhook", { drop_pending_updates: dropPendingUpdates });

  const me = await telegramRequest("getMe");
  console.log(`Liquid Telegram agent polling as @${me.username || me.first_name}.`);
  console.log("Press Ctrl+C to stop.");

  scheduler.startScheduler({ sendTelegram: sendTelegramMessage });

  let offset = Number(process.env.TELEGRAM_UPDATE_OFFSET || 0) || undefined;
  let stopping = false;
  process.once("SIGINT", () => {
    stopping = true;
    console.log("Stopping Telegram polling...");
  });
  process.once("SIGTERM", () => {
    stopping = true;
    console.log("Stopping Telegram polling...");
  });

  while (!stopping) {
    try {
      const updates = await telegramRequest("getUpdates", {
        offset,
        timeout: 50,
        allowed_updates: DEFAULT_ALLOWED_UPDATES
      });

      for (const update of updates) {
        offset = update.update_id + 1;
        try {
          await handleTelegramUpdate(update);
        } catch (error) {
          console.error("Telegram update error:", error);
        }
      }
    } catch (error) {
      console.error("Telegram polling error:", error.message);
      await sleep(3000);
    }
  }
}

function normalizeIncomingText(text) {
  const clean = String(text || "").trim();
  const command = clean.match(/^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+(.+))?$/);
  if (!command) return clean;

  const name = command[1].toLowerCase();
  const rest = command[2]?.trim();
  if (name === "start" || name === "help") return "help";
  if (name === "positions" || name === "portfolio") return "positions";
  if (name === "pnl") return "pnl";
  if (name === "trades") return "trade history";
  return rest || "help";
}

function formatTelegramReply(body) {
  const text = cleanMessage(body);
  if (!text) return "OK.";

  if (/^Portfolio Overview\b/i.test(text)) return formatPortfolioOverviewHtml(text);

  const portfolio = text.match(/^(.+?PnL\.)\s+(.+)$/s);
  if (portfolio && portfolio[2].includes(" | ")) {
    const lines = portfolio[2].split(" | ").map(formatPortfolioLine).join("\n");
    return `<b>Liquid Portfolio</b>\n${escapeHtml(portfolio[1])}\n\n${lines}`;
  }

  if (/^Trade queued:/i.test(text)) return withBoldPrefix(text, "Trade queued:");
  if (/^Cancelled pending/i.test(text)) return `<b>Trade cancelled</b>\n${escapeHtml(text)}`;
  if (/^Reminder set:/i.test(text)) return withBoldPrefix(text, "Reminder set:");
  if (/^Alert set:/i.test(text)) return withBoldPrefix(text, "Alert set:");
  if (/^PnL:/i.test(text)) return withBoldPrefix(text, "PnL:");

  const lines = text.split("\n");
  if (lines.length > 1) {
    return [`<b>${escapeHtml(lines[0])}</b>`, ...lines.slice(1).map(escapeHtml)].join("\n");
  }

  return escapeHtml(text);
}

function formatPortfolioOverviewHtml(text) {
  const lines = text.split("\n");
  const summary = [];
  const positions = [];
  let currentPosition = null;
  let inPositions = false;

  for (const line of lines) {
    if (/^Positions$/i.test(line)) {
      inPositions = true;
      continue;
    }

    const summaryLine = line.match(/^(Total Value|Total Invested|PnL):\s*(.*)$/i);
    if (summaryLine && !inPositions) {
      summary.push(`<b>${escapeHtml(summaryLine[1])}:</b> ${escapeHtml(summaryLine[2])}`);
      continue;
    }

    const position = line.match(/^(\d+)\.\s+([A-Z0-9]+)$/);
    if (position) {
      currentPosition = { asset: position[2] };
      positions.push(currentPosition);
      continue;
    }

    const field = line.match(/^(Amount|Entry Price|Current Price|Value|PnL):\s*(.*)$/i);
    if (field && currentPosition) {
      currentPosition[normalizeTableKey(field[1])] = field[2];
    }
  }

  const output = ["<b>Portfolio Overview</b>", "", ...summary];
  if (positions.length) {
    output.push("", "<b>Positions</b>", `<pre>${escapeHtml(formatPositionsTable(positions))}</pre>`);
  }
  return output.join("\n");
}

function formatPortfolioLine(line) {
  const match = line.match(/^([A-Z0-9]+):\s+(.+)$/);
  if (!match) return `- ${escapeHtml(line)}`;
  return `- <b>${escapeHtml(match[1])}</b>: ${escapeHtml(match[2])}`;
}

function formatPositionsTable(positions) {
  const rows = positions.map((position) => ({
    Asset: position.asset || "",
    Amount: position.amount || "",
    Entry: position.entryPrice || "",
    Current: position.currentPrice || "",
    Value: position.value || "",
    PnL: position.pnl || ""
  }));
  return formatAsciiTable(rows, ["Asset", "Amount", "Entry", "Current", "Value", "PnL"]);
}

function formatAsciiTable(rows, columns) {
  const widths = columns.map((column) => Math.max(
    column.length,
    ...rows.map((row) => String(row[column] || "").length)
  ));
  const separator = widths.map((width) => "-".repeat(width)).join("-+-");
  const header = columns.map((column, index) => padCell(column, widths[index])).join(" | ");
  const body = rows.map((row) => columns
    .map((column, index) => padCell(row[column], widths[index]))
    .join(" | "));
  return [header, separator, ...body].join("\n");
}

function padCell(value, width) {
  return String(value || "").padEnd(width, " ");
}

function normalizeTableKey(label) {
  const keys = {
    Amount: "amount",
    "Entry Price": "entryPrice",
    "Current Price": "currentPrice",
    Value: "value",
    PnL: "pnl"
  };
  return keys[label] || String(label || "").toLowerCase();
}

function withBoldPrefix(text, prefix) {
  return `<b>${escapeHtml(prefix)}</b>${escapeHtml(text.slice(prefix.length))}`;
}

function cleanMessage(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function splitTelegramMessage(html) {
  if (html.length <= 3900) return [html];

  const chunks = [];
  let remaining = html;
  while (remaining.length) {
    if (remaining.length <= 3900) {
      chunks.push(remaining);
      break;
    }

    let index = Math.max(remaining.lastIndexOf("\n", 3900), remaining.lastIndexOf(" ", 3900));
    if (index < 1000) index = 3900;
    chunks.push(remaining.slice(0, index).trim());
    remaining = remaining.slice(index).trim();
  }
  return chunks;
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

if (require.main === module) {
  startPolling().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  telegramRequest,
  sendTelegramMessage,
  handleTelegramUpdate,
  startPolling,
  formatTelegramReply,
  normalizeIncomingText,
  splitTelegramMessage
};

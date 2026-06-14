require("dotenv").config();

const fs = require("fs");
const os = require("os");
const path = require("path");

const tempDataPath = path.join(os.tmpdir(), `liquid-agent-telegram-${Date.now()}.json`);
fs.copyFileSync(path.join(__dirname, "..", "data.json"), tempDataPath);
const tempData = JSON.parse(fs.readFileSync(tempDataPath, "utf8"));
for (const user of Object.values(tempData.users || {})) {
  delete user.telegramChatId;
}
fs.writeFileSync(tempDataPath, `${JSON.stringify(tempData, null, 2)}\n`);
process.env.LIQUID_DATA_PATH = tempDataPath;

const telegram = require("../telegram");
const scheduler = require("../scheduler");
const store = require("../store");

async function main() {
  const sent = [];
  const sendMessage = async (chatId, body) => {
    sent.push({ chatId, body, formatted: telegram.formatTelegramReply(body) });
    return { sent: 1 };
  };

  await telegram.handleTelegramUpdate(update("/start"), { sendMessage });
  await telegram.handleTelegramUpdate(update("positions"), { sendMessage });
  await telegram.handleTelegramUpdate(update("Show me my whole portfolio"), { sendMessage });
  await telegram.handleTelegramUpdate(update("remind me in 2 minutes to trade on the nba game"), { sendMessage });

  if (sent.length !== 4) throw new Error(`Expected 4 Telegram replies, got ${sent.length}`);
  if (!sent[1].formatted.includes("<b>Portfolio Overview</b>") || !sent[1].formatted.includes("<b>Total Value:</b>")) {
    throw new Error("Telegram portfolio reply was not rich-formatted");
  }
  if (!sent[2].formatted.includes("<b>Portfolio Overview</b>") || !sent[2].formatted.includes("<b>Total Value:</b>")) {
    throw new Error("Telegram whole-portfolio reply was not HTML formatted");
  }
  if (!sent[2].formatted.includes("<pre>") || !sent[2].formatted.includes("Asset | Amount")) {
    throw new Error("Telegram whole-portfolio reply did not include a positions table");
  }
  if (sent[2].formatted.includes("**") || sent[2].formatted.includes("###")) {
    throw new Error("Telegram whole-portfolio reply leaked Markdown syntax");
  }

  const data = store.readData();
  const user = data.users[store.DEFAULT_USER_ID];
  if (user.telegramChatId !== "424242") throw new Error("Telegram chat ID was not persisted");

  const reminder = data.reminders.find((item) => item.type === "custom" && item.active);
  if (!reminder) throw new Error("Telegram custom reminder was not created");

  const reminders = [];
  await scheduler.runReminderTick(null, new Date(Date.now() + 121000), {
    sendTelegram: async (chatId, body) => {
      reminders.push({ chatId, body });
    }
  });

  if (!reminders.length) throw new Error("Telegram reminder did not fire when due");
  if (reminders[0].chatId !== "424242") throw new Error("Telegram reminder used the wrong chat ID");

  console.log("telegram smoke ok", JSON.stringify({
    replies: sent.length,
    reminder: reminders[0]
  }));
}

function update(text) {
  return {
    update_id: Date.now(),
    message: {
      message_id: 1,
      text,
      chat: { id: 424242, type: "private" },
      from: { id: 424242, first_name: "Subodh", username: "subodh" }
    }
  };
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  try {
    fs.unlinkSync(tempDataPath);
  } catch (_) {
    // Test cleanup only.
  }
});

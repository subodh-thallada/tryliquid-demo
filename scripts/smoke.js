require("dotenv").config();

const fs = require("fs");
const os = require("os");
const path = require("path");

const tempDataPath = path.join(os.tmpdir(), `liquid-agent-smoke-${Date.now()}.json`);
fs.copyFileSync(path.join(__dirname, "..", "data.json"), tempDataPath);
process.env.LIQUID_DATA_PATH = tempDataPath;

const agent = require("../agent");
const server = require("../server");

async function main() {
  const from = process.env.MY_PHONE_NUMBER || "+15555550123";
  const messages = [
    "Hello",
    "positions",
    "Buy Bitcoin 2x leverage",
    "buy 0.5 ETH",
    "What are the odds for knicks vs Spurs looking like",
    "Research what's happening with Anthropic right now and suggest a good trade for me.",
    "when I say nba edge reply Knicks YES under 64%, Spurs spread over 40%.",
    "nba edge",
    "make a reminder in 2 minutes to trade on the nba game",
    "Make a reminder for 1:45pm to buy bitcoin",
    "alert me if BTC < 60000",
    "trade history"
  ];

  for (const body of messages) {
    const reply = await agent.handleIncomingMessage({ from, body });
    console.log(`> ${body}`);
    console.log(`< ${reply}`);
  }

  console.log("Split SMS check:", server.splitSms("x".repeat(350)));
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

require("dotenv").config();

const { telegramRequest } = require("../telegram");

async function main() {
  await telegramRequest("setMyCommands", {
    commands: [
      { command: "start", description: "Start the Liquid assistant" },
      { command: "help", description: "Show example prompts" },
      { command: "positions", description: "Show demo portfolio positions" },
      { command: "pnl", description: "Show portfolio P&L" },
      { command: "trades", description: "Show recent trade history" }
    ]
  });

  await telegramRequest("setMyDescription", {
    description: "Liquid co-invest demo assistant for portfolio snapshots, simulated trade setup flow, reminders, alerts, and market-style prompts."
  });

  await telegramRequest("setMyShortDescription", {
    short_description: "Liquid co-invest demo assistant."
  });

  console.log("Telegram bot profile and commands configured.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

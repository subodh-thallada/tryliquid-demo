require("dotenv").config();

const fs = require("fs");
const os = require("os");
const path = require("path");

const tempDataPath = path.join(os.tmpdir(), `liquid-agent-reminder-${Date.now()}.json`);
fs.copyFileSync(path.join(__dirname, "..", "data.json"), tempDataPath);
process.env.LIQUID_DATA_PATH = tempDataPath;
process.env.MY_PHONE_NUMBER ||= "+15555550123";

const agent = require("../agent");
const scheduler = require("../scheduler");
const store = require("../store");

async function main() {
  const reply = await agent.handleIncomingMessage({
    from: process.env.MY_PHONE_NUMBER,
    body: "make a reminder in 2 minutes to trade on the nba game"
  });
  console.log("created", reply);

  const data = store.readData();
  const reminder = data.reminders.find((item) => item.type === "custom" && item.active);
  if (!reminder) throw new Error("Custom reminder was not created");

  const sent = [];
  await scheduler.runReminderTick(async (to, body) => {
    sent.push({ to, body });
  }, new Date(Date.now() + 121000));

  if (!sent.length) throw new Error("Custom reminder did not fire when due");
  console.log("sent", JSON.stringify(sent[0]));

  const absoluteReply = await agent.handleIncomingMessage({
    from: process.env.MY_PHONE_NUMBER,
    body: "Make a reminder for 1:45pm to buy bitcoin"
  });
  console.log("absolute", absoluteReply);

  const nextData = store.readData();
  const absolute = nextData.reminders
    .filter((item) => item.type === "custom" && item.active && /buy bitcoin/i.test(item.text))
    .at(-1);
  if (!absolute) throw new Error("Absolute custom reminder was not created");
  if (nextData.reminders.some((item) => item.type === "daily_brief" && item.time === "13:45")) {
    throw new Error("Absolute task reminder incorrectly changed the daily brief");
  }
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

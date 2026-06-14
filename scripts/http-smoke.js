require("dotenv").config();

const fs = require("fs");
const os = require("os");
const path = require("path");

const tempDataPath = path.join(os.tmpdir(), `liquid-agent-http-${Date.now()}.json`);
fs.copyFileSync(path.join(__dirname, "..", "data.json"), tempDataPath);
process.env.LIQUID_DATA_PATH = tempDataPath;

const { app } = require("../server");

async function main() {
  const server = app.listen(0);
  const port = await new Promise((resolve) => server.once("listening", () => resolve(server.address().port)));
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${baseUrl}/health`);
    console.log("health", health.status, await health.text());

    const form = new URLSearchParams();
    form.set("From", process.env.MY_PHONE_NUMBER || "+15555550123");
    form.set("Body", "positions");

    const sms = await fetch(`${baseUrl}/sms`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form
    });

    console.log("sms", sms.status, await sms.text());

    form.set("Body", "Buy Bitcoin 2x leverage");
    const followup = await fetch(`${baseUrl}/sms`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form
    });

    console.log("followup", followup.status, await followup.text());
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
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

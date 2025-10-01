// server.js
const express = require("express");
const bodyParser = require("body-parser");
const { spawn } = require("child_process");

const app = express();
app.use(bodyParser.json({ limit: "2mb" }));

// health check
app.get("/health", (_req, res) => res.json({ ok: true }));

// endpoint predict
app.post("/predict", (req, res) => {
  console.log("👉 [Node] รับ request /predict:", req.body);

  // spawn Python
  const py = spawn("python3", ["api_server.py", JSON.stringify(req.body)]);

  let output = "";
  let error = "";

  py.stdout.on("data", (data) => {
    const msg = data.toString();
    console.log("✅ [Python STDOUT]:", msg.trim());  // log python output
    output += msg;
  });

  py.stderr.on("data", (data) => {
    const msg = data.toString();
    console.error("❌ [Python STDERR]:", msg.trim()); // log python error
    error += msg;
  });

  py.on("close", (code) => {
    console.log(`🔚 [Node] Python process closed with code ${code}`);
    if (code !== 0) {
      return res.status(500).json({ error: "Python error", detail: error });
    }
    try {
      const result = JSON.parse(output);
      res.json(result);
    } catch (e) {
      console.error("⚠️ [Node] JSON parse error:", e.message);
      res.status(500).json({ error: "Invalid JSON from Python", raw: output });
    }
  });
});

const PORT = 5000;
app.listen(PORT, () => {
  console.log(`🚀 Server running at http://localhost:${PORT}`);
});

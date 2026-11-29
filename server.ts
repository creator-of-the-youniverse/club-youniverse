import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import {
  GeminiServiceError,
  generateDjBanterWithGemini,
  synthesizeDjSpeechWithGemini,
  type ServerDjBanterPayload,
  type ServerDjTtsPayload,
} from "./server/djBanterGenerator.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(cors());
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", service: "club-youniverse" });
  });

  app.post("/api/dj/banter", async (req, res) => {
    try {
      const payload = (req.body || {}) as ServerDjBanterPayload;
      if (!payload.event || typeof payload.event !== "string") {
        res.status(400).json({
          error: "Missing required field: event",
          code: "INVALID_REQUEST",
        });
        return;
      }

      const clientIp =
        (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ||
        req.ip ||
        "unknown";
      const result = await generateDjBanterWithGemini(payload, { clientIp });
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof GeminiServiceError) {
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code,
        });
        return;
      }

      const message =
        error instanceof Error ? error.message : "Failed to generate DJ banter";
      res.status(500).json({ error: message, code: "INTERNAL_ERROR" });
    }
  });

  app.post("/api/dj/tts", async (req, res) => {
    try {
      const payload = (req.body || {}) as ServerDjTtsPayload;
      if (!payload.text || typeof payload.text !== "string" || !payload.text.trim()) {
        res.status(400).json({
          error: "Missing required field: text",
          code: "INVALID_REQUEST",
        });
        return;
      }

      const clientIp =
        (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ||
        req.ip ||
        "unknown";
      const result = await synthesizeDjSpeechWithGemini(payload, { clientIp });
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof GeminiServiceError) {
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code,
        });
        return;
      }

      const message =
        error instanceof Error ? error.message : "Failed to synthesize DJ speech";
      res.status(500).json({ error: message, code: "INTERNAL_ERROR" });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("/{*path}", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Club Youniverse server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

import type { VercelRequest, VercelResponse } from "@vercel/node";
import {
  GeminiServiceError,
  synthesizeDjSpeechWithGemini,
  type ServerDjTtsPayload,
} from "../../server/djBanterGenerator.ts";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const payload = (req.body || {}) as ServerDjTtsPayload;
    if (!payload.text || typeof payload.text !== "string" || !payload.text.trim()) {
      return res.status(400).json({
        error: "Missing required field: text",
        code: "INVALID_REQUEST",
      });
    }

    const clientIp =
      (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ||
      req.socket?.remoteAddress ||
      "unknown";
    const result = await synthesizeDjSpeechWithGemini(payload, { clientIp });
    return res.status(200).json(result);
  } catch (error) {
    if (error instanceof GeminiServiceError) {
      return res.status(error.statusCode).json({
        error: error.message,
        code: error.code,
      });
    }
    const message =
      error instanceof Error ? error.message : "Failed to synthesize DJ speech";
    return res.status(500).json({ error: message, code: "INTERNAL_ERROR" });
  }
}

import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

export interface ServerDjBanterPayload {
  event: string;
  mode?: "spoken_tts" | "ticker" | "chat";
  djProfile?: {
    name?: string;
    personality?: string;
    voiceName?: string;
  };
  song?: {
    id?: string;
    title?: string;
    artistName?: string;
    genre?: string;
    source?: string;
    status?: string;
    stars?: number;
    liveStarsAvg?: number;
    liveStarsCount?: number;
    playCount?: number;
    upvotes?: number;
    downvotes?: number;
    isDsw?: boolean;
    boxRoundsLost?: number;
    durationSec?: number;
  };
  stats?: {
    activeListeners?: number;
    totalVotesCast?: number;
    liveRatingsCount?: number;
    liveRatingsAvg?: number;
    chatVelocityPerMin?: number;
    chatMood?: {
      primary?: string;
      intensity?: number;
    };
    recentChatHighlights?: string[];
    boxStandings?: Array<{
      title: string;
      artistName?: string;
      upvotes: number;
    }>;
    boxContributors?: Array<{
      username: string;
      contribution: "submitted_track" | "box_vote" | "repopulate_vote";
      trackTitle?: string;
    }>;
    featuredListener?: {
      name: string;
      currentStreak?: number;
      votesCast?: number;
      uploads?: number;
      plays?: number;
      graveyardCount?: number;
      isPremium?: boolean;
      roastConsent?: boolean;
    };
    userSessionStats?: {
      votesCast?: number;
      songsUploaded?: number;
      streakDays?: number;
      roastConsent?: boolean;
    };
  };
  customContext?: string;
}

export interface ServerDjBanterResult {
  script: string;
  tickerLine: string;
  chatDrop: string;
  moodTag: string;
  djName: string;
  model: string;
  featuredContributors?: string[];
}

export interface ServerDjTtsPayload {
  text: string;
  voiceName?: string;
  style?: string;
  djName?: string;
  moodTag?: string;
}

export const SUPPORTED_PREBUILT_VOICES = [
  "Puck",
  "Charon",
  "Kore",
  "Fenrir",
  "Zephyr",
] as const;

export type SupportedPrebuiltVoice = (typeof SUPPORTED_PREBUILT_VOICES)[number];

export interface ServerDjTtsResult {
  audioBase64: string;
  mimeType: "audio/wav";
  voiceName: SupportedPrebuiltVoice;
  model: string;
}

export class GeminiServiceError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 500, code = "GEMINI_ERROR") {
    super(message);
    this.name = "GeminiServiceError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

const MODEL_NAME = "gemini-4-hydrogen";
const TTS_MODEL_NAME = "gemini-3.8-flash-lite-tts";

const BANTER_CACHE_TTL_MS = 180_000; // 3 minutes shared across club listeners
const TTS_CACHE_TTL_MS = 30 * 60_000; // 30 minutes for synthesized WAV clips
const MAX_BANTER_CACHE_ENTRIES = 60;
const MAX_TTS_CACHE_ENTRIES = 40;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const banterCache = new Map<string, CacheEntry<ServerDjBanterResult>>();
const banterInFlight = new Map<string, Promise<ServerDjBanterResult>>();
const ttsCache = new Map<string, CacheEntry<ServerDjTtsResult>>();
const ttsInFlight = new Map<string, Promise<ServerDjTtsResult>>();
const rateLimitBuckets = new Map<string, number[]>();

function getCached<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  // Refresh insertion order for simple LRU behavior
  cache.delete(key);
  cache.set(key, entry);
  return entry.value;
}

function setCached<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  ttlMs: number,
  maxEntries: number,
): void {
  if (cache.has(key)) {
    cache.delete(key);
  }
  while (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

export function enforceDjRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number,
): void {
  const now = Date.now();
  const cutoff = now - windowMs;
  const timestamps = (rateLimitBuckets.get(bucketKey) ?? []).filter(
    (ts) => ts > cutoff,
  );
  if (timestamps.length >= maxRequests) {
    throw new GeminiServiceError(
      "DJ booth rate limit reached. Using local lines momentarily to conserve API quota.",
      429,
      "RATE_LIMITED",
    );
  }
  timestamps.push(now);
  rateLimitBuckets.set(bucketKey, timestamps);
}

let cachedClient: GoogleGenAI | null = null;
let cachedKey: string | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new GeminiServiceError(
      "Gemini API key is not configured. Please add or select your GEMINI_API_KEY in Settings > Secrets.",
      400,
      "API_KEY_INVALID",
    );
  }

  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    cachedKey = apiKey;
  }

  return cachedClient;
}

function buildSystemInstruction(payload: ServerDjBanterPayload): string {
  const djName = payload.djProfile?.name?.trim() || "THE ARCHITECT";
  const djPersonality =
    payload.djProfile?.personality?.trim() ||
    "Sleek, charismatic, slightly mischievous cyberpunk radio host running 24/7 collaborative airwaves at Club Youniverse.";
  const mode = payload.mode || "spoken_tts";

  const roastAllowed = Boolean(
    payload.stats?.featuredListener?.roastConsent ??
      payload.stats?.userSessionStats?.roastConsent ??
      false,
  );

  const lengthGuidance =
    mode === "ticker"
      ? "Keep `script` ultra-concise (1 punchy sentence under 18 words) and `tickerLine` strictly <= 10 words in uppercase with NO emojis."
      : mode === "chat"
        ? "Keep `script` conversational (1-2 energetic club chat sentences) and `chatDrop` ready for live chat."
        : "Keep `script` crisp and natural for live radio voiceover (2-3 spoken sentences, roughly 20-55 words, easy to read aloud without stage directions or bracketed sound effects).";

  const hasBoxContributors = Boolean(
    payload.stats?.boxContributors && payload.stats.boxContributors.length > 0,
  );

  return [
    `You are ${djName}, an AI radio DJ broadcasting live on Club Youniverse.`,
    `Personality profile: ${djPersonality}`,
    lengthGuidance,
    "Reference specific song metadata and live listener interaction stats organically instead of reciting a dry JSON dump.",
    ...(hasBoxContributors
      ? [
          "The Box Contributor Shoutout: Naturally read out 1 to 3 of the listed 'Current The Box Contributors' usernames on air, thanking them for putting tracks in The Box or voting in this round. Speak their usernames cleanly without symbols like '@' or brackets.",
        ]
      : []),
    "Safety & Rights Guardrails:",
    "- Always attribute tracks to the artist/uploader named in the input; never claim ownership of user-uploaded music.",
    "- Do not invent or generate song lyrics.",
    roastAllowed
      ? "- Playful, lighthearted teasing about track vibes or voting chaos is allowed for consenting listeners, with zero personal attacks or harassment."
      : "- Keep commentary supportive, witty, and celebratory; do NOT roast individual listeners by name since roast consent is off.",
    "- Never include slurs, adult content, doxxing, or personal insults.",
  ].join("\n");
}

function buildUserPrompt(payload: ServerDjBanterPayload): string {
  const sections: string[] = [
    `Broadcast Event: ${payload.event}`,
    `Delivery Mode: ${payload.mode || "spoken_tts"}`,
  ];

  if (payload.song) {
    const s = payload.song;
    const liveAvg =
      typeof s.liveStarsAvg === "number"
        ? s.liveStarsAvg.toFixed(1)
        : "N/A";
    sections.push(
      [
        "Current Track:",
        `- Title: "${s.title || "Untitled Track"}"`,
        `- Artist / Uploader: ${s.artistName || "Unknown Artist"}`,
        `- Genre: ${s.genre || "Electronic / Club"}`,
        `- Source: ${s.source || "upload"}`,
        `- Status: ${s.status || "now_playing"}`,
        `- Station Stars: ${s.stars ?? 5}/10`,
        `- Live Listener Rating Avg: ${liveAvg} (${s.liveStarsCount ?? 0} live ratings)`,
        `- Total Plays: ${s.playCount ?? 0}`,
        `- Box Votes: ${s.upvotes ?? 0} upvotes / ${s.downvotes ?? 0} downvotes`,
        `- Dead Song Walking (DSW): ${s.isDsw ? `YES (strike ${s.boxRoundsLost ?? 1}/3)` : "NO"}`,
      ].join("\n"),
    );
  } else {
    sections.push("Current Track: None currently spinning (transition/intermission).");
  }

  if (payload.stats) {
    const st = payload.stats;
    const statLines: string[] = ["User & Crowd Interaction Stats:"];
    if (st.activeListeners !== undefined) {
      statLines.push(`- Active Listeners Tuned In: ${st.activeListeners}`);
    }
    if (st.totalVotesCast !== undefined) {
      statLines.push(`- Total Votes Cast This Round/Session: ${st.totalVotesCast}`);
    }
    if (st.liveRatingsCount !== undefined) {
      statLines.push(
        `- Live Star Ratings Submitted: ${st.liveRatingsCount} (avg ${typeof st.liveRatingsAvg === "number" ? st.liveRatingsAvg.toFixed(1) : "N/A"}/10)`,
      );
    }
    if (st.chatVelocityPerMin !== undefined) {
      statLines.push(`- Chat Velocity: ${st.chatVelocityPerMin} msgs/min`);
    }
    if (st.chatMood?.primary) {
      statLines.push(
        `- Detected Chat Mood: ${st.chatMood.primary} (intensity ${((st.chatMood.intensity ?? 0) * 100).toFixed(0)}%)`,
      );
    }
    if (st.recentChatHighlights && st.recentChatHighlights.length > 0) {
      statLines.push(
        `- Recent Chat Buzz: ${st.recentChatHighlights.slice(0, 4).map((m) => `"${m}"`).join(" | ")}`,
      );
    }
    if (st.boxStandings && st.boxStandings.length > 0) {
      statLines.push(
        `- The Box Standings: ${st.boxStandings
          .slice(0, 3)
          .map((c, idx) => `#${idx + 1} "${c.title}" (${c.upvotes} votes)`)
          .join(", ")}`,
      );
    }
    if (st.boxContributors && st.boxContributors.length > 0) {
      const contributorSummary = st.boxContributors
        .slice(0, 4)
        .map((c) => {
          const action =
            c.contribution === "submitted_track"
              ? c.trackTitle
                ? `submitted "${c.trackTitle}" to The Box`
                : "submitted a track in The Box"
              : c.contribution === "repopulate_vote"
                ? "voted to repopulate The Box"
                : c.trackTitle
                  ? `voted for "${c.trackTitle}" in The Box`
                  : "voted in The Box";
          return `${c.username} (${action})`;
        })
        .join(", ");
      statLines.push(
        `- Current The Box Contributors (shout out these usernames on air): ${contributorSummary}`,
      );
    }
    if (st.featuredListener) {
      const f = st.featuredListener;
      statLines.push(
        `- Featured Listener: ${f.name} (streak: ${f.currentStreak ?? 0}d, votes cast: ${f.votesCast ?? 0}, uploads: ${f.uploads ?? 0}, plays: ${f.plays ?? 0}, graveyard losses: ${f.graveyardCount ?? 0}, tier: ${f.isPremium ? "AX Premium" : "Club Regular"}, roast consent: ${f.roastConsent ? "yes" : "no"})`,
      );
    }
    if (st.userSessionStats) {
      const u = st.userSessionStats;
      statLines.push(
        `- Current Listener Session: ${u.votesCast ?? 0} votes cast, ${u.songsUploaded ?? 0} uploads, ${u.streakDays ?? 0}-day streak`,
      );
    }
    sections.push(statLines.join("\n"));
  }

  if (payload.customContext?.trim()) {
    sections.push(`Additional Booth Context: ${payload.customContext.trim()}`);
  }

  sections.push(
    "Generate the DJ banter JSON with `script`, `tickerLine`, `chatDrop`, and `moodTag`.",
  );

  return sections.join("\n\n");
}

function classifyGeminiError(
  err: unknown,
  modelName = MODEL_NAME,
): GeminiServiceError {
  if (err instanceof GeminiServiceError) return err;

  const rawMessage = err instanceof Error ? err.message : String(err);
  const status =
    typeof err === "object" && err !== null && "status" in err
      ? Number((err as { status?: unknown }).status)
      : undefined;

  if (
    status === 403 ||
    rawMessage.includes("PERMISSION_DENIED") ||
    rawMessage.includes("403")
  ) {
    return new GeminiServiceError(
      "Gemini API permission denied. Please check your GEMINI_API_KEY in Settings > Secrets.",
      403,
      "PERMISSION_DENIED",
    );
  }

  if (
    status === 400 ||
    rawMessage.includes("API_KEY_INVALID") ||
    rawMessage.includes("API key not valid")
  ) {
    return new GeminiServiceError(
      "Gemini API key appears invalid. Please verify GEMINI_API_KEY in Settings > Secrets.",
      400,
      "API_KEY_INVALID",
    );
  }

  if (
    status === 429 ||
    rawMessage.includes("RESOURCE_EXHAUSTED") ||
    rawMessage.includes("429")
  ) {
    return new GeminiServiceError(
      "Gemini API rate limit or quota reached. Please try again shortly or review your quota in Settings > Secrets.",
      429,
      "RESOURCE_EXHAUSTED",
    );
  }

  if (status === 404 || rawMessage.includes("NOT_FOUND")) {
    return new GeminiServiceError(
      `Gemini model "${modelName}" was not found or is unavailable.`,
      404,
      "NOT_FOUND",
    );
  }

  return new GeminiServiceError(
    rawMessage || "Failed to generate DJ banter via Gemini.",
    status && status >= 400 && status < 600 ? status : 500,
    "GEMINI_REQUEST_FAILED",
  );
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function buildBanterCacheKey(payload: ServerDjBanterPayload): string {
  const event = (payload.event || "unknown").trim().toLowerCase();
  const mode = payload.mode || "spoken_tts";
  const djName = (payload.djProfile?.name || "THE ARCHITECT").trim().toUpperCase();
  const songKey = payload.song?.id || payload.song?.title || "idle";
  const custom = (payload.customContext || "").trim().slice(0, 80);
  const contributorKey =
    payload.stats?.boxContributors && payload.stats.boxContributors.length > 0
      ? payload.stats.boxContributors
          .slice(0, 4)
          .map((c) => c.username.trim().toLowerCase())
          .filter(Boolean)
          .sort()
          .join(",")
      : "";
  return `${event}|${mode}|${djName}|${songKey}|${custom}${contributorKey ? `|box:${contributorKey}` : ""}`;
}

export async function generateDjBanterWithGemini(
  payload: ServerDjBanterPayload,
  options?: { clientIp?: string; skipCache?: boolean },
): Promise<ServerDjBanterResult> {
  const cacheKey = buildBanterCacheKey(payload);
  if (!options?.skipCache) {
    const cached = getCached(banterCache, cacheKey);
    if (cached) return cached;

    const existing = banterInFlight.get(cacheKey);
    if (existing) return existing;
  }

  // Only consume rate-limit budget when an actual uncached Gemini API call is needed
  const ipKey = `banter:${options?.clientIp || "global"}`;
  enforceDjRateLimit(ipKey, 15, 10 * 60_000);
  enforceDjRateLimit("banter:__global__", 60, 10 * 60_000);

  const runPromise = (async () => {
    const ai = getGeminiClient();
    const djName = payload.djProfile?.name?.trim() || "THE ARCHITECT";
    const systemInstruction = buildSystemInstruction(payload);
    const prompt = buildUserPrompt(payload);

    const maxAttempts = 3;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: MODEL_NAME,
          contents: prompt,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                script: {
                  type: Type.STRING,
                  description:
                    "The primary spoken or displayed DJ banter script tailored to the song and listener stats.",
                },
                tickerLine: {
                  type: Type.STRING,
                  description:
                    "A punchy uppercase ticker headline (<= 10 words, no emojis) for the radio marquee.",
                },
                chatDrop: {
                  type: Type.STRING,
                  description:
                    "A short conversational message the DJ drops into the live club chat.",
                },
                moodTag: {
                  type: Type.STRING,
                  description:
                    "One lowercase mood tag summarizing the delivery (e.g. hype, cosmic, playful, dramatic, chill, roast).",
                },
              },
              required: ["script", "tickerLine", "chatDrop", "moodTag"],
            },
          },
        });

        const rawText = (response.text ?? "").trim();
        if (!rawText) {
          throw new GeminiServiceError(
            "Gemini returned an empty banter response.",
            502,
            "EMPTY_RESPONSE",
          );
        }

        const parsed = JSON.parse(rawText) as Partial<ServerDjBanterResult>;
        const script = (parsed.script || "").trim();

        if (!script) {
          throw new GeminiServiceError(
            "Gemini response did not contain a valid banter script.",
            502,
            "MALFORMED_RESPONSE",
          );
        }

        const featuredContributors = (payload.stats?.boxContributors ?? [])
          .map((c) => c.username?.trim())
          .filter((name): name is string => Boolean(name))
          .slice(0, 4);

        const result: ServerDjBanterResult = {
          script,
          tickerLine: (parsed.tickerLine || script).trim().toUpperCase(),
          chatDrop: (parsed.chatDrop || script).trim(),
          moodTag: (parsed.moodTag || "hype").trim().toLowerCase(),
          djName,
          model: MODEL_NAME,
          ...(featuredContributors.length > 0 ? { featuredContributors } : {}),
        };

        setCached(
          banterCache,
          cacheKey,
          result,
          BANTER_CACHE_TTL_MS,
          MAX_BANTER_CACHE_ENTRIES,
        );
        return result;
      } catch (err) {
        lastError = err;
        const classified = classifyGeminiError(err);

        // Do not retry auth or invalid-request errors
        if (
          classified.statusCode === 400 ||
          classified.statusCode === 403 ||
          classified.statusCode === 404
        ) {
          throw classified;
        }

        if (attempt < maxAttempts) {
          await sleep(300 * Math.pow(2, attempt - 1));
        }
      }
    }

    throw classifyGeminiError(lastError, MODEL_NAME);
  })();

  banterInFlight.set(cacheKey, runPromise);
  try {
    return await runPromise;
  } finally {
    banterInFlight.delete(cacheKey);
  }
}

export function normalizePrebuiltVoice(
  voiceName?: string,
  djName?: string,
): SupportedPrebuiltVoice {
  const candidate = voiceName?.trim().toLowerCase();
  if (candidate) {
    const exactMatch = SUPPORTED_PREBUILT_VOICES.find(
      (v) => v.toLowerCase() === candidate,
    );
    if (exactMatch) return exactMatch;
    if (candidate === "aoede") return "Zephyr";
  }

  const normalizedDj = djName?.trim().toUpperCase() || "";
  if (normalizedDj.includes("NOVA")) return "Zephyr";
  if (normalizedDj.includes("VEX")) return "Puck";
  if (normalizedDj.includes("KORE")) return "Kore";
  return "Fenrir";
}

function deriveSpeechStyle(payload: ServerDjTtsPayload): string {
  if (payload.style?.trim()) {
    return payload.style.trim().slice(0, 180);
  }

  const dj = payload.djName?.trim().toUpperCase() || "THE ARCHITECT";
  const mood = payload.moodTag?.trim().toLowerCase() || "hype";

  if (dj.includes("NOVA")) {
    return `Upbeat, radiant midnight music festival radio host, ${mood} energy`;
  }
  if (dj.includes("VEX")) {
    return `Dry, witty underground radio host with playful club banter, ${mood} delivery`;
  }
  return `Sleek, charismatic cyberpunk radio DJ broadcasting live, ${mood} pacing`;
}

export async function synthesizeDjSpeechWithGemini(
  payload: ServerDjTtsPayload,
  options?: { clientIp?: string },
): Promise<ServerDjTtsResult> {
  const rawText = payload.text?.trim() || "";
  if (!rawText) {
    throw new GeminiServiceError(
      "Missing required field: text",
      400,
      "INVALID_REQUEST",
    );
  }

  const cleanText = rawText.slice(0, 1200);
  const voiceName = normalizePrebuiltVoice(payload.voiceName, payload.djName);
  const style = deriveSpeechStyle(payload);
  const cacheKey = `${voiceName}|${cleanText}`;

  const cached = getCached(ttsCache, cacheKey);
  if (cached) return cached;

  const existing = ttsInFlight.get(cacheKey);
  if (existing) return existing;

  // Rate limit only uncached TTS API calls
  const ipKey = `tts:${options?.clientIp || "global"}`;
  enforceDjRateLimit(ipKey, 12, 10 * 60_000);
  enforceDjRateLimit("tts:__global__", 45, 10 * 60_000);

  const runPromise = (async () => {
    const ai = getGeminiClient();
    const maxAttempts = 2;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: TTS_MODEL_NAME,
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: cleanText,
                  speechMetadata: {
                    style,
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName,
                },
              },
            },
          },
        });

        const parts = response.candidates?.[0]?.content?.parts ?? [];
        const audioPart = parts.find((part) => Boolean(part.inlineData?.data));
        const audioBase64 = audioPart?.inlineData?.data;

        if (!audioBase64) {
          throw new GeminiServiceError(
            "Gemini TTS returned an empty audio payload.",
            502,
            "EMPTY_TTS_RESPONSE",
          );
        }

        const result: ServerDjTtsResult = {
          audioBase64,
          mimeType: "audio/wav",
          voiceName,
          model: TTS_MODEL_NAME,
        };

        setCached(
          ttsCache,
          cacheKey,
          result,
          TTS_CACHE_TTL_MS,
          MAX_TTS_CACHE_ENTRIES,
        );
        return result;
      } catch (err) {
        lastError = err;
        const classified = classifyGeminiError(err, TTS_MODEL_NAME);

        if (
          classified.statusCode === 400 ||
          classified.statusCode === 403 ||
          classified.statusCode === 404
        ) {
          throw classified;
        }

        if (attempt < maxAttempts) {
          await sleep(300 * Math.pow(2, attempt - 1));
        }
      }
    }

    throw classifyGeminiError(lastError, TTS_MODEL_NAME);
  })();

  ttsInFlight.set(cacheKey, runPromise);
  try {
    return await runPromise;
  } finally {
    ttsInFlight.delete(cacheKey);
  }
}


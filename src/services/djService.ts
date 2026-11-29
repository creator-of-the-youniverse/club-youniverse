/**
 * @file src/services/djService.ts
 * Client-side DJ Banter orchestration service for Club Youniverse.
 * Calls the server-side Gemini API endpoint (/api/dj/banter) with rich song
 * metadata and listener interaction stats, with graceful fallback to the
 * local DJ line bank when offline or unavailable.
 */

import type {
  ChatMessage,
  DjBanterScriptInput,
  DjProfile,
  Profile,
  Song,
} from "../../types";
import { getBankLine } from "../../services/djLineBank";
import { getChatMood, type MoodState } from "../../utils/emotionEngine";

export type DjEventType =
  | "intro"
  | "outro"
  | "new_box_round"
  | "winner_announcement"
  | "graveyard_roast"
  | "dsw_warning"
  | "new_artist_shoutout"
  | "debut_song_outro"
  | "listener_shoutout"
  | "vibe_check"
  | "hype"
  | "filler"
  | "empty_queue_banter"
  | "system_status"
  | "system_explainer";

export type DjDeliveryMode = "spoken_tts" | "ticker" | "chat";

export interface DjSongContext {
  id?: string;
  title: string;
  artistName: string;
  genre?: string;
  source?: Song["source"];
  status?: Song["status"];
  stars?: number;
  liveStarsAvg?: number;
  liveStarsCount?: number;
  playCount?: number;
  upvotes?: number;
  downvotes?: number;
  isDsw?: boolean;
  boxRoundsLost?: number;
  durationSec?: number;
}

export interface FeaturedListenerStats {
  name: string;
  currentStreak?: number;
  votesCast?: number;
  uploads?: number;
  plays?: number;
  graveyardCount?: number;
  isPremium?: boolean;
  roastConsent?: boolean;
}

export interface BoxStandingSummary {
  title: string;
  artistName?: string;
  upvotes: number;
}

export interface BoxContributorSummary {
  username: string;
  contribution: "submitted_track" | "box_vote" | "repopulate_vote";
  trackTitle?: string;
}

export interface DjInteractionStats {
  activeListeners?: number;
  totalVotesCast?: number;
  liveRatingsCount?: number;
  liveRatingsAvg?: number;
  chatVelocityPerMin?: number;
  chatMood?: MoodState;
  recentChatHighlights?: string[];
  boxStandings?: BoxStandingSummary[];
  boxContributors?: BoxContributorSummary[];
  featuredListener?: FeaturedListenerStats;
  userSessionStats?: {
    votesCast?: number;
    songsUploaded?: number;
    streakDays?: number;
    roastConsent?: boolean;
  };
}

export type DjTriggerType = "auto" | "manual";

export interface DjBanterRequest {
  event: DjEventType | string;
  mode?: DjDeliveryMode;
  song?: Song | DjSongContext | null;
  djProfile?: Partial<DjProfile>;
  stats?: DjInteractionStats;
  customContext?: string;
  timeoutMs?: number;
  allowFallback?: boolean;
  /** Skip network/Gemini calls and serve immediately from local djLineBank */
  localOnly?: boolean;
  /** Controls cooldown strictness ("auto" is much stricter than "manual") */
  triggerType?: DjTriggerType;
  /** Bypass client response cache (still respects cooldown & hourly budget) */
  skipCache?: boolean;
}

export type PrebuiltDjVoice = "Puck" | "Charon" | "Kore" | "Fenrir" | "Zephyr";

export interface DjTtsRequest {
  text: string;
  voiceName?: PrebuiltDjVoice | string;
  style?: string;
  djName?: string;
  moodTag?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  triggerType?: DjTriggerType;
  skipCache?: boolean;
}

export interface DjTtsResponse {
  audioBase64: string;
  mimeType: "audio/wav";
  audioUrl: string;
  voiceName: PrebuiltDjVoice;
  model: string;
}

export interface DjBanterResponse {
  script: string;
  tickerLine: string;
  chatDrop: string;
  moodTag: string;
  djName: string;
  voiceName?: string;
  source: "gemini" | "fallback";
  model?: string;
  error?: string;
  audio?: DjTtsResponse;
  audioError?: string;
  featuredContributors?: string[];
}

export class DjServiceError extends Error {
  public readonly statusCode?: number;
  public readonly code?: string;

  constructor(message: string, statusCode?: number, code?: string) {
    super(message);
    this.name = "DjServiceError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const DEFAULT_DJ_PROFILES: Record<string, DjProfile> = {
  architect: {
    name: "THE ARCHITECT",
    personality:
      "Sleek cyberpunk station host. Sharp, mysterious, analytical yet hyped when the crowd votes aggressively.",
    voiceName: "Fenrir",
  },
  nova: {
    name: "NOVA PULSE",
    personality:
      "Electric, warm, high-energy midnight festival curator who celebrates debut artists and fan streaks.",
    voiceName: "Zephyr",
  },
  vex: {
    name: "VEX STATIC",
    personality:
      "Witty underground music critic with dry humor and playful roasts for consenting listeners and DSW tracks.",
    voiceName: "Puck",
  },
};

function isFullSong(song: Song | DjSongContext): song is Song {
  return "liveStarsSum" in song;
}

export function normalizeSongContext(
  song?: Song | DjSongContext | null,
): DjSongContext | undefined {
  if (!song) return undefined;

  if (isFullSong(song)) {
    const liveStarsCount = song.liveStarsCount || 0;
    const liveStarsAvg =
      liveStarsCount > 0 ? song.liveStarsSum / liveStarsCount : undefined;

    return {
      id: song.id,
      title: song.title,
      artistName: song.artistName,
      genre: song.genre,
      source: song.source,
      status: song.status,
      stars: song.stars,
      liveStarsAvg,
      liveStarsCount,
      playCount: song.playCount,
      upvotes: song.upvotes,
      downvotes: song.downvotes,
      isDsw: song.isDsw,
      boxRoundsLost: song.boxRoundsLost,
      durationSec: song.durationSec,
    };
  }

  return { ...song };
}

export function extractFeaturedListenerStats(
  profile?: Partial<Profile> | null,
): FeaturedListenerStats | undefined {
  if (!profile?.name) return undefined;

  return {
    name: profile.name,
    currentStreak: profile.current_streak ?? 0,
    votesCast: profile.stats?.votes_cast ?? 0,
    uploads: profile.stats?.uploads ?? 0,
    plays: profile.stats?.plays ?? 0,
    graveyardCount: profile.stats?.graveyard_count ?? 0,
    isPremium: Boolean(profile.is_premium),
    roastConsent: Boolean(profile.roast_consent),
  };
}

function mapEventToBankKey(event: string, song?: DjSongContext): string {
  switch (event) {
    case "song_intro":
      return song?.status === "debut" ? "new_artist_shoutout" : "winner_announcement";
    case "song_outro":
      return song?.status === "debut" ? "debut_song_outro" : "outro";
    case "dsw_warning":
      return "graveyard_roast";
    case "listener_shoutout":
      return "vibe_check";
    default:
      return event;
  }
}

function buildFallbackResponse(
  request: DjBanterRequest,
  normalizedSong?: DjSongContext,
  reason?: string,
): DjBanterResponse {
  const djName = request.djProfile?.name?.trim() || DEFAULT_DJ_PROFILES.architect.name;
  const contributorNames = (request.stats?.boxContributors ?? [])
    .map((c) => c.username?.trim())
    .filter((name): name is string => Boolean(name))
    .slice(0, 4);
  const useContributorShoutout = contributorNames.length > 0;
  const contributorTrackTitle = request.stats?.boxContributors?.find(
    (c) => c.trackTitle,
  )?.trackTitle;

  const bankInput: DjBanterScriptInput = {
    event: useContributorShoutout
      ? "box_contributor_shoutout"
      : mapEventToBankKey(request.event, normalizedSong),
    song: normalizedSong
      ? {
          title: normalizedSong.title,
          artistName: normalizedSong.artistName,
          finalRating:
            normalizedSong.liveStarsAvg ?? normalizedSong.stars ?? 5,
        }
      : undefined,
    djProfile: { name: djName },
    contributors: contributorNames,
    contributorTrackTitle,
  };

  let script = getBankLine(bankInput);

  if (!script) {
    if (useContributorShoutout) {
      script = `${djName} shouting out ${contributorNames.join(", ")} for keeping The Box moving this round.`;
    } else if (normalizedSong) {
      const votes = request.stats?.totalVotesCast;
      const voteNote =
        typeof votes === "number" && votes > 0
          ? ` with ${votes} crowd votes locked in`
          : "";
      script = `${djName} on the mic: spinning "${normalizedSong.title}" by ${normalizedSong.artistName}${voteNote}.`;
    } else {
      script = `${djName} checking the pulse of Club Youniverse. Keep those votes moving in The Box.`;
    }
  }

  return {
    script,
    tickerLine: script.replace(/[^\w\s'".,!?-]/g, "").toUpperCase().slice(0, 120),
    chatDrop: script,
    moodTag: request.stats?.chatMood?.primary || (useContributorShoutout ? "playful" : "hype"),
    djName,
    source: "fallback",
    error: reason,
    ...(useContributorShoutout ? { featuredContributors: contributorNames } : {}),
  };
}

const BANTER_CLIENT_CACHE_TTL_MS = 180_000; // 3 minutes
const MAX_BANTER_CACHE_ENTRIES = 30;
const MAX_TTS_CACHE_ENTRIES = 20;

const AUTO_BANTER_COOLDOWN_MS = 120_000; // 2 min floor between automatic banter API calls
const MANUAL_BANTER_COOLDOWN_MS = 15_000; // 15s floor between manual refresh API calls
const MAX_BANTER_CALLS_PER_HOUR = 15;

const AUTO_TTS_COOLDOWN_MS = 180_000; // 3 min floor between automatic TTS API calls
const MANUAL_TTS_COOLDOWN_MS = 10_000; // 10s floor between manual TTS API calls
const MAX_TTS_CALLS_PER_HOUR = 10;

const BANTER_STORAGE_KEY = "cy_dj_banter_api_calls";
const TTS_STORAGE_KEY = "cy_dj_tts_api_calls";
const ONE_HOUR_MS = 60 * 60 * 1000;

const clientBanterCache = new Map<
  string,
  { value: DjBanterResponse; expiresAt: number }
>();
const clientBanterInFlight = new Map<string, Promise<DjBanterResponse>>();
const clientTtsCache = new Map<string, DjTtsResponse>();
const clientTtsInFlight = new Map<string, Promise<DjTtsResponse>>();

const memoryCallLog: Record<string, number[]> = {
  [BANTER_STORAGE_KEY]: [],
  [TTS_STORAGE_KEY]: [],
};

function readRecentApiCalls(storageKey: string): number[] {
  const cutoff = Date.now() - ONE_HOUR_MS;
  let list = memoryCallLog[storageKey] ?? [];
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      const raw = window.sessionStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          list = parsed.filter((n): n is number => typeof n === "number");
        }
      }
    }
  } catch {
    // Ignore storage access restrictions
  }
  const filtered = list.filter((ts) => ts > cutoff);
  memoryCallLog[storageKey] = filtered;
  return filtered;
}

function recordApiCall(storageKey: string): void {
  const updated = [...readRecentApiCalls(storageKey), Date.now()];
  memoryCallLog[storageKey] = updated;
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      window.sessionStorage.setItem(storageKey, JSON.stringify(updated));
    }
  } catch {
    // Ignore storage access restrictions
  }
}

function checkClientBudget(
  storageKey: string,
  cooldownMs: number,
  maxPerHour: number,
): { allowed: boolean; reason?: string } {
  const recent = readRecentApiCalls(storageKey);
  const now = Date.now();
  if (recent.length >= maxPerHour) {
    return {
      allowed: false,
      reason: "Hourly DJ API budget reached; conserving quota locally.",
    };
  }
  const last = recent[recent.length - 1];
  if (last && now - last < cooldownMs) {
    return {
      allowed: false,
      reason: "DJ API cooldown active; conserving quota locally.",
    };
  }
  return { allowed: true };
}

function buildBanterCacheKey(
  request: DjBanterRequest,
  normalizedSong: DjSongContext | undefined,
  djName: string,
): string {
  const event = (request.event || "unknown").trim().toLowerCase();
  const mode = request.mode ?? "spoken_tts";
  const songKey = normalizedSong?.id || normalizedSong?.title || "idle";
  const custom = (request.customContext || "").trim().slice(0, 60);
  const contributorKey =
    request.stats?.boxContributors && request.stats.boxContributors.length > 0
      ? request.stats.boxContributors
          .slice(0, 4)
          .map((c) => c.username.trim().toLowerCase())
          .filter(Boolean)
          .sort()
          .join(",")
      : "";
  return `${event}|${mode}|${djName.toUpperCase()}|${songKey}|${custom}${contributorKey ? `|box:${contributorKey}` : ""}`;
}

export async function generateDjBanter(
  request: DjBanterRequest,
): Promise<DjBanterResponse> {
  const normalizedSong = normalizeSongContext(request.song);
  const djProfile = {
    ...DEFAULT_DJ_PROFILES.architect,
    ...request.djProfile,
  };

  if (request.localOnly) {
    return buildFallbackResponse(request, normalizedSong);
  }

  const allowFallback = request.allowFallback ?? true;
  const cacheKey = buildBanterCacheKey(request, normalizedSong, djProfile.name);

  if (!request.skipCache) {
    const cached = clientBanterCache.get(cacheKey);
    if (cached && Date.now() <= cached.expiresAt) {
      return cached.value;
    }
    const existing = clientBanterInFlight.get(cacheKey);
    if (existing) {
      return existing;
    }
  }

  const triggerType: DjTriggerType = request.triggerType ?? "auto";
  const cooldownMs =
    triggerType === "manual" ? MANUAL_BANTER_COOLDOWN_MS : AUTO_BANTER_COOLDOWN_MS;
  const budget = checkClientBudget(
    BANTER_STORAGE_KEY,
    cooldownMs,
    MAX_BANTER_CALLS_PER_HOUR,
  );

  if (!budget.allowed) {
    if (allowFallback) {
      return buildFallbackResponse(request, normalizedSong, budget.reason);
    }
    throw new DjServiceError(budget.reason || "DJ API quota conserved", 429, "QUOTA_CONSERVED");
  }

  const timeoutMs = request.timeoutMs ?? 12000;
  const runPromise = (async (): Promise<DjBanterResponse> => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      recordApiCall(BANTER_STORAGE_KEY);

      const response = await fetch("/api/dj/banter", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        signal: controller.signal,
        body: JSON.stringify({
          event: request.event,
          mode: request.mode ?? "spoken_tts",
          djProfile,
          song: normalizedSong,
          stats: request.stats,
          customContext: request.customContext,
        }),
      });

      const data = (await response.json().catch(() => ({}))) as Partial<
        DjBanterResponse & { error?: string; code?: string }
      >;

      if (!response.ok || !data.script) {
        const errMsg =
          data.error || `DJ Banter endpoint responded with status ${response.status}`;
        throw new DjServiceError(errMsg, response.status, data.code);
      }

      const featuredContributors =
        data.featuredContributors && data.featuredContributors.length > 0
          ? data.featuredContributors
          : (request.stats?.boxContributors ?? [])
              .map((c) => c.username?.trim())
              .filter((name): name is string => Boolean(name))
              .slice(0, 4);

      const result: DjBanterResponse = {
        script: data.script,
        tickerLine: (data.tickerLine || data.script).toUpperCase(),
        chatDrop: data.chatDrop || data.script,
        moodTag: data.moodTag || request.stats?.chatMood?.primary || "hype",
        djName: data.djName || djProfile.name,
        voiceName: djProfile.voiceName,
        source: "gemini",
        model: data.model,
        ...(featuredContributors.length > 0 ? { featuredContributors } : {}),
      };

      while (clientBanterCache.size >= MAX_BANTER_CACHE_ENTRIES) {
        const oldest = clientBanterCache.keys().next().value;
        if (oldest === undefined) break;
        clientBanterCache.delete(oldest);
      }
      clientBanterCache.set(cacheKey, {
        value: result,
        expiresAt: Date.now() + BANTER_CLIENT_CACHE_TTL_MS,
      });

      return result;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unable to reach DJ banter service.";

      if (!allowFallback) {
        if (err instanceof DjServiceError) throw err;
        throw new DjServiceError(message);
      }

      return buildFallbackResponse(request, normalizedSong, message);
    } finally {
      clearTimeout(timeoutId);
    }
  })();

  clientBanterInFlight.set(cacheKey, runPromise);
  try {
    return await runPromise;
  } finally {
    clientBanterInFlight.delete(cacheKey);
  }
}

export interface LiveRadioBanterParams {
  event: DjEventType | string;
  song?: Song | null;
  boxCandidates?: Song[];
  boxContributors?: BoxContributorSummary[];
  recentMessages?: ChatMessage[];
  activeListeners?: number;
  featuredProfile?: Partial<Profile> | null;
  djProfile?: Partial<DjProfile>;
  mode?: DjDeliveryMode;
  customContext?: string;
  allowFallback?: boolean;
  localOnly?: boolean;
  triggerType?: DjTriggerType;
  skipCache?: boolean;
}

export async function generateBanterFromLiveState(
  params: LiveRadioBanterParams,
): Promise<DjBanterResponse> {
  if (params.localOnly) {
    return generateDjBanter({
      event: params.event,
      mode: params.mode,
      song: params.song,
      djProfile: params.djProfile,
      stats:
        params.boxContributors && params.boxContributors.length > 0
          ? { boxContributors: params.boxContributors }
          : undefined,
      customContext: params.customContext,
      allowFallback: params.allowFallback,
      localOnly: true,
      triggerType: params.triggerType,
    });
  }

  const recentMessages = params.recentMessages ?? [];
  const chatMood = getChatMood(recentMessages);
  const recentChatHighlights = recentMessages
    .slice(-4)
    .map((m) => `${m.user?.name || "Listener"}: ${m.text}`)
    .filter((line) => line.length <= 140);

  const boxStandings: BoxStandingSummary[] | undefined =
    params.boxCandidates && params.boxCandidates.length > 0
      ? [...params.boxCandidates]
          .sort((a, b) => (b.upvotes || 0) - (a.upvotes || 0))
          .slice(0, 3)
          .map((candidate) => ({
            title: candidate.title,
            artistName: candidate.artistName,
            upvotes: candidate.upvotes || 0,
          }))
      : undefined;

  const totalBoxVotes = (params.boxCandidates ?? []).reduce(
    (sum, c) => sum + (c.upvotes || 0),
    0,
  );

  const liveRatingsCount = params.song?.liveStarsCount ?? 0;
  const liveRatingsAvg =
    params.song && liveRatingsCount > 0
      ? params.song.liveStarsSum / liveRatingsCount
      : undefined;

  const stats: DjInteractionStats = {
    activeListeners: params.activeListeners,
    totalVotesCast:
      totalBoxVotes +
      (params.song ? (params.song.upvotes || 0) + (params.song.downvotes || 0) : 0),
    liveRatingsCount,
    liveRatingsAvg,
    chatMood,
    recentChatHighlights,
    boxStandings,
    boxContributors: params.boxContributors,
    featuredListener: extractFeaturedListenerStats(params.featuredProfile),
  };

  return generateDjBanter({
    event: params.event,
    mode: params.mode,
    song: params.song,
    djProfile: params.djProfile,
    stats,
    customContext: params.customContext,
    allowFallback: params.allowFallback,
    localOnly: params.localOnly,
    triggerType: params.triggerType,
    skipCache: params.skipCache,
  });
}

/**
 * Decodes a base64-encoded WAV file (complete with RIFF header from unary
 * Gemini TTS) into an Object URL for clean browser `<audio>` playback.
 * Callers should invoke `URL.revokeObjectURL(url)` when done.
 */
export function base64AudioToBlobUrl(
  audioBase64: string,
  mimeType = "audio/wav",
): string {
  const binary = atob(audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

/**
 * Calls the server-side Gemini TTS endpoint (/api/dj/tts) to synthesize a
 * complete WAV audio snippet for a DJ banter script, with caching and quota caps.
 */
export async function synthesizeDjSpeech(
  request: DjTtsRequest,
): Promise<DjTtsResponse> {
  const cleanText = request.text?.trim();
  if (!cleanText) {
    throw new DjServiceError("Cannot synthesize empty DJ banter text.", 400, "INVALID_REQUEST");
  }

  const voiceKey = (request.voiceName || "Fenrir").trim().toLowerCase();
  const cacheKey = `${voiceKey}|${cleanText}`;

  if (!request.skipCache) {
    const cached = clientTtsCache.get(cacheKey);
    if (cached) return cached;

    const existing = clientTtsInFlight.get(cacheKey);
    if (existing) return existing;
  }

  const triggerType: DjTriggerType = request.triggerType ?? "auto";
  const cooldownMs =
    triggerType === "manual" ? MANUAL_TTS_COOLDOWN_MS : AUTO_TTS_COOLDOWN_MS;
  const budget = checkClientBudget(
    TTS_STORAGE_KEY,
    cooldownMs,
    MAX_TTS_CALLS_PER_HOUR,
  );
  if (!budget.allowed) {
    throw new DjServiceError(
      budget.reason || "DJ TTS cooldown active.",
      429,
      "QUOTA_CONSERVED",
    );
  }

  const timeoutMs = request.timeoutMs ?? 18000;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (request.signal) {
    if (request.signal.aborted) {
      clearTimeout(timeoutId);
      throw new DOMException("Aborted", "AbortError");
    }
    request.signal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const runPromise = (async (): Promise<DjTtsResponse> => {
    try {
      recordApiCall(TTS_STORAGE_KEY);

      const response = await fetch("/api/dj/tts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        signal: controller.signal,
        body: JSON.stringify({
          text: cleanText,
          voiceName: request.voiceName,
          style: request.style,
          djName: request.djName,
          moodTag: request.moodTag,
        }),
      });

      const data = (await response.json().catch(() => ({}))) as Partial<
        DjTtsResponse & { error?: string; code?: string }
      >;

      if (!response.ok || !data.audioBase64) {
        const errMsg =
          data.error || `DJ TTS endpoint responded with status ${response.status}`;
        throw new DjServiceError(errMsg, response.status, data.code);
      }

      const mimeType = data.mimeType || "audio/wav";
      const result: DjTtsResponse = {
        audioBase64: data.audioBase64,
        mimeType,
        audioUrl: `data:${mimeType};base64,${data.audioBase64}`,
        voiceName: (data.voiceName as PrebuiltDjVoice) || "Fenrir",
        model: data.model || "gemini-3.8-flash-lite-tts",
      };

      while (clientTtsCache.size >= MAX_TTS_CACHE_ENTRIES) {
        const oldest = clientTtsCache.keys().next().value;
        if (oldest === undefined) break;
        clientTtsCache.delete(oldest);
      }
      clientTtsCache.set(cacheKey, result);
      return result;
    } catch (err) {
      if (err instanceof DjServiceError) throw err;
      if (err instanceof DOMException && err.name === "AbortError") throw err;
      const message =
        err instanceof Error ? err.message : "Unable to reach DJ TTS service.";
      throw new DjServiceError(message);
    } finally {
      clearTimeout(timeoutId);
      if (request.signal) {
        request.signal.removeEventListener("abort", onExternalAbort);
      }
    }
  })();

  clientTtsInFlight.set(cacheKey, runPromise);
  try {
    return await runPromise;
  } finally {
    clientTtsInFlight.delete(cacheKey);
  }
}

export interface DjBanterAudioOptions {
  includeAudio?: boolean;
  style?: string;
  ttsTimeoutMs?: number;
  signal?: AbortSignal;
}

export async function generateDjBanterWithAudio(
  request: DjBanterRequest & DjBanterAudioOptions,
): Promise<DjBanterResponse> {
  const banter = await generateDjBanter(request);
  if (request.includeAudio === false) {
    return banter;
  }

  try {
    const audio = await synthesizeDjSpeech({
      text: banter.script,
      voiceName: request.djProfile?.voiceName || banter.voiceName,
      style: request.style,
      djName: banter.djName,
      moodTag: banter.moodTag,
      timeoutMs: request.ttsTimeoutMs,
      signal: request.signal,
    });
    return { ...banter, audio };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    const audioError =
      err instanceof Error ? err.message : "TTS synthesis failed";
    return { ...banter, audioError };
  }
}

export async function generateBanterFromLiveStateWithAudio(
  params: LiveRadioBanterParams & DjBanterAudioOptions,
): Promise<DjBanterResponse> {
  const banter = await generateBanterFromLiveState(params);
  if (params.includeAudio === false) {
    return banter;
  }

  try {
    const audio = await synthesizeDjSpeech({
      text: banter.script,
      voiceName: params.djProfile?.voiceName || banter.voiceName,
      style: params.style,
      djName: banter.djName,
      moodTag: banter.moodTag,
      timeoutMs: params.ttsTimeoutMs,
      signal: params.signal,
    });
    return { ...banter, audio };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    const audioError =
      err instanceof Error ? err.message : "TTS synthesis failed";
    return { ...banter, audioError };
  }
}

export class DjService {
  static readonly presets = DEFAULT_DJ_PROFILES;

  static async generateBanter(
    request: DjBanterRequest,
  ): Promise<DjBanterResponse> {
    return generateDjBanter(request);
  }

  static async generateFromLiveState(
    params: LiveRadioBanterParams,
  ): Promise<DjBanterResponse> {
    return generateBanterFromLiveState(params);
  }

  static async synthesizeSpeech(request: DjTtsRequest): Promise<DjTtsResponse> {
    return synthesizeDjSpeech(request);
  }

  static async generateBanterWithAudio(
    request: DjBanterRequest & DjBanterAudioOptions,
  ): Promise<DjBanterResponse> {
    return generateDjBanterWithAudio(request);
  }

  static async generateFromLiveStateWithAudio(
    params: LiveRadioBanterParams & DjBanterAudioOptions,
  ): Promise<DjBanterResponse> {
    return generateBanterFromLiveStateWithAudio(params);
  }
}

export default DjService;

/**
 * @file DJBanterWidget Component - Periodic floating AI DJ commentary card
 * Displays dynamic, personality-driven banter and plays synthesized Gemini TTS
 * audio snippets from src/services/djService.ts directly above the NowPlay bar.
 */

import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Loader2,
  Mic2,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { RadioContext } from "../contexts/AudioPlayerContext";
import { supabase } from "../services/supabaseClient";
import { PersistentRadioService } from "../services/PersistentRadioService";
import { getBroadcastManager } from "../services/globalBroadcastManager";
import { DEFAULT_POOL_SONGS } from "../data/defaultSongs";
import {
  base64AudioToBlobUrl,
  DEFAULT_DJ_PROFILES,
  DjService,
  type BoxContributorSummary,
  type DjBanterResponse,
  type DjEventType,
  type DjTtsResponse,
} from "../src/services/djService";
import type { DjProfile, Song } from "../types";

export interface DJBanterWidgetProps {
  /** How often (ms) a fresh DJ banter drop appears automatically */
  intervalMs?: number;
  /** How long (ms) the widget stays visible per appearance */
  displayDurationMs?: number;
}

const DJ_PERSONA_KEYS = Object.keys(DEFAULT_DJ_PROFILES) as Array<
  keyof typeof DEFAULT_DJ_PROFILES
>;

const PERIODIC_EVENTS: DjEventType[] = [
  "vibe_check",
  "hype",
  "listener_shoutout",
  "filler",
  "system_explainer",
];

const MOOD_ACCENTS: Record<
  string,
  { border: string; glow: string; badge: string; dot: string; bar: string }
> = {
  electric: {
    border: "border-cyan-400/35",
    glow: "shadow-[0_0_35px_rgba(34,211,238,0.18)]",
    badge: "bg-cyan-500/15 text-cyan-300 border-cyan-400/30",
    dot: "bg-cyan-400",
    bar: "bg-cyan-400",
  },
  excited: {
    border: "border-pink-400/35",
    glow: "shadow-[0_0_35px_rgba(244,114,182,0.18)]",
    badge: "bg-pink-500/15 text-pink-300 border-pink-400/30",
    dot: "bg-pink-400",
    bar: "bg-pink-400",
  },
  cosmic: {
    border: "border-violet-400/35",
    glow: "shadow-[0_0_35px_rgba(167,139,250,0.2)]",
    badge: "bg-violet-500/15 text-violet-300 border-violet-400/30",
    dot: "bg-violet-400",
    bar: "bg-violet-400",
  },
  roast: {
    border: "border-amber-400/35",
    glow: "shadow-[0_0_35px_rgba(251,191,36,0.18)]",
    badge: "bg-amber-500/15 text-amber-300 border-amber-400/30",
    dot: "bg-amber-400",
    bar: "bg-amber-400",
  },
  dramatic: {
    border: "border-red-400/35",
    glow: "shadow-[0_0_35px_rgba(248,113,113,0.18)]",
    badge: "bg-red-500/15 text-red-300 border-red-400/30",
    dot: "bg-red-400",
    bar: "bg-red-400",
  },
  playful: {
    border: "border-emerald-400/35",
    glow: "shadow-[0_0_35px_rgba(52,211,153,0.18)]",
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-400/30",
    dot: "bg-emerald-400",
    bar: "bg-emerald-400",
  },
};

const DEFAULT_ACCENT = {
  border: "border-purple-500/35",
  glow: "shadow-[0_0_35px_rgba(168,85,247,0.2)]",
  badge: "bg-purple-500/15 text-purple-300 border-purple-400/30",
  dot: "bg-purple-400",
  bar: "bg-purple-400",
};

const LOCAL_ROUTINE_EVENTS = new Set<DjEventType>([
  "intro",
  "filler",
  "system_explainer",
]);

const MIN_AUTO_GAP_MS = 150_000; // 2.5 min minimum gap between automatic drops
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IGNORED_CONTRIBUTOR_NAMES = new Set(["listener", "unknown artist", "system", "anonymous"]);

export const DJBanterWidget: React.FC<DJBanterWidgetProps> = ({
  intervalMs = 240000,
  displayDurationMs = 14000,
}) => {
  const context = useContext(RadioContext);

  const [isVisible, setIsVisible] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSynthesizingAudio, setIsSynthesizingAudio] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [isHovered, setIsHovered] = useState(false);
  const [personaIndex, setPersonaIndex] = useState(0);
  const [banter, setBanter] = useState<DjBanterResponse | null>(null);

  const lastSongIdRef = useRef<string | null>(null);
  const lastBanterAtRef = useRef<number>(0);
  const cycleCountRef = useRef(0);
  const dropsSinceContributorShoutoutRef = useRef(1);
  const lastContributorShoutoutAtRef = useRef(0);
  const lastShoutedUsernamesRef = useRef<string[]>([]);
  const inFlightRef = useRef(false);
  const hideTimerRef = useRef<number | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const cachedTtsRef = useRef<{ script: string; tts: DjTtsResponse } | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const banterRunIdRef = useRef(0);
  const duckRestoreVolumeRef = useRef<number | null>(null);

  const activePersona: DjProfile = useMemo(() => {
    const key = DJ_PERSONA_KEYS[personaIndex % DJ_PERSONA_KEYS.length];
    return DEFAULT_DJ_PROFILES[key];
  }, [personaIndex]);

  const contextRef = useRef(context);
  contextRef.current = context;
  const activePersonaRef = useRef(activePersona);
  activePersonaRef.current = activePersona;
  const voiceEnabledRef = useRef(voiceEnabled);
  voiceEnabledRef.current = voiceEnabled;

  const restoreDuckedVolume = useCallback(() => {
    if (duckRestoreVolumeRef.current !== null && contextRef.current) {
      contextRef.current.setVolume(duckRestoreVolumeRef.current);
      duckRestoreVolumeRef.current = null;
    }
  }, []);

  const duckRadioVolume = useCallback(() => {
    const ctx = contextRef.current;
    if (!ctx || !ctx.isPlaying || ctx.isMuted) return;
    if (duckRestoreVolumeRef.current === null) {
      duckRestoreVolumeRef.current = ctx.volume;
      const ducked = Math.min(ctx.volume, Math.max(0.12, ctx.volume * 0.3));
      ctx.setVolume(ducked);
    }
  }, []);

  const revokeBlobUrl = useCallback(() => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  }, []);

  const stopAudioPlayback = useCallback(
    (abortFetch = false) => {
      if (abortFetch && ttsAbortRef.current) {
        ttsAbortRef.current.abort();
        ttsAbortRef.current = null;
      }

      if (audioRef.current) {
        audioRef.current.onplay = null;
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current.onpause = null;
        audioRef.current.pause();
        audioRef.current.src = "";
        audioRef.current = null;
      }

      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }

      setIsPlayingAudio(false);
      restoreDuckedVolume();
    },
    [restoreDuckedVolume],
  );

  const playTtsAudio = useCallback(
    async (tts: DjTtsResponse): Promise<boolean> => {
      stopAudioPlayback(false);
      revokeBlobUrl();

      const objectUrl = base64AudioToBlobUrl(tts.audioBase64, tts.mimeType);
      blobUrlRef.current = objectUrl;

      const audio = new Audio(objectUrl);
      const stationVol =
        duckRestoreVolumeRef.current ?? contextRef.current?.volume ?? 1;
      audio.volume = contextRef.current?.isMuted
        ? 0
        : Math.max(0, Math.min(1, stationVol));
      audioRef.current = audio;

      audio.onplay = () => {
        setIsPlayingAudio(true);
        setAudioBlocked(false);
        duckRadioVolume();
      };

      audio.onended = () => {
        setIsPlayingAudio(false);
        restoreDuckedVolume();
      };

      audio.onerror = () => {
        setIsPlayingAudio(false);
        restoreDuckedVolume();
      };

      try {
        await audio.play();
        return true;
      } catch (err) {
        setIsPlayingAudio(false);
        restoreDuckedVolume();
        if (
          err instanceof DOMException &&
          (err.name === "NotAllowedError" || err.name === "SecurityError")
        ) {
          setAudioBlocked(true);
        }
        return false;
      }
    },
    [duckRadioVolume, restoreDuckedVolume, revokeBlobUrl, stopAudioPlayback],
  );

  const speakWithBrowserFallback = useCallback(
    (script: string, djName: string) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(script);
      utterance.rate = 0.96;
      utterance.pitch = djName === "NOVA PULSE" ? 1.08 : 0.85;
      utterance.onstart = () => {
        setIsPlayingAudio(true);
        duckRadioVolume();
      };
      utterance.onend = () => {
        setIsPlayingAudio(false);
        restoreDuckedVolume();
      };
      utterance.onerror = () => {
        setIsPlayingAudio(false);
        restoreDuckedVolume();
      };
      window.speechSynthesis.speak(utterance);
    },
    [duckRadioVolume, restoreDuckedVolume],
  );

  const synthesizeAndPlay = useCallback(
    async (
      result: DjBanterResponse,
      voiceName: string | undefined,
      runId: number,
      forcePlay = false,
    ) => {
      if (
        !forcePlay &&
        (!voiceEnabledRef.current ||
          contextRef.current?.isMuted ||
          !contextRef.current?.isPlaying ||
          result.source !== "gemini")
      ) {
        return;
      }

      if (ttsAbortRef.current) {
        ttsAbortRef.current.abort();
      }
      const controller = new AbortController();
      ttsAbortRef.current = controller;
      setIsSynthesizingAudio(true);
      setAudioBlocked(false);

      try {
        const tts = await DjService.synthesizeSpeech({
          text: result.script,
          voiceName: voiceName || result.voiceName,
          djName: result.djName,
          moodTag: result.moodTag,
          signal: controller.signal,
          triggerType: forcePlay ? "manual" : "auto",
        });

        if (runId !== banterRunIdRef.current) return;

        cachedTtsRef.current = { script: result.script, tts };
        await playTtsAudio(tts);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (forcePlay && runId === banterRunIdRef.current) {
          speakWithBrowserFallback(result.script, result.djName);
        }
      } finally {
        if (ttsAbortRef.current === controller) {
          ttsAbortRef.current = null;
        }
        if (runId === banterRunIdRef.current) {
          setIsSynthesizingAudio(false);
        }
      }
    },
    [playTtsAudio, speakWithBrowserFallback],
  );

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback(() => {
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      stopAudioPlayback(true);
      setIsVisible(false);
    }, displayDurationMs);
  }, [clearHideTimer, displayDurationMs, stopAudioPlayback]);

  // Keep widget visible while hovered or while DJ voiceover is loading/speaking
  useEffect(() => {
    if (!isVisible) return;
    if (isHovered || isSynthesizingAudio || isPlayingAudio) {
      clearHideTimer();
    } else {
      scheduleHide();
    }
  }, [
    isVisible,
    isHovered,
    isSynthesizingAudio,
    isPlayingAudio,
    clearHideTimer,
    scheduleHide,
  ]);

  useEffect(() => {
    return () => {
      clearHideTimer();
      stopAudioPlayback(true);
      revokeBlobUrl();
    };
  }, [clearHideTimer, revokeBlobUrl, stopAudioPlayback]);

  // Stop DJ voice immediately if global radio mute is enabled
  useEffect(() => {
    if (context?.isMuted && isPlayingAudio) {
      stopAudioPlayback(true);
    }
  }, [context?.isMuted, isPlayingAudio, stopAudioPlayback]);

  const fetchBoxCandidates = useCallback(async (): Promise<Song[]> => {
    try {
      const { data } = await supabase
        .from("songs")
        .select("*")
        .eq("status", "in_box")
        .order("upvotes", { ascending: false })
        .limit(3);

      if (!data || data.length === 0) return [];
      return data
        .map(PersistentRadioService.mapDbToApp)
        .filter((s): s is Song => Boolean(s && s.id));
    } catch {
      return [];
    }
  }, []);

  const resolveBoxContributors = useCallback(
    async (
      boxCandidates: Song[],
      currentProfileName?: string | null,
    ): Promise<BoxContributorSummary[]> => {
      const effectiveSongs =
        boxCandidates.length > 0 ? boxCandidates : DEFAULT_POOL_SONGS.slice(0, 2);
      const candidateIds = effectiveSongs.map((s) => s.id).filter(Boolean);
      const byUsername = new Map<string, BoxContributorSummary>();

      const addContributor = (entry: BoxContributorSummary) => {
        const clean = entry.username.trim();
        const normalized = clean.toLowerCase();
        if (!clean || IGNORED_CONTRIBUTOR_NAMES.has(normalized)) return;
        if (!byUsername.has(normalized)) {
          byUsername.set(normalized, { ...entry, username: clean });
        }
      };

      // 1. Active Box voters & repopulate voters synced for the current Box pair
      const roundVoters = getBroadcastManager().getCurrentBoxContributors(candidateIds);
      for (const voter of roundVoters) {
        addContributor({
          username: voter.username,
          contribution: voter.contribution,
          trackTitle: voter.songTitle,
        });
      }

      // Include current listener if they voted in this Box round locally
      if (candidateIds.length >= 2 && currentProfileName) {
        try {
          const roundKey = `voted_round_${[...candidateIds].sort().join("_")}`;
          const localVotedSongId = localStorage.getItem(roundKey);
          if (localVotedSongId) {
            const votedSong = effectiveSongs.find((s) => s.id === localVotedSongId);
            addContributor({
              username: currentProfileName,
              contribution: "box_vote",
              trackTitle: votedSong?.title,
            });
          }
        } catch {
          // Ignore storage read failure
        }
      }

      // 2. Uploaders / submitters of the songs currently in The Box
      const uuidUploaderIds = Array.from(
        new Set(
          effectiveSongs
            .map((s) => s.uploaderId)
            .filter((id): id is string => Boolean(id && UUID_REGEX.test(id))),
        ),
      );

      const profileNamesById = new Map<string, string>();
      if (uuidUploaderIds.length > 0) {
        try {
          const { data: profiles } = await supabase
            .from("profiles")
            .select("user_id, name")
            .in("user_id", uuidUploaderIds);
          if (profiles) {
            for (const p of profiles) {
              if (p.user_id && p.name) {
                profileNamesById.set(p.user_id, p.name);
              }
            }
          }
        } catch {
          // Fall back to artistName when profile lookup fails
        }
      }

      for (const song of effectiveSongs) {
        const resolvedName =
          (song.uploaderId ? profileNamesById.get(song.uploaderId) : undefined) ||
          song.artistName;
        if (resolvedName) {
          addContributor({
            username: resolvedName,
            contribution: "submitted_track",
            trackTitle: song.title,
          });
        }
      }

      return Array.from(byUsername.values());
    },
    [],
  );

  const selectOccasionalBoxContributors = useCallback(
    (
      contributors: BoxContributorSummary[],
      chosenEvent: DjEventType,
      triggerType: "auto" | "manual",
    ): BoxContributorSummary[] | undefined => {
      if (contributors.length === 0) return undefined;

      const dropsSince = dropsSinceContributorShoutoutRef.current;
      const msSinceLast = Date.now() - lastContributorShoutoutAtRef.current;
      const isDue = dropsSince >= 4 || (lastContributorShoutoutAtRef.current > 0 && msSinceLast >= 420_000);
      const minGapMet = dropsSince >= 2 || triggerType === "manual";

      if (!minGapMet && !isDue) {
        dropsSinceContributorShoutoutRef.current += 1;
        return undefined;
      }

      let chance = 0.35;
      if (chosenEvent === "listener_shoutout") chance = 0.8;
      else if (chosenEvent === "vibe_check" || chosenEvent === "hype") chance = 0.45;
      else if (triggerType === "manual") chance = 0.5;

      if (!isDue && Math.random() > chance) {
        dropsSinceContributorShoutoutRef.current += 1;
        return undefined;
      }

      // Prefer contributors not shouted out in the previous Box shoutout
      const recentSet = new Set(
        lastShoutedUsernamesRef.current.map((n) => n.toLowerCase()),
      );
      const freshFirst = [
        ...contributors.filter((c) => !recentSet.has(c.username.toLowerCase())),
        ...contributors.filter((c) => recentSet.has(c.username.toLowerCase())),
      ];
      const selected = freshFirst.slice(0, 3);

      dropsSinceContributorShoutoutRef.current = 0;
      lastContributorShoutoutAtRef.current = Date.now();
      lastShoutedUsernamesRef.current = selected.map((c) => c.username);

      return selected;
    },
    [],
  );

  const triggerBanter = useCallback(
    async (
      eventOverride?: DjEventType,
      personaOverride?: DjProfile,
      options?: { triggerType?: "auto" | "manual"; localOnly?: boolean },
    ) => {
      const ctx = contextRef.current;
      if (!ctx || inFlightRef.current) return;

      const triggerType = options?.triggerType ?? "auto";
      if (
        triggerType === "auto" &&
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        return;
      }

      inFlightRef.current = true;
      setIsGenerating(true);

      const runId = ++banterRunIdRef.current;
      stopAudioPlayback(true);
      cachedTtsRef.current = null;
      setAudioBlocked(false);

      try {
        const currentSong = ctx.nowPlaying;
        const chosenPersona = personaOverride ?? activePersonaRef.current;

        let chosenEvent: DjEventType;
        if (eventOverride) {
          chosenEvent = eventOverride;
        } else if (currentSong?.isDsw) {
          chosenEvent = "dsw_warning";
        } else {
          chosenEvent =
            PERIODIC_EVENTS[cycleCountRef.current % PERIODIC_EVENTS.length];
          cycleCountRef.current += 1;
        }

        const useLocalOnly =
          options?.localOnly ??
          (triggerType === "auto" && LOCAL_ROUTINE_EVENTS.has(chosenEvent));

        const shouldCheckContributors =
          !useLocalOnly || dropsSinceContributorShoutoutRef.current >= 2;
        const boxCandidates = shouldCheckContributors
          ? await fetchBoxCandidates()
          : [];
        const allContributors = shouldCheckContributors
          ? await resolveBoxContributors(boxCandidates, ctx.profile?.name)
          : [];
        const selectedBoxContributors = selectOccasionalBoxContributors(
          allContributors,
          chosenEvent,
          triggerType,
        );

        const enrichedSong: Song | null = currentSong
          ? {
              ...currentSong,
              liveStarsSum: ctx.liveRating?.sum ?? currentSong.liveStarsSum,
              liveStarsCount:
                ctx.liveRating?.count ?? currentSong.liveStarsCount,
            }
          : null;

        const result = await DjService.generateFromLiveState({
          event: chosenEvent,
          song: enrichedSong,
          boxCandidates: useLocalOnly ? [] : boxCandidates,
          boxContributors: selectedBoxContributors,
          recentMessages: ctx.chatMessages,
          featuredProfile: ctx.profile,
          djProfile: chosenPersona,
          mode: "spoken_tts",
          localOnly: useLocalOnly,
          triggerType,
        });

        lastBanterAtRef.current = Date.now();
        setBanter(result);
        setIsVisible(true);

        if (result.tickerLine) {
          ctx.setDjBanter(result.tickerLine);
        }

        void synthesizeAndPlay(result, chosenPersona.voiceName, runId, false);
      } finally {
        inFlightRef.current = false;
        setIsGenerating(false);
      }
    },
    [
      fetchBoxCandidates,
      resolveBoxContributors,
      selectOccasionalBoxContributors,
      stopAudioPlayback,
      synthesizeAndPlay,
    ],
  );

  // Trigger when the active song changes
  useEffect(() => {
    const song = context?.nowPlaying;
    const songId = song?.id ?? null;
    if (!songId || songId === lastSongIdRef.current) return;

    lastSongIdRef.current = songId;
    const songEvent: DjEventType = song?.isDsw
      ? "dsw_warning"
      : song?.status === "debut"
        ? "new_artist_shoutout"
        : "winner_announcement";

    const timer = window.setTimeout(() => {
      void triggerBanter(songEvent, undefined, { triggerType: "auto" });
    }, 2500);

    return () => window.clearTimeout(timer);
  }, [context?.nowPlaying, triggerBanter]);

  // Initial local greeting (0 API calls) + spaced periodic appearances
  useEffect(() => {
    const initialTimer = window.setTimeout(() => {
      if (!lastSongIdRef.current && lastBanterAtRef.current === 0) {
        void triggerBanter("intro", undefined, {
          triggerType: "auto",
          localOnly: true,
        });
      }
    }, 3500);

    const periodicTimer = window.setInterval(() => {
      if (Date.now() - lastBanterAtRef.current < MIN_AUTO_GAP_MS) {
        return;
      }
      void triggerBanter(undefined, undefined, { triggerType: "auto" });
    }, intervalMs);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(periodicTimer);
    };
  }, [intervalMs, triggerBanter]);

  const handleCyclePersona = () => {
    const nextIdx = (personaIndex + 1) % DJ_PERSONA_KEYS.length;
    setPersonaIndex(nextIdx);
    const nextPersona = DEFAULT_DJ_PROFILES[DJ_PERSONA_KEYS[nextIdx]];
    void triggerBanter("vibe_check", nextPersona, { triggerType: "manual" });
  };

  const handleTogglePlayAudio = async () => {
    if (!banter?.script) return;

    if (isPlayingAudio) {
      stopAudioPlayback(false);
      return;
    }

    const cached = cachedTtsRef.current;
    if (cached && cached.script === banter.script) {
      const played = await playTtsAudio(cached.tts);
      if (!played) {
        speakWithBrowserFallback(banter.script, banter.djName);
      }
      return;
    }

    const runId = banterRunIdRef.current;
    await synthesizeAndPlay(
      banter,
      activePersonaRef.current.voiceName,
      runId,
      true,
    );
  };

  const handleToggleVoiceAutoplay = () => {
    const next = !voiceEnabled;
    setVoiceEnabled(next);
    if (!next) {
      stopAudioPlayback(true);
    } else if (banter?.script && !isPlayingAudio && !context?.isMuted) {
      void handleTogglePlayAudio();
    }
  };

  const handleDismiss = () => {
    banterRunIdRef.current += 1;
    stopAudioPlayback(true);
    setIsVisible(false);
  };

  if (!context) return null;

  const accent =
    MOOD_ACCENTS[banter?.moodTag?.toLowerCase() || ""] ?? DEFAULT_ACCENT;

  return (
    <div className="w-full px-3 sm:px-5 pb-2 lg:pr-[416px] flex justify-center lg:justify-start pointer-events-none">
      <AnimatePresence>
        {isVisible && banter && (
          <motion.aside
            key={banter.script}
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.97 }}
            transition={{ type: "spring", damping: 24, stiffness: 280 }}
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            aria-label="Live AI DJ Banter"
            className={`pointer-events-auto relative w-full max-w-2xl bg-zinc-950/90 backdrop-blur-2xl border ${accent.border} ${accent.glow} rounded-2xl px-3.5 py-2.5 overflow-hidden`}
          >
            {/* Subtle top accent shimmer */}
            <div className="absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent via-white/30 to-transparent pointer-events-none" />

            <div className="flex items-start gap-3">
              {/* DJ Mic Badge */}
              <div className="shrink-0 mt-0.5 w-8 h-8 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center relative">
                {isPlayingAudio ? (
                  <div
                    className="flex items-end gap-[2px] h-3.5"
                    aria-hidden="true"
                  >
                    <span
                      className={`w-[3px] rounded-full ${accent.bar} animate-[pulse_0.6s_ease-in-out_infinite] h-2`}
                    />
                    <span
                      className={`w-[3px] rounded-full ${accent.bar} animate-[pulse_0.45s_ease-in-out_infinite] h-3.5`}
                    />
                    <span
                      className={`w-[3px] rounded-full ${accent.bar} animate-[pulse_0.7s_ease-in-out_infinite] h-2.5`}
                    />
                  </div>
                ) : (
                  <Mic2 size={14} className="text-purple-300" />
                )}
                <span
                  className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ${accent.dot} ${
                    isPlayingAudio || isSynthesizingAudio ? "animate-ping" : "animate-pulse"
                  }`}
                />
              </div>

              {/* Content */}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={handleCyclePersona}
                      title="Switch DJ Persona"
                      className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.2em] text-white hover:text-cyan-300 transition-colors cursor-pointer"
                    >
                      <span>{banter.djName}</span>
                      <Sparkles size={10} className="text-purple-400" />
                    </button>

                    <span
                      className={`text-[8px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded border ${accent.badge}`}
                    >
                      {banter.moodTag || "on air"}
                    </span>

                    {banter.featuredContributors &&
                      banter.featuredContributors.length > 0 && (
                        <span className="text-[9px] font-semibold text-cyan-300/90 truncate max-w-[220px]">
                          Box Shoutout: {banter.featuredContributors.join(", ")}
                        </span>
                      )}

                    {context.nowPlaying && (
                      <span className="hidden sm:inline-block text-[9px] font-bold text-zinc-500 truncate max-w-[200px]">
                        • {context.nowPlaying.title}
                      </span>
                    )}
                  </div>

                  {/* Controls */}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={handleTogglePlayAudio}
                      disabled={isSynthesizingAudio}
                      title={
                        isPlayingAudio
                          ? "Stop DJ voice"
                          : audioBlocked
                            ? "Click to play DJ audio snippet"
                            : "Play DJ voice snippet"
                      }
                      className={`p-1 rounded-lg transition-colors inline-flex items-center gap-1 ${
                        audioBlocked
                          ? "text-cyan-300 bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/30 px-1.5"
                          : isPlayingAudio
                            ? "text-purple-300 bg-purple-500/15 hover:bg-purple-500/25"
                            : "text-zinc-500 hover:text-white hover:bg-white/10"
                      } disabled:opacity-50`}
                    >
                      {isSynthesizingAudio ? (
                        <Loader2 size={12} className="animate-spin text-purple-400" />
                      ) : isPlayingAudio ? (
                        <Square size={11} className="fill-current" />
                      ) : (
                        <Play size={12} className="fill-current" />
                      )}
                      {audioBlocked && (
                        <span className="text-[9px] font-bold uppercase tracking-wider">
                          Listen
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleToggleVoiceAutoplay}
                      title={
                        voiceEnabled
                          ? "Mute automatic DJ voiceovers"
                          : "Enable automatic DJ voiceovers"
                      }
                      className={`p-1 rounded-lg transition-colors ${
                        voiceEnabled
                          ? "text-zinc-400 hover:text-white hover:bg-white/10"
                          : "text-zinc-600 hover:text-zinc-300 hover:bg-white/10"
                      }`}
                    >
                      {voiceEnabled ? <Volume2 size={12} /> : <VolumeX size={12} />}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        void triggerBanter(undefined, undefined, {
                          triggerType: "manual",
                        })
                      }
                      disabled={isGenerating}
                      title="Generate new DJ banter"
                      className="p-1 rounded-lg text-zinc-500 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-40"
                    >
                      <RefreshCw
                        size={12}
                        className={isGenerating ? "animate-spin text-purple-400" : ""}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={handleDismiss}
                      title="Dismiss"
                      className="p-1 rounded-lg text-zinc-500 hover:text-white hover:bg-white/10 transition-colors"
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>

                <p className="text-xs sm:text-[13px] text-zinc-100 font-medium leading-snug">
                  “{banter.script}”
                </p>
              </div>
            </div>

            {/* Auto-dismiss timer bar */}
            {!isHovered && !isSynthesizingAudio && !isPlayingAudio && (
              <motion.div
                key={`timer-${banter.script}`}
                initial={{ scaleX: 1 }}
                animate={{ scaleX: 0 }}
                transition={{ duration: displayDurationMs / 1000, ease: "linear" }}
                style={{ transformOrigin: "left" }}
                className="absolute bottom-0 left-0 right-0 h-[2px] bg-linear-to-r from-purple-500 via-cyan-400 to-pink-500 opacity-60"
              />
            )}
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  );
};

export default DJBanterWidget;

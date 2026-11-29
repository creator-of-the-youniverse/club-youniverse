/**
 * @file Sidewalk Component - The Curb (High-Ticket Entrance)
 * Public outside experience:
 * - Audio-reactive nocturnal backdrop synced to active track & genre
 * - Live outside broadcast listener + Up Next preview
 * - Curb Lounge chat with quick emojis & categorized emoji picker
 * - Read-only Pool catalog with genre filtering & strict 10-second song previews
 * - Founding 100 membership counter & Club entry
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RadioContext } from "../contexts/AudioPlayerContext";
import { supabase, recoverFromInvalidApiKey } from "../services/supabaseClient";
import { getBroadcastManager } from "../services/globalBroadcastManager";
import { PersistentRadioService } from "../services/PersistentRadioService";
import { normalizeGenre } from "../src/constants/genres";
import type { Song } from "../types";
import {
  Play,
  Pause,
  Square,
  Volume2,
  Smile,
  Send,
  Search,
  ChevronRight,
  Lock,
  Disc3,
  AudioLines,
} from "lucide-react";
import { BillboardCounter } from "./BillboardCounter";
import { CurbAudioBackdrop } from "./CurbAudioBackdrop";
import { ListenerLevelBadge } from "./ListenerLevelBadge";
import { calculateListenerLevel, type ListenerLevelInfo } from "../src/utils/listenerLevel";

interface ChatMessage {
  id: string;
  text: string;
  username: string;
  timestamp: number;
  levelInfo: ListenerLevelInfo;
}

const ANONYMOUS_NAMES = [
  "VelvetGuest",
  "NightOwl",
  "SubBass",
  "MidnightRow",
  "AnalogSoul",
  "LateCheckIn",
  "VinylEcho",
  "AfterHours",
  "Nocturne",
  "PulseLine",
];

const SAMPLE_CHAT: Array<{ username: string; text: string }> = [
  { username: "VelvetGuest_18", text: "Sound outside tonight is crystal clear 🎧✨" },
  { username: "MidnightRow", text: "Just previewed three synthwave tracks in the pool 🔥" },
  { username: "AnalogSoul_07", text: "Waiting on the next switch inside the room 🥂" },
  { username: "Nocturne", text: "That bassline transition hit so smooth 🌙⚡" },
  { username: "AfterHours_92", text: "Checking the Founding 100 counter before heading in 🖤" },
];

const QUICK_EMOJIS = ["🔥", "✨", "🎧", "💃", "🥂", "🌙", "⚡", "💜"];

const EMOJI_CATEGORIES: Record<string, string[]> = {
  Vibes: ["🔥", "✨", "⚡", "🌙", "🖤", "💜", "💎", "🌊", "🪐", "🥂", "🍸", "🍾"],
  Music: ["🎧", "🎵", "🎶", "🎹", "🥁", "🎛️", "📻", "🔊", "💿", "🎤", "🎸", "🎷"],
  Club: ["💃", "🕺", "🕶️", "🎟️", "👏", "🙌", "🫶", "🤩", "😎", "🥳", "🚀", "💫"],
};

const MAX_PREVIEW_SECONDS = 10;

interface SafeCoverArtProps {
  src?: string;
  alt: string;
  className?: string;
  iconSize?: number;
}

const SafeCoverArt: React.FC<SafeCoverArtProps> = ({
  src,
  alt,
  className = "",
  iconSize = 28,
}) => {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  if (!src || hasError) {
    return (
      <div
        className={`flex items-center justify-center bg-linear-to-br from-[#161622] via-[#0D0D14] to-[#1A1410] text-[#E5C158]/70 ${className}`}
        aria-label={alt}
      >
        <Disc3 size={iconSize} strokeWidth={1.5} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className={`object-cover ${className}`}
    />
  );
};

interface SidewalkProps {
  onEnterClub?: () => void;
  onSignIn?: () => void;
}

export const Sidewalk: React.FC<SidewalkProps> = ({ onEnterClub, onSignIn }) => {
  const context = React.useContext(RadioContext);

  // Chat state
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [emojiCategory, setEmojiCategory] = useState<string>("Vibes");
  const [listenerCount] = useState(() => Math.floor(Math.random() * 140) + 180);
  const chatFeedRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLInputElement>(null);
  const emojiPopoverRef = useRef<HTMLDivElement>(null);

  // Live broadcast playback state
  const [isPlayingLocal, setIsPlayingLocal] = useState(false);

  // Pool catalog state (read-only on The Curb)
  const [poolSongs, setPoolSongs] = useState<Song[]>([]);
  const [poolLoading, setPoolLoading] = useState(true);
  const [poolError, setPoolError] = useState<string | null>(null);
  const [selectedGenre, setSelectedGenre] = useState<string>("All");
  const [poolSearch, setPoolSearch] = useState("");

  // 10-second preview engine state
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const savedLiveVolumeRef = useRef<number | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const [previewSongId, setPreviewSongId] = useState<string | null>(null);
  const [previewElapsed, setPreviewElapsed] = useState(0);
  const [previewErrorId, setPreviewErrorId] = useState<string | null>(null);

  // Sync with global live broadcast player
  useEffect(() => {
    if (context?.isPlaying !== undefined) {
      setIsPlayingLocal(context.isPlaying);
    }
  }, [context?.isPlaying]);

  // Close emoji popover on outside click
  useEffect(() => {
    if (!showEmojiPicker) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        emojiPopoverRef.current &&
        !emojiPopoverRef.current.contains(e.target as Node)
      ) {
        setShowEmojiPicker(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [showEmojiPicker]);

  const myUsername = useMemo(() => {
    if (context?.profile?.name && !context.profile.name.includes("Guest")) {
      return context.profile.name;
    }
    const name = ANONYMOUS_NAMES[Math.floor(Math.random() * ANONYMOUS_NAMES.length)];
    const num = Math.floor(Math.random() * 90) + 10;
    return `${name}_${num}`;
  }, [context?.profile?.name]);

  // Initialize & lightly simulate ambient Curb Lounge messages
  useEffect(() => {
    const sampleStats: Array<[number, number]> = [
      [14, 2],
      [6, 1],
      [25, 3],
      [4, 0],
      [19, 1],
    ];
    const initial: ChatMessage[] = SAMPLE_CHAT.map((msg, i) => {
      const [v, u] = sampleStats[i % sampleStats.length];
      return {
        id: `init-${i}`,
        username: msg.username,
        text: msg.text,
        timestamp: Date.now() - (SAMPLE_CHAT.length - i) * 18000,
        levelInfo: calculateListenerLevel(v, u),
      };
    });
    setChatMessages(initial);

    const ambientLines = [
      "Checking out the Deep House previews before stepping in 🎧",
      "The backdrop shifts when the beat hits — clean detail ✨",
      "Who has tracks queued up in the pool right now? 🔥",
      "Sound quality on this stream is unreal 🥂",
      "Dropping in to grab one of the Founding 100 spots 🖤",
      "Late night session on The Curb hits different 🌙",
      "That synth lead on the live deck is hypnotic ⚡",
    ];

    const interval = window.setInterval(() => {
      const name = ANONYMOUS_NAMES[Math.floor(Math.random() * ANONYMOUS_NAMES.length)];
      const num = Math.floor(Math.random() * 90) + 10;
      const votes = Math.floor(Math.random() * 28);
      const uploads = Math.floor(Math.random() * 3);
      setChatMessages((prev) => [
        ...prev.slice(-30),
        {
          id: `live-${Date.now()}`,
          username: `${name}_${num}`,
          text: ambientLines[Math.floor(Math.random() * ambientLines.length)],
          timestamp: Date.now(),
          levelInfo: calculateListenerLevel(votes, uploads),
        },
      ]);
    }, 6500);

    return () => window.clearInterval(interval);
  }, []);

  // Scroll inside chat box only (never page)
  useEffect(() => {
    if (chatFeedRef.current) {
      chatFeedRef.current.scrollTop = chatFeedRef.current.scrollHeight;
    }
  }, [chatMessages]);

  // Fetch active pool tracks for read-only Curb exploration
  useEffect(() => {
    let active = true;

    const loadCurbPool = async () => {
      setPoolLoading(true);
      setPoolError(null);
      try {
        if (!supabase) {
          if (active) setPoolSongs([]);
          return;
        }

        const queryPool = () =>
          supabase
            .from("songs")
            .select("*")
            .in("status", ["pool", "debut", "in_box", "now_playing"])
            .order("created_at", { ascending: false })
            .limit(80);

        let { data, error } = await queryPool();
        if (error && recoverFromInvalidApiKey(error)) {
          const retried = await queryPool();
          data = retried.data;
          error = retried.error;
        }

        if (!active) return;

        if (error) {
          console.warn("Unable to load Supabase pool songs:", error.message || error);
          setPoolError(error.message || "Unable to load pool songs");
          setPoolSongs([]);
        } else if (data && data.length > 0) {
          const mapped = data
            .map(PersistentRadioService.mapDbToApp)
            .filter((s): s is Song => Boolean(s && s.id && s.title));
          setPoolSongs(mapped);
        } else {
          setPoolSongs([]);
        }
      } catch (err) {
        console.warn("Unable to fetch pool songs:", err);
        if (active) {
          setPoolError(err instanceof Error ? err.message : "Unable to load pool songs");
          setPoolSongs([]);
        }
      } finally {
        if (active) setPoolLoading(false);
      }
    };

    loadCurbPool();
    return () => {
      active = false;
    };
  }, []);

  // Restore live radio volume helper
  const restoreLiveVolume = useCallback(() => {
    if (savedLiveVolumeRef.current !== null && context?.setVolume) {
      context.setVolume(savedLiveVolumeRef.current);
      savedLiveVolumeRef.current = null;
    }
  }, [context]);

  // Stop any active 10-second preview cleanly
  const stopPreview = useCallback(() => {
    if (previewTimerRef.current !== null) {
      window.clearInterval(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    const audio = previewAudioRef.current;
    if (audio) {
      audio.pause();
      try {
        audio.currentTime = 0;
      } catch {
        // Ignore seek errors on uninitialized streams
      }
    }
    setPreviewSongId(null);
    setPreviewElapsed(0);
    restoreLiveVolume();
  }, [restoreLiveVolume]);

  // Cleanup preview audio on unmount
  useEffect(() => {
    return () => {
      if (previewTimerRef.current !== null) {
        window.clearInterval(previewTimerRef.current);
      }
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
      }
      if (savedLiveVolumeRef.current !== null && context?.setVolume) {
        context.setVolume(savedLiveVolumeRef.current);
        savedLiveVolumeRef.current = null;
      }
    };
  }, [context]);

  // Start / toggle 10-second preview
  const toggleSongPreview = async (song: Song) => {
    setPreviewErrorId(null);

    if (previewSongId === song.id) {
      stopPreview();
      return;
    }

    if (!song.audioUrl) {
      setPreviewErrorId(song.id);
      return;
    }

    stopPreview();

    const audio = previewAudioRef.current;
    if (!audio) return;

    // Duck live broadcast smoothly while sampling a track
    if (context?.isPlaying && !context.isMuted && context.setVolume) {
      if (savedLiveVolumeRef.current === null) {
        savedLiveVolumeRef.current = context.volume ?? 0.8;
      }
      context.setVolume(Math.min(context.volume ?? 0.8, 0.06));
    }

    try {
      audio.src = song.audioUrl;
      audio.currentTime = 0;
      audio.volume = 0.85;
      setPreviewSongId(song.id);
      setPreviewElapsed(0);

      await audio.play();

      previewTimerRef.current = window.setInterval(() => {
        const current = previewAudioRef.current;
        if (!current) return;
        const t = current.currentTime || 0;
        if (t >= MAX_PREVIEW_SECONDS || current.ended) {
          stopPreview();
        } else {
          setPreviewElapsed(t);
        }
      }, 100);
    } catch {
      stopPreview();
      setPreviewErrorId(song.id);
    }
  };

  const toggleLiveBroadcast = () => {
    if (previewSongId) {
      stopPreview();
    }
    void getBroadcastManager().resumeAudioContext();
    if (context?.togglePlay) {
      context.togglePlay();
    } else {
      setIsPlayingLocal((prev) => !prev);
    }
  };

  // Genre tabs derived dynamically from loaded pool songs
  const genreOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const song of poolSongs) {
      const g = normalizeGenre(song.genre);
      counts.set(g, (counts.get(g) || 0) + 1);
    }
    const sorted = Array.from(counts.entries()).sort((a, b) =>
      a[0].localeCompare(b[0]),
    );
    return [{ name: "All", count: poolSongs.length }, ...sorted.map(([name, count]) => ({ name, count }))];
  }, [poolSongs]);

  // Reset selected genre if no longer present
  useEffect(() => {
    if (
      selectedGenre !== "All" &&
      !genreOptions.some((g) => g.name === selectedGenre)
    ) {
      setSelectedGenre("All");
    }
  }, [genreOptions, selectedGenre]);

  const filteredPoolSongs = useMemo(() => {
    const query = poolSearch.trim().toLowerCase();
    return poolSongs.filter((song) => {
      const genreLabel = normalizeGenre(song.genre);
      const matchesGenre =
        selectedGenre === "All" || genreLabel === selectedGenre;
      if (!matchesGenre) return false;
      if (!query) return true;
      return (
        song.title.toLowerCase().includes(query) ||
        (song.artistName || "").toLowerCase().includes(query) ||
        genreLabel.toLowerCase().includes(query)
      );
    });
  }, [poolSongs, selectedGenre, poolSearch]);

  // Active track driving the dynamic background
  const activePreviewSong = useMemo(
    () => poolSongs.find((s) => s.id === previewSongId) || null,
    [poolSongs, previewSongId],
  );

  const backdropState = useMemo(() => {
    if (activePreviewSong) {
      return {
        isPlaying: true,
        playbackTime: previewElapsed,
        genre: activePreviewSong.genre,
        energyMode: "preview" as const,
        label: `Previewing · ${activePreviewSong.title} · ${normalizeGenre(activePreviewSong.genre)}`,
      };
    }
    if (context?.nowPlaying) {
      return {
        isPlaying: isPlayingLocal,
        playbackTime: context.currentTime || 0,
        genre: context.nowPlaying.genre,
        energyMode: isPlayingLocal ? ("live" as const) : ("idle" as const),
        label: isPlayingLocal
          ? `Synced · ${context.nowPlaying.title} · ${normalizeGenre(context.nowPlaying.genre)}`
          : `Standby · ${context.nowPlaying.title} · ${normalizeGenre(context.nowPlaying.genre)}`,
      };
    }
    return {
      isPlaying: false,
      playbackTime: 0,
      genre: "Deep House",
      energyMode: "idle" as const,
      label: "Standby · Club Room",
    };
  }, [activePreviewSong, previewElapsed, context?.nowPlaying, context?.currentTime, isPlayingLocal]);

  const insertEmoji = (emoji: string) => {
    setChatInput((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}${emoji} `);
    chatInputRef.current?.focus();
  };

  const myLevelInfo = useMemo(
    () =>
      calculateListenerLevel(
        context?.profile?.stats?.votes_cast ?? 0,
        context?.profile?.stats?.uploads ?? 0,
      ),
    [context?.profile?.stats?.votes_cast, context?.profile?.stats?.uploads],
  );

  const sendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;

    setChatMessages((prev) => [
      ...prev.slice(-30),
      {
        id: `user-${Date.now()}`,
        username: myUsername,
        text: chatInput.trim(),
        timestamp: Date.now(),
        levelInfo: myLevelInfo,
      },
    ]);
    setChatInput("");
    setShowEmojiPicker(false);
  };

  const handleEnterClub = () => {
    stopPreview();
    if (onEnterClub) {
      onEnterClub();
    } else {
      window.location.hash = "#/club";
      window.location.reload();
    }
  };

  const handleSignIn = () => {
    stopPreview();
    if (onSignIn) {
      onSignIn();
    } else {
      window.location.hash = "#/club";
      window.location.reload();
    }
  };

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const liveProgressPct =
    context?.nowPlaying && context.duration > 0
      ? Math.min(100, (context.currentTime / context.duration) * 100)
      : 0;

  return (
    <div
      className="min-h-screen w-full relative bg-[#050507] text-[#F5F3EE] selection:bg-[#E5C158]/30 selection:text-white"
      style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
    >
      {/* Hidden dedicated 10s preview audio element */}
      <audio
        ref={previewAudioRef}
        onTimeUpdate={(e) => {
          const current = e.currentTarget;
          if (current.currentTime >= MAX_PREVIEW_SECONDS) {
            stopPreview();
          } else {
            setPreviewElapsed(current.currentTime);
          }
        }}
        onEnded={stopPreview}
        onError={() => {
          if (previewSongId) {
            const failedId = previewSongId;
            stopPreview();
            setPreviewErrorId(failedId);
          }
        }}
      />

      {/* Audio-Synced Reactive Backdrop */}
      <CurbAudioBackdrop
        isPlaying={backdropState.isPlaying}
        playbackTime={backdropState.playbackTime}
        genre={backdropState.genre}
        energyMode={backdropState.energyMode}
      />

      {/* Architectural 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 border-b border-white/[0.07] bg-[#050507]/75 backdrop-blur-2xl">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          {/* Brand Wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            className="flex items-center gap-3 shrink-0 group"
          >
            <span className="w-8 h-8 rounded-lg border border-[#E5C158]/40 bg-[#E5C158]/10 flex items-center justify-center text-[11px] font-mono font-semibold tracking-wider text-[#F5E1A4]">
              CY
            </span>
            <span
              className="text-sm sm:text-base font-semibold tracking-[0.14em] uppercase text-white whitespace-nowrap"
              style={{ fontFamily: "'Outfit', sans-serif" }}
            >
              Club Youniverse
            </span>
          </a>

          {/* Center Navigation */}
          <nav className="hidden md:flex items-center gap-8 text-xs font-medium tracking-[0.08em] uppercase text-zinc-400">
            <button
              type="button"
              onClick={() => scrollToSection("curb-lounge")}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Curb Lounge
            </button>
            <button
              type="button"
              onClick={() => scrollToSection("pool")}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              The Pool
            </button>
            <button
              type="button"
              onClick={() => scrollToSection("membership")}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Membership
            </button>
          </nav>

          {/* Right Action */}
          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={handleSignIn}
              className="hidden sm:inline-flex text-xs font-medium tracking-[0.08em] uppercase text-zinc-300 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={handleEnterClub}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E5C158] hover:bg-[#F0CF6B] text-[#050507] px-4 py-2 text-xs font-semibold tracking-[0.08em] uppercase transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Enter the Club
              <ChevronRight size={14} strokeWidth={2.2} />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main id="top" className="relative z-10 max-w-7xl mx-auto px-5 sm:px-8 pt-10 pb-24 space-y-20">
        {/* Curb Lounge: Live Outside Broadcast + Chat */}
        <section id="curb-lounge" className="scroll-mt-24">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-8 border-b border-white/[0.07]">
            <div className="max-w-2xl">
              <p className="text-[11px] font-mono uppercase tracking-[0.22em] text-[#E5C158] mb-3">
                Curb Lounge · Outside Listening Room
              </p>
              <h1
                className="text-3xl sm:text-5xl font-semibold tracking-[-0.025em] text-white leading-[1.08]"
                style={{ fontFamily: "'Outfit', sans-serif", textWrap: "balance" }}
              >
                Step up to the velvet rope.
              </h1>
              <p className="mt-4 text-sm sm:text-base text-zinc-400 leading-relaxed max-w-xl">
                Hang out in the Curb Lounge, hear the live room drifting onto the street, and sample 10-second previews from The Pool. Inside, members decide what plays next.
              </p>
            </div>

            {/* Quiet backdrop sync telemetry */}
            <div className="flex items-center gap-2.5 text-xs font-mono text-zinc-400 shrink-0">
              <AudioLines
                size={15}
                className={backdropState.isPlaying ? "text-[#E5C158]" : "text-zinc-500"}
              />
              <span className="truncate max-w-[260px] sm:max-w-xs">
                {backdropState.label}
              </span>
            </div>
          </div>

          {/* Stage + Curb Lounge Grid */}
          <div className="mt-8 grid lg:grid-cols-12 gap-6 items-stretch">
            {/* LEFT: Live Outside Broadcast Stage (7 cols) */}
            <div className="lg:col-span-7 rounded-2xl border border-white/[0.08] bg-[#0B0B11]/80 backdrop-blur-2xl p-6 sm:p-8 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-4 pb-5 border-b border-white/[0.07]">
                  <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-[0.18em] text-[#E5C158]">
                    <Volume2 size={14} />
                    <span>Now Playing Outside</span>
                  </div>
                  <span className="text-xs font-mono text-zinc-400 tabular-nums">
                    {listenerCount} listening outside
                  </span>
                </div>

                {/* Artwork + Metadata Split */}
                <div className="mt-6 flex flex-col sm:flex-row gap-6 items-start sm:items-center">
                  <div className="w-full sm:w-52 md:w-56 aspect-square shrink-0 rounded-xl overflow-hidden border border-white/[0.09] bg-[#07070B]">
                    <SafeCoverArt
                      src={context?.nowPlaying?.coverArtUrl}
                      alt={context?.nowPlaying?.title || "Club Youniverse Broadcast"}
                      className="w-full h-full"
                      iconSize={48}
                    />
                  </div>

                  <div className="min-w-0 flex-1 space-y-3">
                    <div className="text-xs font-mono uppercase tracking-[0.16em] text-zinc-400">
                      {context?.nowPlaying ? (
                        <>
                          <span>{normalizeGenre(context.nowPlaying.genre)}</span>
                          <span className="mx-2 text-zinc-600">·</span>
                          <span className="tabular-nums">
                            {context.nowPlaying.upvotes || 0} votes inside
                          </span>
                        </>
                      ) : (
                        <span>Standby Signal</span>
                      )}
                    </div>

                    <h2
                      className="text-2xl sm:text-3xl font-semibold tracking-tight text-white truncate"
                      style={{ fontFamily: "'Outfit', sans-serif" }}
                    >
                      {context?.nowPlaying?.title || "Tuning into the Room..."}
                    </h2>

                    <p className="text-sm sm:text-base text-zinc-400 truncate">
                      {context?.nowPlaying?.artistName || "Club Youniverse AI Radio"}
                    </p>

                    {/* Live Progress */}
                    <div className="pt-2 space-y-2">
                      <div className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
                        <div
                          className="h-full bg-linear-to-r from-[#C89F3C] via-[#F5E1A4] to-[#E5C158] transition-all duration-700"
                          style={{ width: `${liveProgressPct}%` }}
                        />
                      </div>
                      <div className="flex justify-between text-xs font-mono text-zinc-500 tabular-nums">
                        <span>{formatTime(context?.currentTime || 0)}</span>
                        <span>{formatTime(context?.duration || 0)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Controls + Up Next Footer */}
              <div className="mt-8 pt-6 border-t border-white/[0.07] space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  {context?.nowPlaying ? (
                    <button
                      type="button"
                      onClick={toggleLiveBroadcast}
                      className={`inline-flex items-center justify-center gap-2.5 rounded-xl px-6 py-3.5 text-sm font-semibold tracking-wide transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                        isPlayingLocal
                          ? "bg-white text-[#050507] hover:bg-zinc-200"
                          : "bg-[#E5C158] text-[#050507] hover:bg-[#F0CF6B]"
                      }`}
                    >
                      {isPlayingLocal ? (
                        <>
                          <Pause size={16} fill="currentColor" />
                          Pause Outside Audio
                        </>
                      ) : (
                        <>
                          <Play size={16} fill="currentColor" />
                          Listen Outside
                        </>
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled
                      className="inline-flex items-center justify-center gap-2.5 rounded-xl px-6 py-3.5 text-sm font-medium bg-white/[0.06] text-zinc-500 cursor-not-allowed whitespace-nowrap shrink-0"
                    >
                      Waiting for Broadcast
                    </button>
                  )}

                  <span className="text-xs text-zinc-500">
                    {activePreviewSong
                      ? "Live audio gently ducked during 10s track preview."
                      : "24/7 live club feed · read-only outside."}
                  </span>
                </div>

                {/* Up Next Hairline Strip */}
                <div className="flex items-center justify-between gap-4 pt-4 border-t border-white/[0.06] text-xs">
                  <div className="min-w-0 flex items-center gap-2.5">
                    <span className="font-mono uppercase tracking-[0.16em] text-zinc-500 shrink-0">
                      Up Next
                    </span>
                    <span className="text-zinc-600">·</span>
                    {context?.nextSong ? (
                      <span className="text-zinc-200 truncate">
                        {context.nextSong.title}{" "}
                        <span className="text-zinc-500">
                          by {context.nextSong.artistName}
                        </span>
                      </span>
                    ) : (
                      <span className="text-zinc-500">Members voting inside the room</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleEnterClub}
                    className="text-[#E5C158] hover:text-[#F5E1A4] font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Vote Inside →
                  </button>
                </div>
              </div>
            </div>

            {/* RIGHT: Lounge Chat with Emojis (5 cols) */}
            <div
              className="lg:col-span-5 rounded-2xl border border-white/[0.08] bg-[#0B0B11]/80 backdrop-blur-2xl flex flex-col min-h-[420px] max-h-[540px]"
            >
              <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between gap-3">
                <div>
                  <h3
                    className="text-sm font-semibold tracking-wide text-white"
                    style={{ fontFamily: "'Outfit', sans-serif" }}
                  >
                    Lounge Chat
                  </h3>
                  <p className="text-[11px] text-zinc-500">
                    Signed in as <span className="text-zinc-300 font-mono">{myUsername}</span>
                  </p>
                </div>
                <span className="text-xs font-mono text-zinc-400 tabular-nums">
                  {listenerCount} outside
                </span>
              </div>

              {/* Message Feed */}
              <div
                ref={chatFeedRef}
                className="flex-1 overflow-y-auto px-5 py-4 space-y-3 custom-scrollbar"
              >
                {chatMessages.map((msg) => {
                  const isMine = msg.username === myUsername;
                  const level = isMine ? myLevelInfo : msg.levelInfo;
                  return (
                    <div key={msg.id} className="text-sm leading-relaxed flex flex-wrap items-baseline gap-x-1.5">
                      <span
                        className={`font-mono text-xs shrink-0 ${
                          isMine ? "text-[#E5C158]" : "text-zinc-400"
                        }`}
                      >
                        {msg.username}
                      </span>
                      <ListenerLevelBadge info={level} compact className="self-center" />
                      <span className="text-zinc-100 break-words">{msg.text}</span>
                    </div>
                  );
                })}
              </div>

              {/* Quick Emoji Bar + Composer */}
              <div className="border-t border-white/[0.07] p-4 space-y-3 relative" ref={emojiPopoverRef}>
                {/* Expandable Emoji Drawer */}
                {showEmojiPicker && (
                  <div className="absolute bottom-full left-4 right-4 mb-2 rounded-xl border border-white/[0.12] bg-[#0D0D14]/95 backdrop-blur-2xl p-3 shadow-2xl z-30">
                    <div className="flex items-center gap-1.5 border-b border-white/[0.07] pb-2 mb-2.5">
                      {Object.keys(EMOJI_CATEGORIES).map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setEmojiCategory(cat)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                            emojiCategory === cat
                              ? "bg-[#E5C158] text-[#050507]"
                              : "text-zinc-400 hover:text-white hover:bg-white/[0.05]"
                          }`}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-6 gap-1.5">
                      {EMOJI_CATEGORIES[emojiCategory].map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => insertEmoji(emoji)}
                          className="h-9 rounded-lg hover:bg-white/[0.08] flex items-center justify-center text-lg transition-transform active:scale-90 cursor-pointer"
                          aria-label={`Insert ${emoji}`}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Quick Emoji Strip */}
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                    {QUICK_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => insertEmoji(emoji)}
                        className="w-8 h-8 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] flex items-center justify-center text-sm transition-transform active:scale-90 shrink-0 cursor-pointer"
                        aria-label={`Add ${emoji} to message`}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowEmojiPicker((v) => !v)}
                    className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                      showEmojiPicker
                        ? "bg-[#E5C158] text-[#050507]"
                        : "bg-white/[0.04] text-zinc-400 hover:text-white hover:bg-white/[0.1]"
                    }`}
                    aria-label="Open emoji picker"
                    aria-expanded={showEmojiPicker}
                  >
                    <Smile size={16} />
                  </button>
                </div>

                {/* Chat Input Form */}
                <form onSubmit={sendChat} className="flex items-center gap-2">
                  <input
                    ref={chatInputRef}
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Say something to the curb..."
                    maxLength={240}
                    className="flex-1 min-w-0 rounded-xl bg-white/[0.04] border border-white/[0.09] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#E5C158]/60 transition-colors"
                  />
                  <button
                    type="submit"
                    disabled={!chatInput.trim()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#E5C158] hover:bg-[#F0CF6B] disabled:bg-white/[0.07] disabled:text-zinc-500 text-[#050507] px-4 py-2.5 text-xs font-semibold uppercase tracking-wider transition-colors shrink-0 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Send size={13} />
                    <span className="hidden sm:inline">Send</span>
                  </button>
                </form>
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Read-Only Pool List with Genre Filtering & 10s Preview */}
        <section id="pool" className="scroll-mt-24 space-y-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-white/[0.08]">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.22em] text-[#E5C158] mb-2">
                The Pool · Read-Only Showcase
              </p>
              <h2
                className="text-2xl sm:text-3xl font-semibold tracking-tight text-white"
                style={{ fontFamily: "'Outfit', sans-serif" }}
              >
                Sample the catalog in 10-second previews
              </h2>
              <p className="mt-1.5 text-sm text-zinc-400">
                Filter tracks by genre and audition snippets from the curb. Voting, star ratings, and queue control unlock inside.
              </p>
            </div>

            {/* Search Filter */}
            <div className="relative w-full md:w-72 shrink-0">
              <Search
                size={15}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none"
              />
              <input
                type="text"
                value={poolSearch}
                onChange={(e) => setPoolSearch(e.target.value)}
                placeholder="Search title, artist, or genre..."
                className="w-full rounded-xl bg-[#0B0B11]/85 border border-white/[0.09] pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#E5C158]/60 transition-colors"
              />
            </div>
          </div>

          {/* Interactive Genre Filter Buttons */}
          <div
            className="flex flex-wrap items-center gap-2"
            role="tablist"
            aria-label="Filter pool songs by genre"
          >
            {genreOptions.map((g) => {
              const isSelected = selectedGenre === g.name;
              return (
                <button
                  key={g.name}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setSelectedGenre(g.name)}
                  className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                    isSelected
                      ? "bg-[#E5C158] text-[#050507] border-[#E5C158] font-semibold"
                      : "bg-[#0B0B11]/70 text-zinc-300 border-white/[0.08] hover:border-white/[0.2] hover:text-white"
                  }`}
                >
                  <span>{g.name}</span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      isSelected ? "text-[#050507]/75" : "text-zinc-500"
                    }`}
                  >
                    {g.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Pool Track List (Read-Only) */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#0B0B11]/80 backdrop-blur-2xl overflow-hidden">
            {/* List Header */}
            <div className="px-5 sm:px-6 py-3.5 border-b border-white/[0.07] flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.16em] text-zinc-500">
              <span>
                Showing <span className="text-zinc-200 tabular-nums">{filteredPoolSongs.length}</span>{" "}
                {filteredPoolSongs.length === 1 ? "track" : "tracks"}
                {selectedGenre !== "All" ? ` · ${selectedGenre}` : ""}
              </span>
              <span className="inline-flex items-center gap-1.5 text-zinc-400">
                <Lock size={11} />
                Voting disabled on curb
              </span>
            </div>

            {poolLoading ? (
              <div className="py-16 text-center text-sm text-zinc-500">
                Loading pool catalog...
              </div>
            ) : poolError ? (
              <div className="py-16 px-6 text-center space-y-2">
                <p className="text-sm text-amber-300">
                  Unable to reach the Supabase song pool ({poolError}).
                </p>
              </div>
            ) : filteredPoolSongs.length === 0 ? (
              <div className="py-16 px-6 text-center space-y-3">
                <p className="text-sm text-zinc-400">
                  No tracks match your current genre or search filter.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedGenre("All");
                    setPoolSearch("");
                  }}
                  className="text-xs font-medium text-[#E5C158] hover:underline cursor-pointer"
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {filteredPoolSongs.map((song) => {
                  const isPreviewing = previewSongId === song.id;
                  const hasPreviewError = previewErrorId === song.id;
                  const genreName = normalizeGenre(song.genre);
                  const previewProgress = isPreviewing
                    ? Math.min(100, (previewElapsed / MAX_PREVIEW_SECONDS) * 100)
                    : 0;

                  return (
                    <div
                      key={song.id}
                      className={`px-5 sm:px-6 py-4 transition-colors ${
                        isPreviewing ? "bg-[#E5C158]/[0.05]" : "hover:bg-white/[0.02]"
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        {/* Track Identity */}
                        <div className="flex items-center gap-4 min-w-0">
                          <div className="w-12 h-12 rounded-lg overflow-hidden border border-white/[0.09] bg-[#07070B] shrink-0">
                            <SafeCoverArt
                              src={song.coverArtUrl}
                              alt={song.title}
                              className="w-full h-full"
                              iconSize={18}
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              <h4 className="text-sm sm:text-base font-medium text-white truncate">
                                {song.title}
                              </h4>
                            </div>
                            {/* Unboxed metadata (zero pills) */}
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-400">
                              <span className="truncate max-w-[180px] sm:max-w-xs">
                                {song.artistName || "Unknown Artist"}
                              </span>
                              <span className="text-zinc-600">·</span>
                              <span className="text-[#E5C158]/90">{genreName}</span>
                              {song.durationSec > 0 && (
                                <>
                                  <span className="text-zinc-600">·</span>
                                  <span className="font-mono tabular-nums text-zinc-500">
                                    {formatTime(song.durationSec)}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Read-only 10-Second Preview Control */}
                        <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                          {hasPreviewError && (
                            <span className="text-xs text-rose-400">
                              Audio unavailable
                            </span>
                          )}

                          <span className="hidden lg:inline text-[11px] font-mono uppercase tracking-wider text-zinc-500">
                            Preview Only
                          </span>

                          <button
                            type="button"
                            onClick={() => toggleSongPreview(song)}
                            disabled={!song.audioUrl}
                            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                              isPreviewing
                                ? "bg-[#E5C158] text-[#050507] font-semibold"
                                : "border border-white/[0.12] bg-white/[0.04] text-zinc-200 hover:border-[#E5C158]/60 hover:text-white"
                            }`}
                          >
                            {isPreviewing ? (
                              <>
                                <Square size={12} fill="currentColor" />
                                <span className="font-mono tabular-nums">
                                  {formatTime(previewElapsed)} / 0:10 · Stop
                                </span>
                              </>
                            ) : (
                              <>
                                <Play size={12} fill="currentColor" />
                                <span>Preview 10s</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Active 10-second preview progress bar */}
                      {isPreviewing && (
                        <div className="mt-3 h-1 w-full rounded-full bg-white/[0.07] overflow-hidden">
                          <div
                            className="h-full bg-[#E5C158] transition-all duration-100"
                            style={{ width: `${previewProgress}%` }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Section 3: Membership & Founding 100 Access */}
        <section
          id="membership"
          className="scroll-mt-24 rounded-2xl border border-white/[0.08] bg-[#0B0B11]/85 backdrop-blur-2xl p-6 sm:p-10"
        >
          <div className="grid lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            <div className="lg:col-span-7 space-y-6">
              <div>
                <p className="text-[11px] font-mono uppercase tracking-[0.22em] text-[#E5C158] mb-2">
                  Inside the Club
                </p>
                <h2
                  className="text-2xl sm:text-4xl font-semibold tracking-tight text-white"
                  style={{ fontFamily: "'Outfit', sans-serif", textWrap: "balance" }}
                >
                  Lifetime VIP for the Founding 100
                </h2>
                <p className="mt-3 text-sm sm:text-base text-zinc-400 leading-relaxed max-w-xl">
                  The Curb lets you listen and explore. Step inside to cast votes, steer the live queue, join member chat, and deploy genre-verified tracks to the pool.
                </p>
              </div>

              <div className="grid sm:grid-cols-2 gap-x-8 gap-y-4 pt-2 border-t border-white/[0.07] text-sm">
                <div className="pt-3">
                  <div className="font-medium text-white">Live Queue Voting</div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Vote in real-time matchups and rate active tracks.
                  </p>
                </div>
                <div className="pt-3">
                  <div className="font-medium text-white">Dance Floor & Booth</div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Full room chat, DJ booth telemetry, and stage visuals.
                  </p>
                </div>
                <div className="pt-2">
                  <div className="font-medium text-white">Submit Original Tracks</div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Load verified AI tracks into the rotation pool.
                  </p>
                </div>
                <div className="pt-2">
                  <div className="font-medium text-white">Zero Card Required</div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Verify your email among the first 100 to lock VIP status.
                  </p>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 space-y-4">
              <BillboardCounter variant="editorial" />

              <div className="flex flex-col sm:flex-row lg:flex-col gap-3">
                <button
                  type="button"
                  onClick={handleEnterClub}
                  className="w-full py-3.5 px-6 rounded-xl bg-[#E5C158] hover:bg-[#F0CF6B] text-[#050507] font-semibold text-sm tracking-[0.08em] uppercase transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  Enter the Club
                  <ChevronRight size={16} strokeWidth={2.2} />
                </button>
                <button
                  type="button"
                  onClick={handleSignIn}
                  className="w-full py-3 px-6 rounded-xl border border-white/[0.12] bg-white/[0.03] hover:bg-white/[0.07] text-zinc-200 font-medium text-xs tracking-[0.12em] uppercase transition-colors cursor-pointer"
                >
                  Member Sign In
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Editorial Footer */}
      <footer className="relative z-10 border-t border-white/[0.07] bg-[#050507]/80 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-500">
          <span>© {new Date().getFullYear()} Club Youniverse · clubyouniverse.itsyouonline.com</span>
          <span>24/7 Collaborative AI Radio · Preview Only on The Curb</span>
        </div>
      </footer>
    </div>
  );
};

function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export default Sidewalk;

/**
 * @file TheBox Component - The 2-song voting mechanism + Repopulate Vote (>= 1:00 left)
 */

import React, { useContext, useState, useEffect, useCallback, useRef } from "react";
import { RadioContext } from "../contexts/AudioPlayerContext";
import { supabase } from "../services/supabaseClient";
import { getBroadcastManager, type RepopulateVoteState } from "../services/globalBroadcastManager";
import type { Song } from "../types";
import {
  Info,
  Play,
  Square,
  Star,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Lock,
  Disc3,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

import { DEFAULT_POOL_SONGS } from "../data/defaultSongs";
import { incrementListenerStat } from "../src/utils/listenerLevel";

const MIN_REPOPULATE_SECONDS = 60;

function formatBoxCountdown(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "--:--";
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export const TheBox: React.FC = () => {
  const context = useContext(RadioContext);
  const { radioState = "POOL" } = context || {};
  const [candidates, setCandidates] = useState<Song[]>([]);
  const [votedId, setVotedId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [showStatsId, setShowStatsId] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [repopulateNotice, setRepopulateNotice] = useState<string | null>(null);
  const [localHasVotedRepopulate, setLocalHasVotedRepopulate] = useState(false);
  const [brokenCovers, setBrokenCovers] = useState<Record<string, boolean>>({});
  const [repopulateState, setRepopulateState] = useState<RepopulateVoteState>({
    roundKey: "",
    voteCount: 0,
    requiredVotes: 1,
    hasVoted: false,
    remainingSec: null,
    canRepopulate: false,
    isRepopulating: false,
  });

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const usingFallbackRef = useRef(false);
  const fallbackOffsetRef = useRef(0);
  const noticeTimerRef = useRef<number | null>(null);
  const guestVoterIdRef = useRef<string>(
    (() => {
      try {
        const existing = localStorage.getItem("club_youniverse_box_voter_id");
        if (existing) return existing;
        const created = `guest-${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem("club_youniverse_box_voter_id", created);
        return created;
      } catch {
        return `guest-${Math.random().toString(36).slice(2, 10)}`;
      }
    })(),
  );

  const voterId = context?.profile?.user_id || guestVoterIdRef.current;
  const voterName = context?.profile?.name || "Listener";

  const showTempNotice = useCallback((msg: string) => {
    setRepopulateNotice(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setRepopulateNotice(null);
    }, 4500);
  }, []);

  const stopPreviewAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
    }
    setPreviewId(null);
  }, []);

  // Preview Logic
  const handlePreview = (e: React.MouseEvent, song: Song) => {
    e.stopPropagation(); // Don't vote when clicking preview

    if (previewId === song.id) {
      stopPreviewAudio();
      return;
    }

    if (audioRef.current) {
      audioRef.current.pause();
    }

    const audio = new Audio(song.audioUrl);
    audio.volume = 0.5;
    audioRef.current = audio;
    setPreviewId(song.id);
    audio.play().catch(() => {
      setPreviewId(null);
    });

    // Auto-stop after 15 seconds
    setTimeout(() => {
      if (audioRef.current === audio) {
        audio.pause();
        setPreviewId(null);
      }
    }, 15000);
  };

  // Cleanup audio & timers on unmount
  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const fetchBox = useCallback(async () => {
    try {
      const { data } = await supabase
        .from("songs")
        .select("*")
        .eq("status", "in_box")
        .limit(2);

      if (data && data.length > 0) {
        usingFallbackRef.current = false;
        setCandidates(
          data.map((raw: any) => ({
            id: raw.id,
            title: raw.title,
            artistName: raw.artist_name,
            audioUrl: raw.audio_url,
            coverArtUrl: raw.cover_art_url,
            is_canvas: raw.is_canvas,
            upvotes: raw.upvotes || 0,
            status: raw.status,
            uploaderId: raw.uploader_id,
            source: raw.source,
            durationSec: raw.duration_sec,
            genre: raw.genre,
            stars: raw.stars,
            liveStarsSum: raw.live_stars_sum,
            liveStarsCount: raw.live_stars_count,
            isDsw: raw.is_dsw,
            boxRoundsSeen: raw.box_rounds_seen,
            boxRoundsLost: raw.box_rounds_lost,
            boxAppearanceCount: raw.box_appearance_count,
            playCount: raw.play_count,
            downvotes: raw.downvotes,
            lastPlayedAt: raw.last_played_at,
            createdAt: raw.created_at,
          })),
        );
      } else {
        usingFallbackRef.current = true;
        const len = DEFAULT_POOL_SONGS.length;
        const first = DEFAULT_POOL_SONGS[fallbackOffsetRef.current % len];
        const second = DEFAULT_POOL_SONGS[(fallbackOffsetRef.current + 1) % len];
        setCandidates([first, second].filter(Boolean));
      }
    } catch {
      usingFallbackRef.current = true;
      const len = DEFAULT_POOL_SONGS.length;
      const first = DEFAULT_POOL_SONGS[fallbackOffsetRef.current % len];
      const second = DEFAULT_POOL_SONGS[(fallbackOffsetRef.current + 1) % len];
      setCandidates([first, second].filter(Boolean));
    }
  }, []);

  useEffect(() => {
    fetchBox();
    const interval = setInterval(fetchBox, 5000);

    const channel = supabase
      .channel("box-updates")
      .on("postgres_changes", { event: "*", schema: "public", table: "songs" }, (payload) => {
        const newSong = payload.new as any;
        const oldSong = payload.old as any;
        if (newSong?.status === "in_box" || oldSong?.status === "in_box") {
          fetchBox();
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
      clearInterval(interval);
    };
  }, [radioState, fetchBox]);

  const roundKey =
    candidates.length === 2
      ? `voted_round_${[...candidates].map((c) => c.id).sort().join("_")}`
      : null;

  const repopulateRoundKey =
    candidates.length === 2
      ? `${context?.nowPlaying?.id || "live"}:${[...candidates].map((c) => c.id).sort().join("_")}`
      : null;

  useEffect(() => {
    if (roundKey) {
      const persistedVote = localStorage.getItem(roundKey);
      setVotedId(persistedVote);
    } else {
      setVotedId(null);
    }
  }, [roundKey]);

  useEffect(() => {
    if (repopulateRoundKey) {
      const persistedRepop = localStorage.getItem(`repopulate_vote_${repopulateRoundKey}`);
      setLocalHasVotedRepopulate(Boolean(persistedRepop));
    } else {
      setLocalHasVotedRepopulate(false);
    }
  }, [repopulateRoundKey]);

  // Sync live Repopulate vote state & remaining countdown
  useEffect(() => {
    const bm = getBroadcastManager();
    const syncState = () => {
      setRepopulateState(bm.getRepopulateVoteState(repopulateRoundKey, voterId));
    };

    syncState();
    const offVote = bm.on("repopulateVoteUpdated", syncState);
    const offRepopulated = bm.on("boxRepopulated", (payload: any) => {
      stopPreviewAudio();
      if (Array.isArray(payload?.newSongs) && payload.newSongs.length >= 2) {
        setCandidates(payload.newSongs.slice(0, 2));
      }
      void fetchBox();
      showTempNotice("Box repopulated with 2 new songs");
      syncState();
    });

    return () => {
      offVote();
      offRepopulated();
    };
  }, [repopulateRoundKey, voterId, context?.boxRemainingSec, fetchBox, stopPreviewAudio, showTempNotice]);

  const handleVote = async (songId: string) => {
    if (votedId || !roundKey) return;
    setVotedId(songId);
    localStorage.setItem(roundKey, songId);

    void incrementListenerStat(context?.profile, context?.setProfile, "votes_cast", 1);

    const votedSong = candidates.find((c) => c.id === songId);
    void getBroadcastManager().recordBoxSongVote({
      candidateIds: candidates.map((c) => c.id),
      songId,
      songTitle: votedSong?.title,
      voterId,
      voterName,
    });

    const { data: song } = await supabase.from("songs").select("upvotes").eq("id", songId).single();
    if (song) {
      await supabase.from("songs").update({ upvotes: (song.upvotes || 0) + 1 }).eq("id", songId);
    }
  };

  const remainingSec = context?.boxRemainingSec ?? repopulateState.remainingSec;
  const canRepopulateTimewise =
    remainingSec !== null && remainingSec >= MIN_REPOPULATE_SECONDS;
  const hasVotedRepopulate = repopulateState.hasVoted || localHasVotedRepopulate;

  const handleVoteRepopulate = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!repopulateRoundKey || candidates.length === 0) return;

    if (!canRepopulateTimewise) {
      showTempNotice("Locked: needs at least 1:00 left in current box");
      return;
    }

    if (hasVotedRepopulate || repopulateState.isRepopulating) return;

    const bm = getBroadcastManager();

    // Local fallback mode when Supabase pool has no DB rows
    if (usingFallbackRef.current) {
      const nextRemaining = bm.getBoxRemainingSeconds();
      if (nextRemaining === null || nextRemaining < MIN_REPOPULATE_SECONDS) {
        showTempNotice("Locked: needs at least 1:00 left in current box");
        return;
      }
      localStorage.setItem(`repopulate_vote_${repopulateRoundKey}`, "1");
      setLocalHasVotedRepopulate(true);
      void incrementListenerStat(context?.profile, context?.setProfile, "votes_cast", 1);
      stopPreviewAudio();
      fallbackOffsetRef.current =
        (fallbackOffsetRef.current + 2) % Math.max(2, DEFAULT_POOL_SONGS.length);
      await fetchBox();
      showTempNotice("Box repopulated with 2 new songs");
      return;
    }

    const result = await bm.castRepopulateVote({
      roundKey: repopulateRoundKey,
      candidateIds: candidates.map((c) => c.id),
      voterId,
      voterName,
    });

    setRepopulateState(result.state);

    if (result.accepted) {
      localStorage.setItem(`repopulate_vote_${repopulateRoundKey}`, "1");
      setLocalHasVotedRepopulate(true);
      void incrementListenerStat(context?.profile, context?.setProfile, "votes_cast", 1);

      if (result.state.voteCount < result.state.requiredVotes) {
        showTempNotice(
          `Repopulate vote recorded (${result.state.voteCount}/${result.state.requiredVotes})`,
        );
      }
    } else if (result.reason) {
      showTempNotice(result.reason);
    }
  };

  if (!context) return null;

  return (
    <div className="relative w-full">
      {/* 1. TRIGGER TAB (Always Visible at Sidebar Bottom) */}
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full py-1.5 flex flex-col items-center justify-center bg-black/40 hover:bg-black/60 border-t border-white/5 transition-all group relative z-10 rounded-xl"
      >
        <div className="flex items-center gap-2">
          <span className="hidden lg:inline-flex text-white/40 group-hover:text-white transition-colors">
            {isExpanded ? (
              <ChevronRight size={9} />
            ) : (
              <ChevronLeft size={9} className="group-hover:-translate-x-0.5 transition-transform" />
            )}
          </span>
          <span className="text-[7px] font-black uppercase tracking-[0.4em] text-white/30 group-hover:text-white transition-colors whitespace-nowrap">
            Voter Box
          </span>
          {remainingSec !== null && (
            <span
              className={`text-[8px] font-mono tabular-nums whitespace-nowrap ${
                canRepopulateTimewise ? "text-emerald-400/80" : "text-amber-400/75"
              }`}
            >
              · {formatBoxCountdown(remainingSec)}
            </span>
          )}
          <span className="lg:hidden text-white/40">
            {isExpanded ? (
              <ChevronDown size={8} />
            ) : (
              <ChevronUp size={8} className="group-hover:animate-bounce" />
            )}
          </span>
        </div>
      </button>

      {/* 2. SLIDING DRAWER (Slides out to the LEFT on desktop, clears chat input) */}
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ x: 56, opacity: 0, scale: 0.96 }}
            animate={{ x: 0, opacity: 1, scale: 1 }}
            exit={{ x: 56, opacity: 0, scale: 0.96 }}
            transition={{ type: "spring", damping: 24, stiffness: 280 }}
            className="absolute left-1 right-1 bottom-[calc(100%+6px)] lg:left-auto lg:right-[calc(100%+16px)] lg:bottom-0 lg:w-[min(760px,calc(100vw-460px))] p-2.5 bg-zinc-950/95 backdrop-blur-2xl border border-white/10 rounded-xl shadow-[0_20px_60px_rgba(0,0,0,0.9)] z-30 pointer-events-auto"
          >
            {/* Header Section */}
            <div className="flex items-center justify-between gap-2 mb-2 px-1 border-b border-white/5 pb-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[9px] font-black text-white/75 uppercase tracking-[0.22em] whitespace-nowrap">
                  Live Election
                </span>
                {remainingSec !== null && (
                  <span
                    className={`text-[10px] font-mono tabular-nums whitespace-nowrap ${
                      canRepopulateTimewise ? "text-emerald-400" : "text-amber-400"
                    }`}
                  >
                    · {formatBoxCountdown(remainingSec)} left
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleVoteRepopulate}
                  disabled={!canRepopulateTimewise || hasVotedRepopulate || repopulateState.isRepopulating}
                  title={
                    canRepopulateTimewise
                      ? "Vote to swap both contenders for 2 new songs from The Pool"
                      : "Repopulate locks when under 1:00 remains in the current box"
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[9px] font-semibold tracking-wide transition-all whitespace-nowrap shrink-0 ${
                    repopulateState.isRepopulating
                      ? "bg-purple-600/25 border-purple-400/50 text-purple-200 cursor-wait"
                      : !canRepopulateTimewise
                        ? "bg-zinc-900/70 border-white/10 text-zinc-500 cursor-not-allowed"
                        : hasVotedRepopulate
                          ? "bg-amber-500/15 border-amber-400/50 text-amber-300"
                          : "bg-white/5 hover:bg-purple-600/20 border-white/15 hover:border-purple-400/60 text-white/90 hover:text-white cursor-pointer"
                  }`}
                >
                  {canRepopulateTimewise ? (
                    <RefreshCw
                      size={10}
                      className={repopulateState.isRepopulating ? "animate-spin" : ""}
                    />
                  ) : (
                    <Lock size={10} />
                  )}
                  <span className="tabular-nums">
                    {repopulateState.isRepopulating
                      ? "Swapping..."
                      : !canRepopulateTimewise
                        ? "Locked <1:00"
                        : hasVotedRepopulate
                          ? `Repopulate ${repopulateState.voteCount}/${repopulateState.requiredVotes}`
                          : `Vote Repopulate ${repopulateState.voteCount}/${repopulateState.requiredVotes}`}
                  </span>
                </button>

                <button
                  onClick={() => setIsExpanded(false)}
                  className="text-white/40 hover:text-white transition-colors p-1 shrink-0"
                  aria-label="Close Voter Box"
                >
                  <ChevronRight size={12} className="hidden lg:block" />
                  <ChevronDown size={10} className="lg:hidden" />
                </button>
              </div>
            </div>

            {/* Voting Grid */}
            <div className="grid grid-cols-2 gap-2.5">
              {[0, 1].map((idx) => {
                const song = candidates[idx];
                if (!song)
                  return (
                    <div
                      key={`empty-${idx}`}
                      className="h-20 bg-zinc-900/40 border border-white/5 rounded-xl flex items-center justify-center"
                    >
                      <span className="text-[7px] font-black uppercase tracking-[0.2em] text-zinc-700 animate-pulse">
                        Syncing...
                      </span>
                    </div>
                  );

                const coverFailed = !song.coverArtUrl || brokenCovers[song.id];

                return (
                  <div
                    key={song.id}
                    onClick={() => handleVote(song.id)}
                    className={`group relative flex flex-col p-1 rounded-lg border transition-all duration-300 overflow-hidden cursor-pointer ${
                      votedId === song.id
                        ? "border-purple-600 bg-zinc-900 ring-1 ring-purple-500/50"
                        : "border-white/10 bg-zinc-950 hover:bg-zinc-900 hover:border-white/25"
                    }`}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        void handleVote(song.id);
                      }
                    }}
                  >
                    {/* Thumbnail Area */}
                    <div className="relative h-14 lg:h-20 rounded-md overflow-hidden mb-1 border border-white/5 shadow-inner bg-zinc-900">
                      {coverFailed ? (
                        <div className="w-full h-full flex items-center justify-center bg-linear-to-br from-zinc-900 via-zinc-950 to-purple-950/40 text-white/35">
                          <Disc3 size={20} />
                        </div>
                      ) : (
                        <img
                          src={song.coverArtUrl}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setBrokenCovers((prev) => ({ ...prev, [song.id]: true }))
                          }
                          className={`w-full h-full object-cover transition-all duration-700 ${
                            votedId && votedId !== song.id
                              ? "opacity-20 grayscale"
                              : "group-hover:scale-110"
                          }`}
                          alt={song.title}
                        />
                      )}

                      {/* Stars Overlay */}
                      <div className="absolute bottom-1 left-1">
                        <div className="px-1.5 py-0.5 rounded bg-black/70 backdrop-blur-md border border-white/10 flex items-center gap-1 shadow-lg">
                          <Star size={7} className="text-yellow-500 fill-yellow-500" />
                          <span className="text-[7px] font-bold text-white tabular-nums">
                            {song.stars?.toFixed(0) ?? 0}
                          </span>
                        </div>
                      </div>

                      {/* Status Label */}
                      <div
                        className={`absolute top-1 right-1 px-1.5 py-0.5 rounded backdrop-blur-md border transition-all flex items-center gap-1 ${
                          votedId === song.id
                            ? "bg-purple-600 border-purple-400"
                            : "bg-black/70 border-white/10"
                        }`}
                      >
                        <span className="text-[7px] font-bold uppercase tracking-wider text-white/95">
                          {votedId === song.id ? "Voted" : "Vote"}
                        </span>
                      </div>

                      {/* Preview Interaction Layer */}
                      <div className="absolute inset-0 bg-black/25 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => handlePreview(e, song)}
                          aria-label={previewId === song.id ? `Stop ${song.title}` : `Preview ${song.title}`}
                          className="p-1.5 rounded-full bg-white text-black hover:scale-110 active:scale-90 transition-all shadow-xl"
                        >
                          {previewId === song.id ? (
                            <Square size={8} fill="currentColor" />
                          ) : (
                            <Play size={8} fill="currentColor" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowStatsId(showStatsId === song.id ? null : song.id);
                          }}
                          onMouseEnter={() => setShowStatsId(song.id)}
                          onMouseLeave={() => setShowStatsId(null)}
                          aria-label={`Track stats for ${song.title}`}
                          className="p-1.5 rounded-full bg-zinc-950/80 text-white border border-white/10 hover:border-purple-500/50"
                        >
                          <Info size={8} />
                        </button>
                      </div>

                      {/* Stats Panel */}
                      <AnimatePresence>
                        {showStatsId === song.id && (
                          <motion.div
                            initial={{ opacity: 0, x: -10 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: -10 }}
                            className="absolute inset-0 z-30 bg-zinc-950/95 backdrop-blur-xl p-2 flex flex-col justify-center border border-purple-500/30 rounded-lg"
                          >
                            <div className="space-y-1">
                              <div className="flex justify-between border-b border-white/5 pb-0.5">
                                <span className="text-[6px] text-zinc-400 uppercase tracking-tight">
                                  Plays
                                </span>
                                <span className="text-[7px] text-white font-bold tabular-nums">
                                  {song.playCount || 0}
                                </span>
                              </div>
                              <div className="flex justify-between border-b border-white/5 pb-0.5">
                                <span className="text-[6px] text-zinc-400 uppercase tracking-tight">
                                  Seen
                                </span>
                                <span className="text-[7px] text-white font-bold tabular-nums">
                                  {song.boxAppearanceCount || 0}
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span className="text-[6px] text-zinc-400 uppercase tracking-tight">
                                  Strikes
                                </span>
                                <span
                                  className={`text-[7px] font-bold tabular-nums ${
                                    song.boxRoundsLost > 0 ? "text-red-400" : "text-zinc-400"
                                  }`}
                                >
                                  {song.boxRoundsLost || 0}/3
                                </span>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>

                    {/* Song Info Section */}
                    <div className="px-1 pb-1">
                      <h4
                        className={`text-[10px] font-bold leading-tight truncate uppercase transition-colors ${
                          votedId === song.id ? "text-purple-300" : "text-white"
                        }`}
                      >
                        {song.title}
                      </h4>
                      <p className="text-zinc-400 text-[8px] font-medium truncate uppercase tracking-tight">
                        {song.artistName}
                        {song.genre ? ` · ${song.genre}` : ""}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Footer Rule & Status Strip */}
            <div className="mt-2 pt-1.5 px-1 border-t border-white/5 flex items-center justify-between gap-2 text-[9px]">
              <span
                className={`truncate ${
                  repopulateNotice
                    ? "text-purple-300 font-medium"
                    : canRepopulateTimewise
                      ? "text-zinc-400"
                      : "text-amber-400/80"
                }`}
              >
                {repopulateNotice
                  ? repopulateNotice
                  : canRepopulateTimewise
                    ? "Vote Repopulate swaps both tracks for 2 new songs (requires ≥ 1:00 left)"
                    : "Repopulate locked with less than 1:00 left in current box"}
              </span>
              {remainingSec !== null && (
                <span className="font-mono tabular-nums text-zinc-400 shrink-0">
                  {formatBoxCountdown(remainingSec)}
                </span>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

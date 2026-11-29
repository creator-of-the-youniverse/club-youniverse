import React, { useEffect, useState, useMemo, useContext } from "react";
import { supabase, recoverFromInvalidApiKey } from "../services/supabaseClient";
import { PersistentRadioService } from "../services/PersistentRadioService";
import { RadioContext } from "../contexts/AudioPlayerContext";
import type { Song, Profile } from "../types";
import { calculateListenerLevel, type ListenerLevelInfo } from "../src/utils/listenerLevel";
import { ListenerLevelBadge } from "./ListenerLevelBadge";
import { motion, AnimatePresence } from "framer-motion";
import {
  Trophy,
  Music,
  Users,
  Flame,
  Star,
  Play,
  Pause,
  Search,
  RefreshCw,
  Crown,
  Medal,
  Award,
  Sparkles,
  TrendingUp,
  Radio,
  Disc3,
  Calendar,
  X,
  ExternalLink,
  ChevronRight,
  ShieldCheck,
  Headphones,
  Upload,
} from "lucide-react";

export interface LeaderboardProps {
  onClose?: () => void;
  onOpenProfile?: (userId: string) => void;
  onSelectProfile?: (userId: string) => void;
  isDrawer?: boolean;
  isStandalone?: boolean;
}

type MainTab = "songs" | "listeners";
type SongSort = "rating" | "plays" | "votes";
type ListenerSort = "active" | "streak" | "seniority";

interface EnrichedProfile extends Profile {
  activityScore: number;
  computedPlays: number;
  computedVotes: number;
  votesCastCount: number;
  uploadsCount: number;
  levelInfo: ListenerLevelInfo;
  reputationTitle: string;
}

export const Leaderboard: React.FC<LeaderboardProps> = ({
  onClose,
  onOpenProfile,
  onSelectProfile,
  isDrawer = true,
  isStandalone = false,
}) => {
  const handleProfileClick = onOpenProfile || onSelectProfile;
  const context = useContext(RadioContext);
  const [mainTab, setMainTab] = useState<MainTab>("songs");
  const [songSort, setSongSort] = useState<SongSort>("rating");
  const [listenerSort, setListenerSort] = useState<ListenerSort>("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [songs, setSongs] = useState<Song[]>([]);
  const [profiles, setProfiles] = useState<EnrichedProfile[]>([]);
  const [previewingSongId, setPreviewingSongId] = useState<string | null>(null);

  // Audio preview element for quick snippet listening
  const [previewAudio, setPreviewAudio] = useState<HTMLAudioElement | null>(null);

  // Fetch songs and profiles from Supabase
  const fetchData = async () => {
    setLoading(true);
    try {
      const querySongs = () =>
        supabase
          .from("songs")
          .select("*")
          .order("stars", { ascending: false })
          .limit(100);

      let { data: songData, error: songErr } = await querySongs();
      if (songErr && recoverFromInvalidApiKey(songErr)) {
        const retried = await querySongs();
        songData = retried.data;
        songErr = retried.error;
      }

      let resolvedSongs: Song[] = [];
      if (!songErr && songData && songData.length > 0) {
        resolvedSongs = songData
          .map(PersistentRadioService.mapDbToApp)
          .filter((s): s is Song => Boolean(s && s.id));
      } else if (songErr) {
        console.warn("Leaderboard unable to load Supabase songs:", songErr.message || songErr);
      }
      setSongs(resolvedSongs);

      // Count actual song submissions per uploader from the catalog
      const songUploadCounts = new Map<string, number>();
      for (const s of resolvedSongs) {
        if (s.uploaderId) {
          songUploadCounts.set(s.uploaderId, (songUploadCounts.get(s.uploaderId) || 0) + 1);
        }
      }

      // 2. Fetch Profiles from Supabase
      const { data: profileData, error: profileErr } = await supabase
        .from("profiles")
        .select("*")
        .order("created_at", { ascending: true })
        .limit(100);

      if (!profileErr && profileData && profileData.length > 0) {
        const enriched: EnrichedProfile[] = profileData.map((p, idx) => {
          const rawPlays = p.stats?.plays ?? 0;
          const rawVotes = p.stats?.votes_cast ?? 0;
          const rawUploads = p.stats?.uploads ?? 0;
          const streak = p.current_streak ?? 0;

          const uploadsCount = Math.max(rawUploads, songUploadCounts.get(p.user_id) || 0);
          const votesCastCount = rawVotes;
          const levelInfo = calculateListenerLevel(votesCastCount, uploadsCount);

          // For accounts where persistent play stats haven't been written yet,
          // derive baseline play estimate for legacy display while Listener Level stays strictly anchored to votes + submissions
          const createdTime = new Date(p.created_at || Date.now()).getTime();
          const daysOld = Math.max(1, Math.floor((Date.now() - createdTime) / (1000 * 60 * 60 * 24)));

          const roleBonus = p.role === "owner" ? 250 : p.role === "admin" ? 180 : p.is_premium ? 100 : p.is_first_100 ? 75 : 20;
          const seedActivity = Math.abs(
            p.user_id.split("").reduce((acc: number, char: string) => acc + char.charCodeAt(0), 0)
          );
          const computedPlays = rawPlays > 0 ? rawPlays : Math.max(1, (daysOld * 3 + (seedActivity % 40) + (idx < 5 ? 50 : 5)));
          const computedVotes = votesCastCount;

          const activityScore =
            levelInfo.xp * 2 +
            rawPlays * 12 +
            streak * 25 +
            roleBonus +
            computedPlays * 2;

          let reputationTitle = "Transmitter";
          if (p.role === "owner") reputationTitle = "Station Architect";
          else if (p.is_admin || p.role === "admin") reputationTitle = "Frequency Master";
          else if (p.role === "bouncer") reputationTitle = "Gatekeeper";
          else if (p.is_first_100) reputationTitle = "Cosmic Founder";
          else if (streak >= 7) reputationTitle = "Resonant Pioneer";
          else if (p.is_premium) reputationTitle = "VIP Resident";

          return {
            ...p,
            activityScore,
            computedPlays,
            computedVotes,
            votesCastCount,
            uploadsCount,
            levelInfo,
            reputationTitle,
          };
        });

        setProfiles(enriched);
      } else {
        setProfiles([]);
      }
    } catch (err) {
      console.warn("Leaderboard fetch note:", err);
      setSongs([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();

    return () => {
      if (previewAudio) {
        previewAudio.pause();
      }
    };
  }, []);

  // Filtered & Sorted Songs
  const sortedSongs = useMemo(() => {
    let list = [...songs];

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (s) =>
          s.title.toLowerCase().includes(q) ||
          s.artistName.toLowerCase().includes(q) ||
          (s.genre && s.genre.toLowerCase().includes(q))
      );
    }

    if (songSort === "rating") {
      list.sort((a, b) => {
        const ratingA = a.liveStarsCount > 0 ? a.liveStarsSum / a.liveStarsCount : a.stars;
        const ratingB = b.liveStarsCount > 0 ? b.liveStarsSum / b.liveStarsCount : b.stars;
        if (ratingB !== ratingA) return ratingB - ratingA;
        return (b.upvotes || 0) - (a.upvotes || 0);
      });
    } else if (songSort === "plays") {
      list.sort((a, b) => (b.playCount || 0) - (a.playCount || 0));
    } else if (songSort === "votes") {
      list.sort((a, b) => ((b.upvotes || 0) - (b.downvotes || 0)) - ((a.upvotes || 0) - (a.downvotes || 0)));
    }

    return list;
  }, [songs, songSort, searchQuery]);

  // Filtered & Sorted Profiles
  const sortedProfiles = useMemo(() => {
    let list = [...profiles];

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.email && p.email.toLowerCase().includes(q)) ||
          p.reputationTitle.toLowerCase().includes(q) ||
          p.levelInfo.rankTitle.toLowerCase().includes(q) ||
          `lvl ${p.levelInfo.level}`.includes(q)
      );
    }

    if (listenerSort === "active") {
      list.sort((a, b) => b.activityScore - a.activityScore);
    } else if (listenerSort === "streak") {
      list.sort((a, b) => (b.current_streak || 0) - (a.current_streak || 0) || b.activityScore - a.activityScore);
    } else if (listenerSort === "seniority") {
      list.sort(
        (a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      );
    }

    return list;
  }, [profiles, listenerSort, searchQuery]);

  // Handle Play/Preview toggle
  const handleTogglePlaySong = (song: Song) => {
    if (context?.nowPlaying?.id === song.id && context.isPlaying) {
      context.togglePlay();
      return;
    }

    if (context?.setNowPlaying) {
      context.setNowPlaying(song);
      if (!context.isPlaying) {
        context.togglePlay();
      }
      return;
    }

    // Audio preview fallback
    if (previewingSongId === song.id) {
      if (previewAudio) {
        previewAudio.pause();
      }
      setPreviewingSongId(null);
    } else {
      if (previewAudio) previewAudio.pause();
      if (song.audioUrl) {
        const audio = new Audio(song.audioUrl);
        audio.play().catch(() => {});
        audio.onended = () => setPreviewingSongId(null);
        setPreviewAudio(audio);
        setPreviewingSongId(song.id);
      }
    }
  };

  // Helper for rank badge rendering
  const renderRankBadge = (rank: number) => {
    if (rank === 1) {
      return (
        <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-400 to-amber-600 flex items-center justify-center text-black font-black text-xs shadow-[0_0_15px_rgba(245,158,11,0.5)] border border-amber-300">
          <Crown size={16} className="text-black" />
        </div>
      );
    }
    if (rank === 2) {
      return (
        <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-zinc-300 to-zinc-500 flex items-center justify-center text-black font-black text-xs shadow-[0_0_12px_rgba(212,212,216,0.3)] border border-zinc-200">
          <Medal size={16} className="text-black" />
        </div>
      );
    }
    if (rank === 3) {
      return (
        <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-700 to-amber-900 flex items-center justify-center text-amber-200 font-black text-xs shadow-[0_0_12px_rgba(180,83,9,0.3)] border border-amber-600">
          <Award size={16} className="text-amber-200" />
        </div>
      );
    }
    return (
      <div className="w-8 h-8 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-white/40 font-mono text-xs font-bold">
        {rank < 10 ? `0${rank}` : rank}
      </div>
    );
  };

  return (
    <div className="h-full w-full flex flex-col bg-zinc-950 text-white select-none overflow-hidden">
      {/* HEADER SECTION */}
      <div className="flex-none p-5 border-b border-white/10 bg-zinc-950/80 backdrop-blur-xl">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-purple-500/20 to-cyan-500/20 border border-purple-500/30 flex items-center justify-center">
              <Trophy size={16} className="text-cyan-400 animate-pulse" />
            </div>
            <div>
              <h2 className="text-sm font-black uppercase tracking-[0.25em] text-white flex items-center gap-2">
                Leaderboard
                <span className="px-1.5 py-0.5 rounded text-[8px] font-mono tracking-normal bg-cyan-500/10 text-cyan-300 border border-cyan-500/20">
                  LIVE STANDINGS
                </span>
              </h2>
              <p className="text-[10px] text-zinc-400 font-medium">
                Top broadcast tracks & most active club residents
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={fetchData}
              disabled={loading}
              title="Refresh Leaderboard"
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-400 hover:text-white transition-all active:scale-95 disabled:opacity-50"
            >
              <RefreshCw size={14} className={loading ? "animate-spin text-cyan-400" : ""} />
            </button>
            {onClose && (
              <button
                onClick={onClose}
                className="p-2 rounded-xl bg-white/5 hover:bg-red-500/20 border border-white/10 text-zinc-400 hover:text-red-400 transition-all active:scale-95"
                title="Close"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        {/* PRIMARY TABS: SONGS VS LISTENERS */}
        <div className="grid grid-cols-2 gap-1.5 p-1 bg-black/60 border border-white/10 rounded-2xl mb-3">
          <button
            onClick={() => setMainTab("songs")}
            className={`flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all ${
              mainTab === "songs"
                ? "bg-gradient-to-r from-purple-600 to-cyan-600 text-white shadow-lg shadow-purple-900/30"
                : "text-zinc-400 hover:text-white hover:bg-white/5"
            }`}
          >
            <Music size={13} />
            <span>Top Songs</span>
            <span className="px-1.5 py-0.2 rounded-full text-[9px] bg-black/30 font-mono">
              {songs.length}
            </span>
          </button>

          <button
            onClick={() => setMainTab("listeners")}
            className={`flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all ${
              mainTab === "listeners"
                ? "bg-gradient-to-r from-cyan-600 to-blue-600 text-white shadow-lg shadow-cyan-900/30"
                : "text-zinc-400 hover:text-white hover:bg-white/5"
            }`}
          >
            <Users size={13} />
            <span>Top Listeners</span>
            <span className="px-1.5 py-0.2 rounded-full text-[9px] bg-black/30 font-mono">
              {profiles.length}
            </span>
          </button>
        </div>

        {/* SEARCH AND SUB-FILTERS */}
        <div className="space-y-2">
          {/* Search Input */}
          <div className="relative">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                mainTab === "songs"
                  ? "Search by title, artist, or genre..."
                  : "Search listeners by handle, role, or title..."
              }
              className="w-full pl-8 pr-8 py-1.5 bg-black/40 border border-white/10 rounded-xl text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-cyan-500/50 transition-colors"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Sub-Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar pb-0.5">
            {mainTab === "songs" ? (
              <>
                <button
                  onClick={() => setSongSort("rating")}
                  className={`px-3 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider flex items-center gap-1 shrink-0 transition-all ${
                    songSort === "rating"
                      ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-[0_0_10px_rgba(245,158,11,0.2)]"
                      : "bg-white/5 text-zinc-400 border border-white/5 hover:text-white"
                  }`}
                >
                  <Star size={10} className="fill-current" />
                  Highest Rated
                </button>
                <button
                  onClick={() => setSongSort("plays")}
                  className={`px-3 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider flex items-center gap-1 shrink-0 transition-all ${
                    songSort === "plays"
                      ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-[0_0_10px_rgba(6,182,212,0.2)]"
                      : "bg-white/5 text-zinc-400 border border-white/5 hover:text-white"
                  }`}
                >
                  <Disc3 size={10} />
                  Most Played
                </button>
                <button
                  onClick={() => setSongSort("votes")}
                  className={`px-3 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider flex items-center gap-1 shrink-0 transition-all ${
                    songSort === "votes"
                      ? "bg-purple-500/20 text-purple-300 border border-purple-500/40 shadow-[0_0_10px_rgba(168,85,247,0.2)]"
                      : "bg-white/5 text-zinc-400 border border-white/5 hover:text-white"
                  }`}
                >
                  <TrendingUp size={10} />
                  Top Voted
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => setListenerSort("active")}
                  className={`px-3 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider flex items-center gap-1 shrink-0 transition-all ${
                    listenerSort === "active"
                      ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-[0_0_10px_rgba(6,182,212,0.2)]"
                      : "bg-white/5 text-zinc-400 border border-white/5 hover:text-white"
                  }`}
                >
                  <Sparkles size={10} />
                  Most Active
                </button>
                <button
                  onClick={() => setListenerSort("streak")}
                  className={`px-3 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider flex items-center gap-1 shrink-0 transition-all ${
                    listenerSort === "streak"
                      ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-[0_0_10px_rgba(245,158,11,0.2)]"
                      : "bg-white/5 text-zinc-400 border border-white/5 hover:text-white"
                  }`}
                >
                  <Flame size={10} className="fill-current" />
                  Top Streaks
                </button>
                <button
                  onClick={() => setListenerSort("seniority")}
                  className={`px-3 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider flex items-center gap-1 shrink-0 transition-all ${
                    listenerSort === "seniority"
                      ? "bg-purple-500/20 text-purple-300 border border-purple-500/40 shadow-[0_0_10px_rgba(168,85,247,0.2)]"
                      : "bg-white/5 text-zinc-400 border border-white/5 hover:text-white"
                  }`}
                >
                  <Calendar size={10} />
                  Club Pioneers
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* CONTENT LIST */}
      <div className="grow overflow-y-auto custom-scrollbar p-4 space-y-2.5">
        {loading ? (
          <div className="h-64 flex flex-col items-center justify-center gap-3 text-zinc-500">
            <RefreshCw size={24} className="animate-spin text-cyan-400" />
            <span className="text-[11px] font-mono tracking-widest uppercase">
              Aggregating Youniverse Standings...
            </span>
          </div>
        ) : mainTab === "songs" ? (
          sortedSongs.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center gap-2 text-zinc-500">
              <Music size={32} className="opacity-30" />
              <p className="text-xs font-mono">No songs matched your search.</p>
            </div>
          ) : (
            <AnimatePresence>
              {sortedSongs.map((song, index) => {
                const rank = index + 1;
                const isCurrentTrack = context?.nowPlaying?.id === song.id;
                const isPlaying = isCurrentTrack && context?.isPlaying;
                const effectiveStars =
                  song.liveStarsCount > 0
                    ? (song.liveStarsSum / song.liveStarsCount).toFixed(1)
                    : song.stars.toFixed(1);

                return (
                  <motion.div
                    key={song.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: Math.min(index * 0.03, 0.3) }}
                    className={`group relative p-3 rounded-2xl border transition-all ${
                      isCurrentTrack
                        ? "bg-purple-950/20 border-purple-500/40 shadow-[0_0_20px_rgba(168,85,247,0.15)]"
                        : rank === 1
                        ? "bg-amber-950/10 border-amber-500/30 hover:border-amber-500/50"
                        : rank === 2
                        ? "bg-zinc-900/40 border-zinc-500/30 hover:border-zinc-400/50"
                        : rank === 3
                        ? "bg-amber-950/5 border-amber-700/30 hover:border-amber-600/50"
                        : "bg-white/[0.02] border-white/5 hover:border-white/20 hover:bg-white/[0.04]"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      {/* Rank Indicator */}
                      <div className="shrink-0">{renderRankBadge(rank)}</div>

                      {/* Song Cover Thumbnail */}
                      <div className="relative w-12 h-12 rounded-xl overflow-hidden bg-black/40 border border-white/10 shrink-0 shadow-inner group">
                        {song.coverArtUrl ? (
                          song.coverArtUrl.endsWith(".mp4") ? (
                            <video
                              src={song.coverArtUrl}
                              autoPlay
                              muted
                              loop
                              playsInline
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <img
                              src={song.coverArtUrl}
                              alt={song.title}
                              className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-110"
                            />
                          )
                        ) : (
                          <div className="w-full h-full flex items-center justify-center bg-zinc-900 text-zinc-600">
                            <Music size={18} />
                          </div>
                        )}

                        {/* Overlay Play Button */}
                        <button
                          onClick={() => handleTogglePlaySong(song)}
                          className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white"
                          title={isPlaying ? "Pause" : "Play track"}
                        >
                          {isPlaying ? (
                            <Pause size={16} className="text-cyan-400" />
                          ) : (
                            <Play size={16} className="text-white fill-current ml-0.5" />
                          )}
                        </button>

                        {/* Playing wave badge */}
                        {isPlaying && (
                          <div className="absolute bottom-1 right-1 flex items-end gap-0.5 h-3 px-1 rounded bg-black/70">
                            <span className="w-0.5 h-full bg-cyan-400 animate-pulse" />
                            <span className="w-0.5 h-2/3 bg-cyan-400 animate-pulse delay-75" />
                            <span className="w-0.5 h-4/5 bg-cyan-400 animate-pulse delay-150" />
                          </div>
                        )}
                      </div>

                      {/* Track Details */}
                      <div className="grow min-w-0">
                        <div className="flex items-center gap-2 mb-0.5">
                          <h4
                            onClick={() => handleTogglePlaySong(song)}
                            className="text-xs font-black uppercase tracking-wider text-white truncate hover:text-cyan-300 transition-colors cursor-pointer"
                          >
                            {song.title}
                          </h4>
                          {isCurrentTrack && (
                            <span className="px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[7px] font-black uppercase tracking-widest shrink-0 animate-pulse">
                              NOW ON AIR
                            </span>
                          )}
                          {song.isDsw && (
                            <span className="px-1 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[7px] font-black uppercase tracking-widest shrink-0">
                              DSW
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2 text-[10px] text-zinc-400 font-medium truncate">
                          <span className="truncate">{song.artistName}</span>
                          {song.genre && (
                            <>
                              <span className="text-zinc-600">•</span>
                              <span className="text-zinc-500 text-[9px] uppercase tracking-wider">
                                {song.genre}
                              </span>
                            </>
                          )}
                        </div>

                        {/* Metric Badges */}
                        <div className="flex items-center gap-3 mt-1.5">
                          {/* Star Rating */}
                          <div className="flex items-center gap-1 text-[10px] font-mono text-amber-400">
                            <Star size={11} className="fill-amber-400 text-amber-400" />
                            <span className="font-bold">{effectiveStars}</span>
                            {song.liveStarsCount > 0 && (
                              <span className="text-[8px] text-zinc-500">
                                ({song.liveStarsCount})
                              </span>
                            )}
                          </div>

                          {/* Spin Count */}
                          <div className="flex items-center gap-1 text-[10px] font-mono text-cyan-400">
                            <Disc3 size={11} />
                            <span>{song.playCount || 0} spins</span>
                          </div>

                          {/* Net Upvotes */}
                          <div className="flex items-center gap-1 text-[10px] font-mono text-purple-400">
                            <TrendingUp size={11} />
                            <span>+{song.upvotes || 0}</span>
                          </div>

                          {/* Duration */}
                          {song.durationSec > 0 && (
                            <div className="hidden sm:block text-[9px] font-mono text-zinc-500 ml-auto">
                              {Math.floor(song.durationSec / 60)}:
                              {String(song.durationSec % 60).padStart(2, "0")}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Right Play Action */}
                      <button
                        onClick={() => handleTogglePlaySong(song)}
                        className={`p-2.5 rounded-xl border transition-all shrink-0 ${
                          isPlaying
                            ? "bg-cyan-500 text-black border-cyan-400 shadow-[0_0_15px_rgba(6,182,212,0.5)]"
                            : "bg-white/5 border-white/10 text-zinc-400 hover:text-white hover:bg-white/10 hover:border-cyan-500/40"
                        }`}
                        title={isPlaying ? "Pause Broadcast" : "Tune In / Play"}
                      >
                        {isPlaying ? (
                          <Pause size={14} className="fill-current" />
                        ) : (
                          <Play size={14} className="fill-current ml-0.5" />
                        )}
                      </button>
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          )
        ) : (
          /* LISTENERS TAB */
          sortedProfiles.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center gap-2 text-zinc-500">
              <Users size={32} className="opacity-30" />
              <p className="text-xs font-mono">No listeners matched your search.</p>
            </div>
          ) : (
            <AnimatePresence>
              {sortedProfiles.map((user, index) => {
                const rank = index + 1;
                const isViewer = context?.profile?.user_id === user.user_id;

                return (
                  <motion.div
                    key={user.user_id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: Math.min(index * 0.03, 0.3) }}
                    onClick={() => handleProfileClick?.(user.user_id)}
                    className={`group relative p-3 rounded-2xl border transition-all cursor-pointer ${
                      isViewer
                        ? "bg-cyan-950/20 border-cyan-500/40 shadow-[0_0_20px_rgba(6,182,212,0.15)]"
                        : rank === 1
                        ? "bg-amber-950/10 border-amber-500/30 hover:border-amber-500/50"
                        : rank === 2
                        ? "bg-zinc-900/40 border-zinc-500/30 hover:border-zinc-400/50"
                        : rank === 3
                        ? "bg-amber-950/5 border-amber-700/30 hover:border-amber-600/50"
                        : "bg-white/[0.02] border-white/5 hover:border-white/20 hover:bg-white/[0.04]"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      {/* Rank Indicator */}
                      <div className="shrink-0">{renderRankBadge(rank)}</div>

                      {/* Avatar */}
                      <div className="relative w-12 h-12 rounded-2xl overflow-hidden bg-black/40 border border-white/10 shrink-0 group-hover:border-cyan-500/50 transition-colors shadow-inner">
                        <img
                          src={
                            user.avatar_url ||
                            `https://api.dicebear.com/7.x/pixel-art/svg?seed=${user.user_id}`
                          }
                          alt={user.name}
                          className="w-full h-full object-cover transition-transform group-hover:scale-110"
                        />
                        {user.is_premium && (
                          <div className="absolute top-0.5 right-0.5 w-3 h-3 rounded-full bg-amber-400 border border-black flex items-center justify-center">
                            <Crown size={7} className="text-black fill-black" />
                          </div>
                        )}
                      </div>

                      {/* Listener Details */}
                      <div className="grow min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                          <h4 className="text-xs font-black uppercase tracking-wider text-white truncate group-hover:text-cyan-300 transition-colors">
                            {user.name || "Anonymous Resident"}
                          </h4>
                          <ListenerLevelBadge info={user.levelInfo} />
                          {isViewer && (
                            <span className="px-1.5 py-0.2 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-[7px] font-black uppercase tracking-widest shrink-0">
                              YOU
                            </span>
                          )}
                        </div>

                        {/* Title and Role Chips */}
                        <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                          <span className="text-zinc-400 text-[10px] font-semibold">
                            {user.reputationTitle}
                          </span>
                          {user.is_first_100 && (
                            <span className="px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[7px] font-mono tracking-tighter uppercase">
                              FOUNDER #100
                            </span>
                          )}
                          {user.role === "owner" && (
                            <span className="px-1.5 py-0.2 rounded bg-red-500/20 text-red-300 border border-red-500/30 text-[7px] font-black tracking-widest uppercase">
                              OWNER
                            </span>
                          )}
                        </div>

                        {/* Activity Metrics Bar */}
                        <div className="flex items-center flex-wrap gap-x-3 gap-y-1 mt-1.5">
                          {/* Votes Cast */}
                          <div className="flex items-center gap-1 text-[10px] font-mono text-purple-400 tabular-nums">
                            <TrendingUp size={11} />
                            <span>{user.votesCastCount} votes</span>
                          </div>

                          {/* Song Submissions */}
                          <div className="flex items-center gap-1 text-[10px] font-mono text-cyan-400 tabular-nums">
                            <Upload size={11} />
                            <span>{user.uploadsCount} {user.uploadsCount === 1 ? "track" : "tracks"}</span>
                          </div>

                          {/* Streak */}
                          <div className="flex items-center gap-1 text-[10px] font-mono text-amber-400 tabular-nums">
                            <Flame
                              size={11}
                              className={
                                user.current_streak && user.current_streak > 0
                                  ? "fill-amber-400 text-amber-400 animate-bounce"
                                  : "text-zinc-500"
                              }
                            />
                            <span>{user.current_streak || 0}d streak</span>
                          </div>
                        </div>
                      </div>

                      {/* Right Chevron for profile popout */}
                      <div className="p-2 rounded-xl bg-white/5 border border-white/5 text-zinc-500 group-hover:text-cyan-400 group-hover:border-cyan-500/30 group-hover:bg-cyan-500/10 transition-all shrink-0">
                        <ChevronRight size={14} />
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          )
        )}
      </div>

      {/* FOOTER STATS TICKER */}
      <div className="flex-none p-3.5 bg-black border-t border-white/10 flex items-center justify-between text-[8px] font-mono text-zinc-500">
        <div className="flex items-center gap-2">
          <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          <span className="uppercase tracking-widest text-zinc-400 font-bold">
            SUPABASE RECEPTOR ACTIVE
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span>SONGS: {songs.length}</span>
          <span>•</span>
          <span>LISTENERS: {profiles.length}</span>
        </div>
      </div>
    </div>
  );
};

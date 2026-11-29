/**
 * @file NowPlay Component - Live playback bar, 1-10 star voting interface, and station volume HUD.
 */

import React, { useContext, useEffect, useRef, useState } from 'react';
import { RadioContext } from '../contexts/AudioPlayerContext';
import { motion } from 'framer-motion';
import {
    Heart,
    Activity,
    Star,
    Disc3
} from 'lucide-react';
import { SongCardPopOut } from './SongCardPopOut';
import { VolumeControl } from './VolumeControl';
import {
    fetchUserFavoriteIds,
    getImmediateFavoriteIds,
    toggleFavoriteTrack,
} from '../src/utils/favorites';

export const NowPlay: React.FC = () => {
    const context = useContext(RadioContext);
    const [favoriteIds, setFavoriteIds] = useState<Set<string>>(() =>
        getImmediateFavoriteIds(context?.profile),
    );
    const [isFavorited, setIsFavorited] = useState(false);
    const [isTogglingFavorite, setIsTogglingFavorite] = useState(false);
    const [showPopOut, setShowPopOut] = useState(false);
    const [coverFailedForId, setCoverFailedForId] = useState<string | null>(null);
    const [hoveredStar, setHoveredStar] = useState<number | null>(null);
    const [voteConfirmedRating, setVoteConfirmedRating] = useState<number | null>(null);
    const confirmTimerRef = useRef<number | null>(null);

    const profileUserId = context?.profile?.user_id;
    const profileFavoriteIdsKey = Array.isArray(
        context?.profile?.stats?.favorite_song_ids,
    )
        ? context.profile.stats.favorite_song_ids.join(',')
        : '';
    const currentSongId = context?.nowPlaying?.id;

    useEffect(() => {
        setHoveredStar(null);
        setVoteConfirmedRating(null);
        if (confirmTimerRef.current) {
            window.clearTimeout(confirmTimerRef.current);
            confirmTimerRef.current = null;
        }
    }, [currentSongId]);

    useEffect(() => {
        let active = true;
        const immediateIds = getImmediateFavoriteIds(context?.profile);
        setFavoriteIds(immediateIds);
        setIsFavorited(currentSongId ? immediateIds.has(currentSongId) : false);

        fetchUserFavoriteIds(context?.profile).then((resolvedIds) => {
            if (!active) return;
            setFavoriteIds(resolvedIds);
            setIsFavorited(currentSongId ? resolvedIds.has(currentSongId) : false);
        });

        return () => {
            active = false;
        };
    }, [currentSongId, profileUserId, profileFavoriteIdsKey]);

    useEffect(() => {
        return () => {
            if (confirmTimerRef.current) {
                window.clearTimeout(confirmTimerRef.current);
            }
        };
    }, []);

    if (!context) return null;

    const { nowPlaying, liveRating, castVote, profile, setProfile } = context;

    const handleVote = (stars: number) => {
        castVote(stars);
        setVoteConfirmedRating(stars);
        if (confirmTimerRef.current) {
            window.clearTimeout(confirmTimerRef.current);
        }
        confirmTimerRef.current = window.setTimeout(() => {
            setVoteConfirmedRating(null);
        }, 2200);
    };

    const toggleFavorite = async () => {
        if (!nowPlaying || isTogglingFavorite) return;
        setIsTogglingFavorite(true);
        try {
            const result = await toggleFavoriteTrack({
                song: nowPlaying,
                profile,
                setProfile,
                knownFavoriteIds: favoriteIds,
                currentlyFavorited: isFavorited,
            });
            setIsFavorited(result.isFavorited);
            setFavoriteIds(new Set(result.favoriteIds));
        } finally {
            setIsTogglingFavorite(false);
        }
    };

    const hasValidCover =
        Boolean(nowPlaying?.coverArtUrl) && coverFailedForId !== nowPlaying?.id;
    const userRating = nowPlaying?.userRating || 0;
    const activeDisplayRating = hoveredStar ?? userRating;
    const liveAverage =
        liveRating.count > 0 ? (liveRating.sum / liveRating.count).toFixed(1) : null;

    return (
        <div className="w-full bg-black/95 border-y border-purple-500/20 backdrop-blur-xl relative overflow-hidden flex items-center py-1.5 px-2.5 sm:px-3.5 shadow-2xl">
            {/* Scanline Effect */}
            <div className="absolute inset-0 pointer-events-none overflow-hidden opacity-10">
                <div className="w-full h-px bg-white animate-scanline" />
            </div>

            {/* Song Progress Bar */}
            {nowPlaying && (
                <div className="absolute inset-x-0 top-0 h-[2px] bg-white/5 pointer-events-none z-0">
                    <motion.div
                        className="h-full bg-linear-to-r from-purple-500 via-pink-500 to-cyan-400 shadow-[0_0_8px_rgba(168,85,247,0.4)]"
                        initial={{ width: 0 }}
                        animate={{ width: `${Math.min(100, (context.currentTime / (context.duration || 1)) * 100)}%` }}
                        transition={{ type: "tween", ease: "linear", duration: 0.5 }}
                    />
                </div>
            )}

            <div className="flex-1 flex flex-wrap md:flex-nowrap items-center justify-between min-w-0 relative z-10 gap-x-3 gap-y-1.5">
                {/* 1. Song Info Trigger (Left) */}
                {nowPlaying ? (
                    <div
                        role="button"
                        tabIndex={0}
                        onClick={() => setShowPopOut(true)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setShowPopOut(true);
                            }
                        }}
                        className="order-1 flex items-center gap-2.5 min-w-0 max-w-[58%] sm:max-w-[42%] md:max-w-[30%] text-left group/card cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-purple-400 rounded-lg"
                    >
                        <div className="relative shrink-0">
                            {hasValidCover ? (
                                <img
                                    src={nowPlaying.coverArtUrl}
                                    alt={nowPlaying.title}
                                    referrerPolicy="no-referrer"
                                    onError={() => setCoverFailedForId(nowPlaying.id)}
                                    className="w-8 h-8 rounded-lg object-cover border border-white/10 group-hover/card:border-purple-500/50 transition-all shadow-lg"
                                />
                            ) : (
                                <div className="w-8 h-8 rounded-lg bg-linear-to-br from-purple-900/70 via-zinc-900 to-cyan-950/60 border border-white/10 flex items-center justify-center">
                                    <Disc3 size={14} className="text-purple-300" />
                                </div>
                            )}
                            <div className="absolute inset-0 bg-purple-600/20 opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center rounded-lg">
                                <Activity size={10} className="text-white" />
                            </div>
                        </div>

                        <div className="flex flex-col min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[11px] font-bold text-white tracking-wide truncate">
                                    {nowPlaying.title}
                                </span>
                                {nowPlaying.sunoUrl && (
                                    <a
                                        href={nowPlaying.sunoUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-[9px] font-bold text-[#fe6d00] border border-[#fe6d00]/30 px-1 rounded hover:bg-[#fe6d00] hover:text-white transition-all uppercase shrink-0"
                                        onClick={(e) => e.stopPropagation()}
                                    >
                                        Suno
                                    </a>
                                )}
                            </div>

                            <div className="flex items-center gap-1.5 min-w-0 text-[10px] text-zinc-400 tabular-nums">
                                <span className="font-medium truncate">
                                    {nowPlaying.artistName}
                                </span>
                                <span aria-hidden="true" className="hidden sm:inline text-zinc-600">·</span>
                                <span className="hidden sm:inline shrink-0 text-zinc-400">
                                    {nowPlaying.stars || 0} Galaxy
                                </span>
                                {liveAverage && (
                                    <>
                                        <span aria-hidden="true" className="hidden sm:inline text-zinc-600">·</span>
                                        <span className="hidden sm:inline shrink-0 text-emerald-400 font-medium">
                                            Avg {liveAverage} ({liveRating.count})
                                        </span>
                                    </>
                                )}
                            </div>
                        </div>
                    </div>
                ) : (
                    <div className="order-1 flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-linear-to-br from-purple-900/70 via-zinc-900 to-cyan-950/60 border border-white/10 flex items-center justify-center shrink-0">
                            <Disc3 size={14} className="text-purple-300" />
                        </div>
                        <div className="flex flex-col min-w-0">
                            <span className="text-[11px] font-bold text-white tracking-wide truncate">
                                Club Youniverse
                            </span>
                            <span className="text-[10px] text-zinc-400 truncate">
                                Live Station Audio
                            </span>
                        </div>
                    </div>
                )}

                {/* 2. 1-10 Star Voting Interface (Center on Desktop, Full-width Sub-row on Mobile) */}
                {nowPlaying && (
                    <div
                        className="order-3 md:order-2 w-full md:w-auto flex items-center justify-between md:justify-center gap-2.5 bg-white/[0.04] border border-white/10 rounded-lg px-2.5 py-1"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div
                            role="radiogroup"
                            aria-label="Rate current track from 1 to 10 stars"
                            onMouseLeave={() => setHoveredStar(null)}
                            className="flex items-center gap-0.5"
                        >
                            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((star) => {
                                const isFilled = activeDisplayRating >= star;
                                const isHoveredSelection =
                                    hoveredStar !== null && hoveredStar >= star;
                                const isSelected = userRating === star;

                                return (
                                    <button
                                        key={star}
                                        type="button"
                                        role="radio"
                                        aria-checked={isSelected}
                                        aria-label={`Rate ${star} out of 10 stars`}
                                        title={`Rate ${star}/10`}
                                        onMouseEnter={() => setHoveredStar(star)}
                                        onFocus={() => setHoveredStar(star)}
                                        onBlur={() => setHoveredStar(null)}
                                        onClick={() => handleVote(star)}
                                        className="w-5 h-6 sm:w-5.5 sm:h-6 flex items-center justify-center rounded transition-transform duration-100 hover:scale-115 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-400 cursor-pointer shrink-0"
                                    >
                                        <Star
                                            size={13}
                                            fill={isFilled ? "currentColor" : "none"}
                                            className={
                                                isHoveredSelection
                                                    ? "text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.6)]"
                                                    : isFilled
                                                      ? "text-yellow-400 drop-shadow-[0_0_6px_rgba(250,204,21,0.45)]"
                                                      : "text-zinc-600 hover:text-zinc-300"
                                            }
                                        />
                                    </button>
                                );
                            })}
                        </div>

                        <div className="flex items-center gap-1.5 text-[10px] font-mono tabular-nums whitespace-nowrap shrink-0 min-w-[68px] justify-end">
                            {hoveredStar !== null ? (
                                <span className="text-amber-300 font-semibold">
                                    {hoveredStar}/10
                                </span>
                            ) : voteConfirmedRating !== null ? (
                                <span className="text-emerald-400 font-semibold">
                                    Voted {voteConfirmedRating}/10
                                </span>
                            ) : userRating > 0 ? (
                                <span className="text-yellow-400 font-semibold">
                                    You: {userRating}/10
                                </span>
                            ) : (
                                <span className="text-zinc-400">
                                    Vote 1–10
                                </span>
                            )}
                        </div>
                    </div>
                )}

                {/* 3. Global Audio Volume & Favorite Utility Segment (Right) */}
                <div className="order-2 md:order-3 flex items-center gap-2 shrink-0">
                    <div className="bg-white/5 px-2 py-1 rounded-lg border border-white/10 flex items-center transition-colors hover:bg-white/10 hover:border-white/20">
                        <VolumeControl showPercentage={true} />
                    </div>

                    {nowPlaying && (
                        <button
                            type="button"
                            disabled={isTogglingFavorite}
                            onClick={(e) => { e.stopPropagation(); void toggleFavorite(); }}
                            aria-pressed={isFavorited}
                            aria-label={isFavorited ? "Remove from profile favorites" : "Save to profile favorites"}
                            title={isFavorited ? "Saved to your profile favorites (click to remove)" : "Save track to your profile favorites"}
                            className={`w-7 h-7 flex items-center justify-center rounded-lg border transition-all active:scale-95 shrink-0 cursor-pointer disabled:opacity-60 ${isFavorited ? 'bg-pink-500 border-pink-400 text-white shadow-[0_0_15px_rgba(236,72,153,0.35)]' : 'bg-white/5 border-white/10 text-zinc-400 hover:text-white'}`}
                        >
                            <Heart size={12} fill={isFavorited ? "currentColor" : "none"} />
                        </button>
                    )}
                </div>
            </div>

            {nowPlaying && (
                <SongCardPopOut
                    song={nowPlaying}
                    isOpen={showPopOut}
                    onClose={() => setShowPopOut(false)}
                />
            )}
        </div>
    );
};

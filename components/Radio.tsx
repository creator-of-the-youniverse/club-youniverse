/**
 * @file Radio Component - Rebuilt for Club Youniverse SPA architecture.
 */

import React, { useContext, useState, useEffect, useRef } from "react";
import { RadioContext } from "../contexts/AudioPlayerContext";
import { TheBox } from "./TheBox";
import { ThePool } from "./ThePool";
import { Header } from "./Header";
import { TheChat } from "./TheChat";
import { UserProfileCard } from "./UserProfileCard";
import { motion, AnimatePresence } from "framer-motion";
import { AudioVisualizer } from "./AudioVisualizer";
import { DjHud } from "./DjHud";
import { ChatAtmosphere } from "./ChatAtmosphere";
import CosmicCanvas from "./DanceFloor/CosmicCanvas";
import { useGameStore } from "./DanceFloor/useGameStore";
import type { Profile, View } from "../types";
import { X, Shield, Trophy } from "lucide-react";
import { GuestManager } from "./GuestManager";
import { Leaderboard } from "./Leaderboard";
import { getBroadcastManager } from "../services/globalBroadcastManager";
import { supabase } from "../services/supabaseClient";

interface RadioProps {
  onNavigate: (view: View) => void;
  onSignOut: () => void;
  profile: Profile;
  minimal?: boolean;
  noGame?: boolean;
}

export const Radio: React.FC<RadioProps> = ({ onNavigate, profile, minimal = false, noGame = false }) => {
  const context = useContext(RadioContext);
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [showPool, setShowPool] = useState(false);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showGuestManager, setShowGuestManager] = useState(false);

  const connect = useGameStore(s => s.connect);
  const disconnect = useGameStore(s => s.disconnect);

  const isSmoking = useRef(false);

  // Authorization check for guest management - STAFF ONLY
  const canManageGuests = profile?.is_admin || 
                          profile?.role === 'owner' || 
                          profile?.role === 'admin' || 
                          profile?.role === 'bouncer' || 
                          profile?.role === 'vip' || 
                          profile?.email === 'itstraderbaby@gmail.com';

  // Presence Tracking (Supabase)
  useEffect(() => {
    if (!profile?.name) return;
    
    let channel: any;
    const initPresence = async () => {
        channel = supabase.channel('club-presence', {
            config: {
                presence: {
                    key: profile.user_id || profile.name,
                },
            },
        });

        channel
            .on('presence', { event: 'sync' }, () => {
                const state = channel.presenceState();
                getBroadcastManager().setActiveListenerCount(Object.keys(state).length);
            })
            .subscribe(async (status: string) => {
                if (status === 'SUBSCRIBED') {
                    await channel.track({
                        user: profile.name,
                        status: isSmoking.current ? 'smoke' : 'entered',
                        online_at: new Date().toISOString(),
                    });
                }
            });
    };

    initPresence();

    return () => { 
        if (channel) {
            supabase.removeChannel(channel);
        }
    };
  }, [profile?.name, profile?.user_id]);

  // Handle Administrative Actions (Timeouts, Kicks, DMs)
  useEffect(() => {
    const bm = getBroadcastManager();
    const cleanup = bm.on("siteCommandReceived", (cmd: any) => {
        if (cmd?.type === "user_action" && cmd.payload?.userId === profile.user_id) {
            const { action, duration, from, text } = cmd.payload;
            
            if (action === 'timeout') {
                alert(`STATION PROTOCOL: YOU HAVE BEEN TIMED OUT BY ADMIN FOR ${duration / 60} MINUTES.`);
                onNavigate("sidewalk");
            } else if (action === 'kick') {
                alert("STATION PROTOCOL: YOU HAVE BEEN KICKED FROM THE CLUB.");
                onNavigate("sidewalk");
            } else if (action === 'dm') {
                // Flash a DM notification or show in chat
                console.log(`DM from ${from}: ${text}`);
                // For simplicity, using alert or we could inject into local chat
                alert(`PRIVATE TRANSMISSION FROM ${from.toUpperCase()}: \n\n"${text}"`);
            }
        }
    });

    return () => {
        if (typeof cleanup === 'function') cleanup();
    };
  }, [profile.user_id, onNavigate]);

  const handleSmokeNavigate = async () => {
    isSmoking.current = true;
    // The presence will naturally update or we could force a track here, 
    // but navigating to sidewalk will unmount this Radio component anyway, 
    // triggering a 'leave' in Presence.
    onNavigate("sidewalk");
  };

  useEffect(() => {
    if (context?.danceFloorEnabled && !noGame) {
      connect();
    } else {
      disconnect();
    }
  }, [context?.danceFloorEnabled, connect, disconnect, noGame]);

  if (!context) return null;

    return (
        <ChatAtmosphere 
            messages={context.chatMessages.map(m => ({ text: m.text }))}
            showMoodBadge={false}
            showParticles={true}
        >
            <div className="h-full w-full relative flex flex-col lg:flex-row bg-transparent overflow-hidden select-none">
                
                {/* 1. ATMOSPHERE & BACKGROUND LAYER (Full Site Bleed) */}
                <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
                    {context.nowPlaying && (
                        <div className="absolute inset-0 z-1 opacity-30 mix-blend-overlay grayscale">
                            {context.nowPlaying.coverArtUrl?.endsWith('.mp4') ? (
                                <video 
                                    src={context.nowPlaying.coverArtUrl} 
                                    autoPlay muted loop playsInline
                                    className="w-full h-full object-cover"
                                />
                            ) : (
                                <img 
                                    src={context.nowPlaying.coverArtUrl || `https://picsum.photos/seed/${context.nowPlaying.id}/1000`} 
                                    className="w-full h-full object-cover" 
                                    alt="" 
                                />
                            )}
                        </div>
                    )}

                    <AnimatePresence mode="wait">
                        {context.twitchChannel ? (
                            <motion.div 
                                key="twitch" 
                                initial={{ opacity: 0 }} 
                                animate={{ opacity: 1 }} 
                                exit={{ opacity: 0 }} 
                                className="absolute inset-0 bg-black"
                            >
                                <iframe
                                    src={`https://player.twitch.tv/?channel=${context.twitchChannel}&parent=${window.location.hostname}&muted=true&autoplay=true`}
                                    className="w-full h-full border-none opacity-40 grayscale"
                                    allowFullScreen
                                />
                            </motion.div>
                        ) : (
                            <motion.div key="visualizer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 z-0">
                                {context.isPlaying ? (
                                    <AudioVisualizer isBackground={true} intensity={0.85} volume={context.volume} className="absolute inset-0 z-0" />
                                ) : (
                                    <AudioVisualizer isBackground={true} intensity={0.45} volume={0.2} className="absolute inset-0 z-0 opacity-75" />
                                )}
                            </motion.div>
                        )}
                    </AnimatePresence>
                    
                    <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_0%,rgba(0,0,0,0.7)_100%)] z-5" />
                </div>

                {/* DANCE FLOOR (CGEI Background) */}
                <AnimatePresence>
                    {context.danceFloorEnabled && !noGame && (
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="absolute inset-0 z-1 pointer-events-auto"
                        >
                            <CosmicCanvas />
                        </motion.div>
                    )}
                </AnimatePresence>

                {/* 2. MAIN CONTENT AREA (Left on Desktop, Full on Mobile) */}
                <div className="relative z-10 flex flex-col grow h-full overflow-hidden pointer-events-none">
                    {/* Spacer / Center Area */}
                    <div className="grow" />
                </div>

                {/* 3. SIDEBAR (Right on Desktop) */}
                {!minimal && (
                    <div className="relative z-20 flex-none w-full lg:w-[400px] h-full lg:h-full flex flex-col border-l border-white/5 bg-transparent pointer-events-none lg:pointer-events-auto">
                        {/* Chat (Grow) - Now truly flexible */}
                        <div className="grow relative pointer-events-auto min-h-0">
                            <TheChat profile={profile} transparent={true} noAtmosphere={true} />
                        </div>

                        {/* The Box (Bottom of Sidebar) */}
                        <div className="flex-none px-1.5 pb-ticker pt-1.5 pointer-events-auto">
                            <div className="bg-black/20 backdrop-blur-xl border border-white/5 rounded-xl shadow-2xl">
                                <TheBox />
                            </div>
                        </div>
                    </div>
                )}

                {/* NAVIGATION SIDE TABS (Floating Pills under primary targets) */}
                {!minimal && (
                    <>
                        {/* POOL TAB (Left side, under Logo) */}
                        <div className="fixed left-0 top-32 z-100 pointer-events-auto">
                            <button 
                                onClick={() => setShowPool(true)}
                                className="flex flex-col items-center gap-2 py-6 px-1 bg-zinc-950 border border-l-0 border-white/10 rounded-r-xl hover:bg-purple-600/20 text-white/40 hover:text-white transition-all group"
                                title="Storage Pool"
                            >
                                <span className="[writing-mode:vertical-lr] rotate-180 text-[7px] font-black uppercase tracking-[0.4em]">Pool</span>
                            </button>
                        </div>

                        {/* LEADERBOARD TAB (Left side, under Pool) */}
                        <div className="fixed left-0 top-52 z-100 pointer-events-auto">
                            <button 
                                onClick={() => setShowLeaderboard(true)}
                                className="flex flex-col items-center gap-1.5 py-4 px-1 bg-zinc-950 border border-l-0 border-white/10 rounded-r-xl hover:bg-amber-500/20 text-white/40 hover:text-amber-300 transition-all group shadow-[0_0_15px_rgba(245,158,11,0.15)]"
                                title="Club Leaderboard"
                            >
                                <Trophy size={11} className="text-amber-400 group-hover:scale-110 transition-transform" />
                                <span className="[writing-mode:vertical-lr] rotate-180 text-[7px] font-black uppercase tracking-[0.4em]">Ranks</span>
                            </button>
                        </div>

                        {/* ADMIN GUEST LIST TAB (Right side, under Identity) - Restricted */}
                        {canManageGuests && (
                            <div className="fixed right-0 top-64 z-100 pointer-events-auto">
                                <button 
                                    onClick={() => setShowGuestManager(true)}
                                    className="flex flex-col items-center gap-2 py-6 px-1 bg-red-950 border border-r-0 border-red-500/30 rounded-l-xl hover:bg-red-800 text-red-400 hover:text-white transition-all group shadow-[0_0_20px_rgba(239,68,68,0.2)]"
                                >
                                    <Shield size={12} className="text-red-500 group-hover:animate-pulse" />
                                    <span className="[writing-mode:vertical-lr] text-[7px] font-black uppercase tracking-[0.4em]">Guests</span>
                                </button>
                            </div>
                        )}

                        {/* SETTINGS TAB (Right side, under Identity) */}
                        <div className="fixed right-0 top-32 z-100 pointer-events-auto lg:hidden">
                            <button 
                                onClick={() => setShowSettings(true)}
                                className="flex flex-col items-center gap-2 py-6 px-1 bg-zinc-950 border border-r-0 border-white/10 rounded-l-xl hover:bg-zinc-800 text-white/40 hover:text-white transition-all group"
                            >
                                <span className="[writing-mode:vertical-lr] text-[7px] font-black uppercase tracking-[0.4em]">Settings</span>
                            </button>
                        </div>
                        
                        {/* Desktop Settings Tab */}
                        <div className="hidden lg:block fixed right-0 top-32 z-100 pointer-events-auto">
                            <button 
                                onClick={() => setShowSettings(true)}
                                className="flex flex-col items-center gap-2 py-6 px-1 bg-zinc-950 border border-r-0 border-white/10 rounded-l-xl hover:bg-zinc-800 text-white/40 hover:text-white transition-all group lg:min-w-[24px]"
                            >
                                <span className="[writing-mode:vertical-lr] text-[7px] font-black uppercase tracking-[0.4em]">Control</span>
                            </button>
                        </div>
                    </>
                )}

                {/* FLOATING HEADER (Outside main stacking context) */}
                {!minimal && (
                    <div className="pointer-events-auto z-200">
                        <Header 
                            onNavigate={onNavigate} 
                            profile={profile} 
                            onProfileClick={() => setSelectedProfileId(profile.user_id)}
                            onSmokeClick={handleSmokeNavigate}
                            onLeaderboardClick={() => setShowLeaderboard(prev => !prev)}
                            onGuestRegistryClick={() => setShowGuestManager(prev => !prev)}
                        />
                    </div>
                )}

                {/* EXTERNAL SLIDERS / MODALS */}
                <AnimatePresence>
                    {selectedProfileId && (
                        <div className="fixed inset-0 z-300">
                            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setSelectedProfileId(null)} />
                            <motion.div initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ type: "spring", damping: 25 }} className="absolute right-0 top-0 bottom-0 w-full max-w-[420px] bg-zinc-950 border-l border-white/10 shadow-2xl overflow-hidden">
                                <UserProfileCard 
                                    userId={selectedProfileId} 
                                    onClose={() => setSelectedProfileId(null)} 
                                    isCurrentUser={selectedProfileId === profile.user_id} 
                                    viewerProfile={profile}
                                />
                            </motion.div>
                        </div>
                    )}

                    {showPool && (
                        <div className="fixed inset-0 z-300">
                            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setShowPool(false)} />
                            <motion.div initial={{ x: "-100%" }} animate={{ x: 0 }} exit={{ x: "-100%" }} transition={{ type: "spring", damping: 25 }} className="absolute left-0 top-0 bottom-0 w-full max-w-[420px] bg-zinc-950 border-r border-white/10 flex flex-col shadow-2xl">
                                <div className="flex items-center justify-between p-4 border-b border-white/5 pt-safe-top">
                                    <span className="text-[10px] font-black uppercase tracking-widest text-white/40">Storage Pool</span>
                                    <button onClick={() => setShowPool(false)} className="p-2 hover:text-purple-400 opacity-30"><X size={20} /></button>
                                </div>
                                <div className="grow overflow-y-auto">
                                    <ThePool />
                                </div>
                            </motion.div>
                        </div>
                    )}

                    {showLeaderboard && (
                        <div className="fixed inset-0 z-300">
                            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setShowLeaderboard(false)} />
                            <motion.div initial={{ x: "-100%" }} animate={{ x: 0 }} exit={{ x: "-100%" }} transition={{ type: "spring", damping: 25 }} className="absolute left-0 top-0 bottom-0 w-full max-w-[440px] bg-zinc-950 border-r border-white/10 flex flex-col shadow-2xl overflow-hidden">
                                <Leaderboard 
                                    onClose={() => setShowLeaderboard(false)} 
                                    onOpenProfile={(id) => {
                                        setSelectedProfileId(id);
                                        setShowLeaderboard(false);
                                    }}
                                />
                            </motion.div>
                        </div>
                    )}
                </AnimatePresence>

                {/* Guest Management Slider */}
                <GuestManager 
                    isOpen={showGuestManager} 
                    onClose={() => setShowGuestManager(false)} 
                    adminProfile={profile} 
                    onOpenProfile={(id) => {
                        setSelectedProfileId(id);
                        setShowGuestManager(false);
                    }}
                />

                {/* Setings Panel (Station Control) */}
                <DjHud isOpen={showSettings} setIsOpen={setShowSettings} />
            </div>
        </ChatAtmosphere>
    );
};

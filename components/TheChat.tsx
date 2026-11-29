/**
 * @file TheChat Component - Emotion-reactive Live Chat for Club Youniverse
 * Integrated with UNI's CGEI (Conversational Generative Emotion Interface)
 */

import React, { useContext, useState, useEffect, useRef } from "react";
import { RadioContext } from "../contexts/AudioPlayerContext";
import { supabase } from "../services/supabaseClient";
import { ChatMoodBubble, SystemMessage } from "./ChatMoodBubble";
import { ChatAtmosphere } from "./ChatAtmosphere";
import { Zap } from "lucide-react";
import { calculateListenerLevel, type ListenerLevelInfo } from "../src/utils/listenerLevel";
import type { ChatMessage, Profile } from "../types";

interface TheChatProps {
    profile: Profile & { is_admin?: boolean };
    transparent?: boolean;
    noAtmosphere?: boolean;
}

const DJ_BANTER = [
    "Yo! Help us build the club by sharing feedback. You might even land 1 MONTH FREE! 🎁",
    "DROP A VIBE IN THE CHAT TO INFLUENCE THE LIGHTS ✨",
    "ENJOYING THE SESSION? TYPE /YOUNIVERSE TO SYNC UP 🎶",
    "Stay YOUNIVERSAL. The broadcast is flowing. 🛸",
    "WHO'S ON THE FLOOR? DROP A ❤️ IF YOU'RE VIBING.",
    "New wave in the pool. Stay tuned. 🎧",
    "Visuals reacting to the mood... What's the frequency? 🌊"
];

export const TheChat: React.FC<TheChatProps> = ({ profile, transparent, noAtmosphere }) => {
    const context = useContext(RadioContext);
    if (!context) return null;

    const { chatMessages, addChatMessage } = context;
    const [input, setInput] = useState("");
    const [profileStatsMap, setProfileStatsMap] = useState<Record<string, { votesCast: number; uploads: number }>>({});
    const scrollRef = useRef<HTMLDivElement>(null);
    const lastStatusUpdate = useRef<Record<string, number>>({});

    // Fetch lightweight profile engagement stats for chat level resolution
    useEffect(() => {
        if (!supabase) return;
        let active = true;
        const loadStats = async () => {
            try {
                const { data } = await supabase
                    .from("profiles")
                    .select("user_id, name, stats")
                    .limit(100);
                if (!active || !data) return;
                const map: Record<string, { votesCast: number; uploads: number }> = {};
                for (const p of data) {
                    const entry = {
                        votesCast: p.stats?.votes_cast ?? 0,
                        uploads: p.stats?.uploads ?? 0,
                    };
                    if (p.user_id) map[`id:${p.user_id}`] = entry;
                    if (p.name) map[`name:${p.name.toLowerCase()}`] = entry;
                }
                setProfileStatsMap(map);
            } catch {
                // Keep existing map on transient error
            }
        };
        loadStats();
        return () => { active = false; };
    }, []);

    // Auto-scroll to bottom when new messages arrive
    useEffect(() => {
        if (scrollRef.current) {
            scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        }
    }, [chatMessages]);

    // Subscribe to live chat messages and Presence status
    useEffect(() => {
        let isInitialSync = true;
        const channel = supabase.channel('club-presence')
            .on('broadcast', { event: 'new_message' }, ({ payload }) => {
                addChatMessage(payload);
            })
            .subscribe(async (status) => {
                if (status === 'SUBSCRIBED') {
                    // Channel ready
                }
            });

        return () => { supabase.removeChannel(channel); };
    }, [addChatMessage]);

    // Automated DJ Banter
    useEffect(() => {
        if (!profile.is_admin) return; // Only admins trigger the bot to avoid duplication

        const sendBanter = async () => {
            const banter = DJ_BANTER[Math.floor(Math.random() * DJ_BANTER.length)];
            const message: ChatMessage = {
                id: `dj-bot-${Date.now()}`,
                user: {
                    name: "DJ Python",
                    isDj: true,
                    isAdmin: true
                },
                text: banter,
                timestamp: Date.now()
            };

            await (supabase.channel('club-chat') as any).httpSend({
                type: 'broadcast',
                event: 'new_message',
                payload: message
            });

            // TRIGGER VOICE BROADCAST
            await supabase.from("broadcasts").update({
                site_command: {
                    type: "tts",
                    timestamp: Date.now(),
                    payload: { text: banter, voice: "DJ Python" },
                    id: Math.random().toString(36).substring(2, 15)
                }
            }).eq("id", "00000000-0000-0000-0000-000000000000");

            addChatMessage(message);
        };

        // Send a message every 3-5 minutes
        const timer = setInterval(() => {
            if (Math.random() > 0.5) sendBanter();
        }, 180000 + Math.random() * 120000);

        return () => clearInterval(timer);
    }, [profile.is_admin, addChatMessage]);

    // Handle sending a message
    const handleSend = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!input.trim()) return;

        // Slash command handling
        const cmd = input.trim().toLowerCase();
        if (cmd === "/youniversal" || cmd === "/youniverse") {
            if (profile.is_admin) {
                // Administrators can toggle the game directly
                context.setDanceFloorEnabled(!context.danceFloorEnabled);
                setInput("");
                return;
            } else {
                // Users can "vibe" to request it or just have it trigger if already enabled
                // But for now, let's treat it as a trigger for everyone if specified
                context.setDanceFloorEnabled(true);
                setInput("");
                return;
            }
        }

        const myVotes = profile.stats?.votes_cast ?? 0;
        const myUploads = profile.stats?.uploads ?? 0;
        const myLevel = calculateListenerLevel(myVotes, myUploads);

        const message: ChatMessage = {
            id: Date.now().toString(),
            user: {
                name: profile.name || "Anonymous",
                userId: profile.user_id,
                isAdmin: !!profile.is_admin,
                votesCast: myVotes,
                uploads: myUploads,
                listenerLevel: myLevel.level,
                listenerRank: myLevel.rankTitle,
            },
            text: input,
            timestamp: Date.now()
        };

        // Broadcast to all listeners
        try {
            await (supabase.channel('club-chat') as any).httpSend({
                type: 'broadcast',
                event: 'new_message',
                payload: message
            });
        } catch (err) {
            console.warn("📡 Chat broadcast failed (Network Error), but message stored locally.");
        }

        // Also add locally
        addChatMessage(message);
        setInput("");
    };

    // System Alert for Empty Pool
    useEffect(() => {
        if (profile.is_admin && context.radioState === 'POOL' && context.chatMessages.length > 0) {
            const hasAlert = context.chatMessages.some(m => m.text.includes("RADIO POOL DEPLETED"));
            if (!hasAlert) {
                addChatMessage({
                    id: 'system-alert',
                    user: { name: "SYSTEM PROTOCOL", isDj: true },
                    text: "RADIO POOL DEPLETED. RESURRECT STORAGE NODES IN DJ BOOTH.",
                    timestamp: Date.now()
                });
            }
        }
    }, [context.radioState, profile.is_admin, context.chatMessages.length, addChatMessage]);

    // Determine if message is from current user
    const isCurrentUser = (msg: ChatMessage) => {
        return msg.user.name === profile.name;
    };

    // Check if message is a system message
    const isSystemMessage = (msg: ChatMessage) => {
        return msg.user.name === "SYSTEM PROTOCOL" || msg.user.name === "DJ Python" || msg.id === 'system-alert';
    };

    const resolveMessageLevel = (msg: ChatMessage): ListenerLevelInfo => {
        if (isCurrentUser(msg)) {
            return calculateListenerLevel(
                profile.stats?.votes_cast ?? 0,
                profile.stats?.uploads ?? 0,
            );
        }
        if (msg.user.votesCast !== undefined || msg.user.uploads !== undefined) {
            return calculateListenerLevel(msg.user.votesCast ?? 0, msg.user.uploads ?? 0);
        }
        const byId = msg.user.userId ? profileStatsMap[`id:${msg.user.userId}`] : undefined;
        const byName = msg.user.name ? profileStatsMap[`name:${msg.user.name.toLowerCase()}`] : undefined;
        const matched = byId || byName;
        if (matched) {
            return calculateListenerLevel(matched.votesCast, matched.uploads);
        }
        if (msg.user.listenerLevel && msg.user.listenerLevel > 1) {
            return {
                level: msg.user.listenerLevel,
                rankTitle: msg.user.listenerRank || `Level ${msg.user.listenerLevel}`,
                xp: 0,
                currentTierMinXp: 0,
                nextLevelXp: 100,
                progressPct: 0,
                votesCast: 0,
                uploads: 0,
                tier: msg.user.listenerLevel >= 7 ? "legend" : msg.user.listenerLevel >= 6 ? "headliner" : msg.user.listenerLevel >= 5 ? "boss" : msg.user.listenerLevel >= 4 ? "tastemaker" : msg.user.listenerLevel >= 3 ? "digger" : "regular",
            };
        }
        return calculateListenerLevel(0, 0);
    };

    const content = (
        <div className={`flex flex-col h-full overflow-hidden transition-all select-none ${noAtmosphere ? 'bg-transparent' : 'bg-black/10'}`}>
            {/* Chat Messages */}
            <div
                ref={scrollRef}
                className="flex flex-col grow overflow-y-auto px-3 scrollbar-hide min-h-0 pointer-events-none"
                style={{ maskImage: 'linear-gradient(to bottom, transparent, black 20px)', WebkitMaskImage: 'linear-gradient(to bottom, transparent, black 20px)' }}
            >
                <div className="mt-auto flex flex-col space-y-1 pt-1 pb-1 items-stretch">
                    {chatMessages.length === 0 && (
                        <div className="flex flex-col items-center justify-center py-8 text-zinc-600">
                            <span className="text-lg mb-2">🎵</span>
                            <span className="text-[10px] font-medium uppercase tracking-wider">
                                The chat is quiet...
                            </span>
                            <span className="text-[8px] text-zinc-700 mt-1">
                                Be the first to drop a vibe
                            </span>
                        </div>
                    )}
                    
                    {chatMessages.map((msg: any) => {
                        if (msg.isStatus) {
                            return (
                                <div key={msg.id} className="flex justify-center py-1 opacity-40">
                                    <span className="text-[6px] font-black uppercase tracking-[0.2em] text-white/30 px-2 py-0.5 rounded-full">
                                        {msg.text}
                                    </span>
                                </div>
                            );
                        }

                        if (isSystemMessage(msg)) {
                            return (
                                <SystemMessage 
                                    key={msg.id} 
                                    message={msg.text} 
                                    timestamp={msg.timestamp}
                                />
                            );
                        }

                        return (
                            <ChatMoodBubble
                                key={msg.id}
                                message={msg.text}
                                username={msg.user.name}
                                isAdmin={msg.user.isAdmin || msg.user.isDj}
                                isCurrentUser={isCurrentUser(msg)}
                                timestamp={msg.timestamp}
                                listenerLevel={resolveMessageLevel(msg)}
                            />
                        );
                    })}
                </div>
            </div>

            {/* Input Area - Floating Glass Pill */}
            <form 
                onSubmit={handleSend} 
                className="pt-1 pb-2 px-3 bg-transparent pointer-events-none"
            >
                <div className="relative flex flex-col gap-2 max-w-md mx-auto pointer-events-auto">
                    {/* Live Rating HUD - Anchored above input */}
                    <div className="flex flex-col items-center gap-1 mb-1">
                        <div className="flex items-center gap-0.5 bg-black/40 backdrop-blur-md px-2 py-1 rounded-full border border-white/5 shadow-inner">
                            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((star) => {
                                const isVoted = (context.nowPlaying?.userRating || 0) >= star;
                                const icon = isVoted 
                                    ? <Zap size={10} fill="currentColor" /> 
                                    : <Zap size={10} className="opacity-20 hover:opacity-100 transition-opacity" />;
                                const colorClass = isVoted 
                                    ? 'text-yellow-400 drop-shadow-[0_0_8px_rgba(250,204,21,0.6)]' 
                                    : 'text-zinc-600 hover:text-white/40';

                                return (
                                    <button
                                        key={star}
                                        type="button"
                                        onClick={(e) => { e.stopPropagation(); context.castVote(star); }}
                                        className="p-0.5 transition-all hover:scale-125 hover:rotate-6 active:scale-95 shrink-0"
                                    >
                                        <span className={colorClass}>{icon}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div className="grow relative flex items-center">
                        <input
                            type="text"
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            placeholder="@dj..."
                            className={`w-full ${transparent ? 'bg-black/20' : 'bg-black/40'} backdrop-blur-xl border border-white/5 rounded-full py-2 px-4 pr-12 text-[11px] text-white/90 placeholder-white/20 focus:outline-none focus:ring-1 focus:ring-purple-500/30 shadow-2xl transition-all`}
                        />
                        <button
                            type="submit"
                            disabled={!input.trim()}
                            className={`
                                absolute right-1.5 p-1.5 rounded-full transition-all
                                ${input.trim() 
                                    ? 'bg-purple-600 text-white shadow-lg shadow-purple-500/40' 
                                    : 'bg-zinc-800/50 text-zinc-600 cursor-not-allowed'
                                }
                            `}
                        >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                            </svg>
                        </button>
                    </div>
                </div>
                
                {/* Quick mood hints - Floating Pill Style */}
                <div className="flex justify-center gap-1 mt-1.5 overflow-x-auto scrollbar-hide pointer-events-auto">
                    {['❤️', '🔥', '😂', '😮', '✨', '🎵'].map((emoji) => (
                        <button
                            key={emoji}
                            type="button"
                            onClick={() => setInput(prev => prev + emoji)}
                            className="text-[10px] px-2 py-1 rounded-full bg-black/40 backdrop-blur-md border border-white/5 hover:bg-zinc-800/50 transition-colors text-white/70"
                        >
                            {emoji}
                        </button>
                    ))}
                </div>
            </form>
        </div>
    );

    if (noAtmosphere) return content;

    return (
        <ChatAtmosphere 
            messages={chatMessages.map(m => ({ text: m.text }))}
            showMoodBadge={true}
            showParticles={true}
        >
            {content}
        </ChatAtmosphere>
    );
};

export default TheChat;

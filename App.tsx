/**
 * @file This is the root component of the application for the Club Youniverse Launch.
 * It manages authentication and serves as the main entry point for the Club and DJ Booth.
 */

import React, { useState, useEffect } from "react";
import { Radio as Club } from "./components/Radio";
import { Loader } from "./components/Loader";
import { AudioVisualizer } from "./components/AudioVisualizer";
import { SiteEffects } from "./components/SiteEffects";
import { Ticker } from "./components/Ticker";
import { NowPlay } from "./components/NowPlay";
import { DJBanterWidget } from "./components/DJBanterWidget";
import { TuneInOverlay } from "./components/TuneInOverlay";

import { FeedbackOverlay } from "./components/FeedbackOverlay";
import { ThemeProvider } from "./contexts/ThemeContext";
import { UserProfileCard } from './components/UserProfileCard';
import { Leaderboard } from './components/Leaderboard';
import { RadioProvider } from "./contexts/AudioPlayerContext";
import { Sidewalk } from "./components/Sidewalk";
import { LoginScreen } from "./components/LoginScreen";
import { supabase } from "./services/supabaseClient";
import { runSupabaseDiagnostics } from "./src/services/debugSupabase";
import type { Session, Profile, View } from "./types";
import { Analytics } from "@vercel/analytics/react";
import { AnimatePresence } from "framer-motion";
import { TheDoor } from "./components/TheDoor";

const App: React.FC = () => {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [currentView, setCurrentView] = useState<View>("sidewalk");
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [updateSWFn, setUpdateSWFn] = useState<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const [passedGate, setPassedGate] = useState(false);
  
  // Computed route check - determine if we're on sidewalk (public) or inside club
  const getIsClubRoute = () => {
    const hash = window.location.hash;
    const path = window.location.pathname;
    return path.startsWith("/club") || 
           hash.startsWith("#/club") || 
           hash === "#club" ||
           path === "/club/";
  };

  const [isClubRoute, setIsClubRoute] = useState(getIsClubRoute());
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(() => {
    if (typeof window === "undefined") return false;
    return (
      window.location.hash.includes("type=recovery") ||
      window.location.search.includes("type=recovery")
    );
  });
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  
  // Sync route state on navigation
  useEffect(() => {
    const handlePopState = () => {
      const isClub = getIsClubRoute();
      setIsClubRoute(isClub);
      // If we navigate to a non-club route, force back to sidewalk
      if (!isClub) {
        setCurrentView("sidewalk");
      }
    };
    
    window.addEventListener("popstate", handlePopState);
    window.addEventListener("hashchange", handlePopState);

    void runSupabaseDiagnostics();

    return () => {
      window.removeEventListener("popstate", handlePopState);
      window.removeEventListener("hashchange", handlePopState);
    };
  }, []);

  useEffect(() => {
    const fetchProfile = async (userId: string) => {
      try {
        const { data, error } = await supabase
          .from("profiles")
          .select("*")
          .eq("user_id", userId)
          .single();

        if (error && error.code !== "PGRST116") throw error;

        if (!data) {
          const { data: newProfile, error: createError } = await supabase
            .from("profiles")
            .insert([{
              user_id: userId,
              name: "New Listener",
              is_premium: false,
              is_artist: false,
              is_admin: false,
              stats: { plays: 0, uploads: 0, votes_cast: 0, graveyard_count: 0, favorites: 0 }
            }])
            .select()
            .single();

          if (createError) throw createError;
          setProfile(newProfile);

        } else {
          setProfile(data);
        }
      } catch (err) {
        console.error("Error fetching/creating profile:", err);
      } finally {
        setLoading(false);
      }
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setSession(session);
      if (event === "PASSWORD_RECOVERY") {
        setIsPasswordRecovery(true);
        setIsClubRoute(true);
        setCurrentView("club");
      }
      if (session) {
        fetchProfile(session.user.id);
      } else {
        setProfile(null);
        setLoading(false);
      }
    });

    // PWA Update Listener
    const handleUpdateAvailable = (event: Event) => {
      const customEvent = event as CustomEvent;
      if (customEvent.detail?.updateSW) {
        setUpdateAvailable(true);
        setUpdateSWFn(() => customEvent.detail.updateSW);
      }
    };
    window.addEventListener('pwa-update-available', handleUpdateAvailable);

    return () => {
      subscription.unsubscribe();
      window.removeEventListener('pwa-update-available', handleUpdateAvailable);
    };
  }, []);

  const handleUpdateApp = () => {
    if (updateSWFn) {
      updateSWFn(true); // Triggers the SW update and reloads the page
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    setSession(null);
    setProfile(null);
    setPassedGate(false);
    // Return to sidewalk
    window.history.pushState({ view: 'home' }, "", "/");
    window.dispatchEvent(new PopStateEvent('popstate'));
  };

  // Show loading state
  if (loading) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-black">
        <Loader message="Tuning in to Club Youniverse..." />
      </div>
    );
  }

  // SIDEWALK FIRST - Everyone starts here
  // Prepare Profile for Provider
  const guestProfile: Profile = {
    user_id: profile?.user_id || "guest-" + Date.now(),
    name: profile?.name || "Guest Listener",
    is_premium: profile?.is_premium || false,
    is_artist: profile?.is_artist || false,
    is_admin: profile?.is_admin || false,
    roast_consent: profile?.roast_consent || false,
    created_at: profile?.created_at || new Date().toISOString(),
    updated_at: profile?.updated_at || new Date().toISOString(),
    stats: profile?.stats || { plays: 0, uploads: 0, votes_cast: 0, graveyard_count: 0, favorites: 0 }
  };

  const activeProfile = profile || guestProfile;

  return (
    <ThemeProvider>
      <RadioProvider profile={activeProfile} setProfile={setProfile}>
        <Analytics />
        <TuneInOverlay />

        {/* 1. SIDEWALK VIEW (Public) */}
        {(currentView === "sidewalk" || !isClubRoute) ? (
          <Sidewalk 
            onEnterClub={() => {
              setCurrentView("club");
              window.history.pushState({ view: 'club' }, "", "/club");
              window.dispatchEvent(new PopStateEvent('popstate'));
            }} 
            onSignIn={() => {
              setCurrentView("club");
              window.history.pushState({ view: 'club' }, "", "/club");
              window.dispatchEvent(new PopStateEvent('popstate'));
            }}
          />
        ) : (
          /* 2. CLUB/AUTH VIEW */
          <>
            {/* AUTH GATEKEEPER */}
            {!session || isPasswordRecovery ? (
              showPrivacy ? (
                <div className="h-screen w-screen bg-black overflow-y-auto p-12 text-zinc-400">
                  <button onClick={() => setShowPrivacy(false)} className="mb-8 text-white font-black uppercase tracking-widest text-xs flex items-center gap-2">
                    ← Back to Login
                  </button>
                  <h1 className="text-2xl font-black text-white mb-6">Privacy Policy</h1>
                  <p className="mb-4">Club Youniverse is an AI-driven experiential platform.</p>
                </div>
              ) : (
                <LoginScreen 
                  onShowPrivacy={() => setShowPrivacy(true)}
                  isPasswordRecovery={isPasswordRecovery}
                  onPasswordRecoveryComplete={() => {
                    setIsPasswordRecovery(false);
                    if (typeof window !== "undefined") {
                      window.history.replaceState({ view: "club" }, "", "/club");
                    }
                  }}
                  onAdminLogin={() => {
                    setSession({ user: { id: "admin-bypass" } } as any);
                    setProfile({
                      user_id: "admin-bypass",
                      name: "System Admin",
                      is_premium: true,
                      is_artist: true,
                      is_admin: true,
                      stats: { plays: 999, uploads: 999, votes_cast: 999, graveyard_count: 0 }
                    } as any);
                  }}
                />
              )
            ) : (
              /* Inside the Club (Authorized) */
              <div className="h-dvh relative z-10 flex flex-col overflow-y-auto overflow-x-hidden bg-zinc-950 text-white w-full custom-scrollbar">
                
                {/* GATEKEEPER: THE DOOR */}
                {!passedGate ? (
                  <TheDoor 
                    profile={profile!} 
                    onAccessGranted={() => setPassedGate(true)} 
                    onReturn={() => {
                      setCurrentView("sidewalk");
                      window.history.pushState({ view: 'home' }, "", "/");
                      window.dispatchEvent(new PopStateEvent('popstate'));
                    }}
                  />
                ) : (
                  <>
                    <AudioVisualizer />
                    {currentView === "club" && <SiteEffects />}
                    
                    {/* PWA Update Prompt */}
                    {updateAvailable && (
                      <div className="fixed top-0 left-0 right-0 z-9999 p-4 flex justify-center pointer-events-none animate-fade-in-down">
                        <div className="bg-zinc-900 border border-purple-500/50 shadow-[0_0_30px_rgba(168,85,247,0.3)] rounded-2xl p-4 flex items-center gap-4 pointer-events-auto max-w-sm w-full">
                          <div className="w-10 h-10 rounded-full bg-purple-500/20 flex items-center justify-center shrink-0">
                            <svg className="w-5 h-5 text-purple-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                            </svg>
                          </div>
                          <div className="grow">
                            <h3 className="text-white text-[12px] font-black uppercase tracking-wider mb-0.5">Station Update Ready</h3>
                            <p className="text-zinc-400 text-[10px] font-medium leading-tight">A new version of Club Youniverse is available. Update now to refresh the airwaves.</p>
                          </div>
                          <button
                            onClick={handleUpdateApp}
                            className="px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white text-[10px] font-black uppercase tracking-widest rounded-lg transition-colors shrink-0"
                          >
                            Reload
                          </button>
                        </div>
                      </div>
                    )}

                    <main className="grow flex flex-col relative w-full h-full">
                      {currentView === "profile" ? (
                        <div className="h-full w-full absolute inset-0">
                          <UserProfileCard
                            userId={profile!.user_id}
                            onClose={() => setCurrentView("club")}
                            isCurrentUser={true}
                            viewerProfile={profile!}
                          />
                        </div>
                      ) : currentView === "leaderboard" ? (
                        <div className="h-full w-full absolute inset-0 z-20">
                          <Leaderboard
                            onClose={() => setCurrentView("club")}
                            onSelectProfile={() => {}}
                            isStandalone={true}
                          />
                        </div>
                      ) : (
                        <div className="h-full w-full overflow-hidden absolute inset-0">
                          <Club 
                            onNavigate={(view) => {
                              setCurrentView(view);
                              if (view === "sidewalk") {
                                window.history.pushState({ view: 'home' }, "", "/");
                                window.dispatchEvent(new PopStateEvent('popstate'));
                              }
                            }} 
                            onSignOut={handleSignOut} 
                            profile={profile!} 
                          />
                        </div>
                      )}
                    </main>

                    {/* FULL WIDTH BOTTOM TICKERS */}
                    <div className="fixed bottom-0 left-0 w-full z-50 pointer-events-none">
                      <DJBanterWidget />
                      <div className="pointer-events-auto">
                        <NowPlay />
                        <Ticker />
                      </div>
                    </div>
                    
                    {/* Removed PresenceAlerts due to noise/spam as requested by user */}
                    
                    <AnimatePresence>
                      {showFeedback && (
                        <FeedbackOverlay 
                          userId={profile!.user_id} 
                          onClose={() => setShowFeedback(false)} 
                        />
                      )}
                    </AnimatePresence>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </RadioProvider>
    </ThemeProvider>
  );
};

export default App;

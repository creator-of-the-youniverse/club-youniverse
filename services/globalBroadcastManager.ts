/**
 * @file Global Broadcast Manager - Singleton service for managing radio state
 * This service ensures continuous 24/7 playback by managing audio state outside
 * the React component lifecycle. It connects to the 'broadcasts' table in Supabase
 * to ensure all clients stay synchronized (Global Pulse).
 */

import { supabase, activeSupabaseUrl, supabaseConfigSource, recoverFromInvalidApiKey } from "./supabaseClient";
import { Song, RadioState } from "../types";
import { PersistentRadioService } from "./PersistentRadioService";
import { LyricService } from "./LyricService";

type EventCallback = (...args: any[]) => void;

const QUERY = "*, current_song:songs!current_song_id(*), next_song:songs!next_song_id(*)";

const MIN_BOX_REPOPULATE_SECONDS = 60;

interface BroadcastState {
  nowPlaying: Song | null;
  nextSong: Song | null;
  radioState: RadioState;
  currentTime: number;
  songStartedAt: string | null;
  volume: number;
  isMuted: boolean;
  isPlaying: boolean;
  leaderId: string | null;
  djBanter: string;
}

export interface RepopulateVoteState {
  roundKey: string;
  voteCount: number;
  requiredVotes: number;
  hasVoted: boolean;
  remainingSec: number | null;
  canRepopulate: boolean;
  isRepopulating: boolean;
}

export interface BoxRoundContributor {
  userId: string;
  username: string;
  contribution: "box_vote" | "repopulate_vote";
  songId?: string;
  songTitle?: string;
  contributedAt: number;
}

/**
 * GlobalBroadcastManager - Singleton class for managing the radio stream
 */
export class GlobalBroadcastManager {
  private static instance: GlobalBroadcastManager | null = null;

  private audioElement: HTMLAudioElement;
  private eventListeners: Map<string, Set<EventCallback>>;
  private state: BroadcastState;
  private timeUpdateInterval: number | null = null;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private dataArray: Uint8Array | null = null;
  private timeDataArray: Uint8Array | null = null;
  private analysisAudio: HTMLAudioElement | null = null;
  private analysisSource: MediaElementAudioSourceNode | null = null;
  private analysisGain: GainNode | null = null;
  private corsSupportCache: Map<string, boolean> = new Map();
  private activeAnalysisConsumers = 0;

  public getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  public getDataArray(): Uint8Array | null {
    return this.dataArray;
  }

  public retainRealtimeAnalysis(): () => void {
    this.activeAnalysisConsumers += 1;
    void this.syncAnalysisAudio();
    return () => {
      this.activeAnalysisConsumers = Math.max(0, this.activeAnalysisConsumers - 1);
      if (this.activeAnalysisConsumers === 0 && this.analysisAudio && !this.analysisAudio.paused) {
        this.analysisAudio.pause();
      }
    };
  }

  public getRealtimeAudioSnapshot(): {
    freqData: Uint8Array | null;
    timeData: Uint8Array | null;
    hasLiveFft: boolean;
    sampleRate: number;
  } {
    if (
      !this.analyser ||
      !this.dataArray ||
      !this.timeDataArray ||
      this.audioElement.paused
    ) {
      return {
        freqData: null,
        timeData: null,
        hasLiveFft: false,
        sampleRate: this.audioContext?.sampleRate || 44100,
      };
    }

    this.analyser.getByteFrequencyData(this.dataArray as any);
    this.analyser.getByteTimeDomainData(this.timeDataArray as any);

    let energySum = 0;
    const limit = Math.min(48, this.dataArray.length);
    for (let i = 0; i < limit; i++) {
      energySum += this.dataArray[i];
    }

    return {
      freqData: this.dataArray,
      timeData: this.timeDataArray,
      hasLiveFft: energySum > 12,
      sampleRate: this.audioContext?.sampleRate || 44100,
    };
  }

  // Leader Election
  private userId: string | null = null;
  private isLeaderLocal: boolean = false;
  private lastLeaderHeartbeatAt: number = 0;
  private activeListenerCount: number = 1;
  private repopulateVotersByRound: Map<string, Set<string>> = new Map();
  private repopulatingRounds: Set<string> = new Set();
  private completedRepopulates: Set<string> = new Set();
  private boxContributorsByCandidateKey: Map<string, Map<string, BoxRoundContributor>> = new Map();
  private heartbeatInterval: number | null = null;
  private conductorInterval: number | null = null;
  private lastCommandId: string | null = null;
  private releasedAt: number = 0; // Timestamp of last voluntary release
  private siteCommandChannel: any = null; // Dedicated broadcast channel for ephemeral commands
  private broadcastChannel: any = null; // Channel for database updates
  private isInitializingGlobalState: boolean = false;
  private broadcastRetryTimer: number | null = null;
  private broadcastRetryCount: number = 0;

  private constructor() {
    // CRITICAL: Check if there's already an audio element playing from a leaked instance
    // (Happens during Vite HMR/Hot Reloads)
    const existingAudio = (globalThis as any).__CLUB_YOUNIVERSE_AUDIO__;
    if (existingAudio) {
      console.log("🛑 GlobalBroadcastManager: Cleaning up leaked audio instance...");
      existingAudio.pause();
      existingAudio.src = "";
      existingAudio.load();
    }

    // Clean up leaked intervals from previous HMR sessions to prevent duplicate Conductor skips
    if ((globalThis as any).__CLUB_YOUNIVERSE_HEARTBEAT__) clearInterval((globalThis as any).__CLUB_YOUNIVERSE_HEARTBEAT__);
    if ((globalThis as any).__CLUB_YOUNIVERSE_CONDUCTOR__) clearInterval((globalThis as any).__CLUB_YOUNIVERSE_CONDUCTOR__);
    if ((globalThis as any).__CLUB_YOUNIVERSE_TIME_UPDATE__) clearInterval((globalThis as any).__CLUB_YOUNIVERSE_TIME_UPDATE__);

    // Create the audio element
    this.audioElement = new Audio();
    this.audioElement.preload = "auto";
    // REMOVED: crossOrigin = "anonymous" for maximum compatibility until needed
    (globalThis as any).__CLUB_YOUNIVERSE_AUDIO__ = this.audioElement;

    // Initialize event listeners map
    this.eventListeners = new Map();

    // Load INITIAL local state (volume/mute only)
    this.state = this.loadLocalState();

    // Set up audio element event handlers
    this.setupAudioHandlers();

    // Start time update interval
    this.startTimeUpdates();

    // Initialize connection to Global State (DB)
    this.initializeGlobalState();

    // Start Leader Election Process
    this.initLeaderElection();

    console.log("🎙️ GlobalBroadcastManager initialized");
  }

  /**
   * Get the singleton instance
   */
  public static getInstance(): GlobalBroadcastManager {
    // During HMR, the static 'instance' might be lost if the module is re-executed,
    // but globalThis persists.
    if (!(globalThis as any).__GLOBAL_BROADCAST_MANAGER_INSTANCE__) {
      (globalThis as any).__GLOBAL_BROADCAST_MANAGER_INSTANCE__ = new GlobalBroadcastManager();
    }
    GlobalBroadcastManager.instance = (globalThis as any).__GLOBAL_BROADCAST_MANAGER_INSTANCE__;
    return GlobalBroadcastManager.instance!;
  }

  private async initLeaderElection() {
    // 1. Get current user ID
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      this.userId = user.id;
      console.log("👤 Authorized as:", this.userId);
      this.startElectionLoop();
    } else {
      // Wait for auth? simple retry for now or listen to auth changes
      supabase.auth.onAuthStateChange((_event, session) => {
        if (session?.user && !this.userId) {
          this.userId = session.user.id;
          console.log("👤 Auth recovered:", this.userId);
          this.startElectionLoop();
        }
      });
    }
  }

  private startElectionLoop() {
    if (this.heartbeatInterval) clearInterval(this.heartbeatInterval);

    // Check for leadership more frequently (2s) to ensure fast recovery
    this.heartbeatInterval = window.setInterval(async () => {
      if (!this.userId) return;
      await this.tryClaimLeadership();
    }, 2000);

    (globalThis as any).__CLUB_YOUNIVERSE_HEARTBEAT__ = this.heartbeatInterval;

    // Run immediately
    this.tryClaimLeadership();
  }

  public getLeaderId() {
    return this.state.leaderId;
  }

  public async claimLeadership(force: boolean = false, previousLeaderId: string | null = null) {
    if (!this.userId) return false;
    this.releasedAt = 0; // Clear any release cooldown
    const now = new Date();

    // Atomic update: If not forcing, we only update if the leader is still who we thought it was
    let query = supabase
      .from("broadcasts")
      .update({
        leader_id: this.userId,
        last_heartbeat: now.toISOString(),
      })
      .eq("id", "00000000-0000-0000-0000-000000000000");

    if (!force && previousLeaderId !== undefined) {
      if (previousLeaderId === null) {
        query = query.is("leader_id", null);
      } else {
        query = query.eq("leader_id", previousLeaderId);
      }
    }

    const { error, data } = await query.select();

    // If data is empty, it means the condition failed (someone else won the race)
    if (!error && data && data.length > 0) {
      // console.debug("👑 Leadership claimed successfully.");
      const wasAlreadyLeader = this.isLeaderLocal;
      this.isLeaderLocal = true;
      this.state.leaderId = this.userId;
      this.emit("leaderIdChanged", this.userId);
      this.emit("leaderChanged", true);
      
      // Ensure we only have ONE loop and ONLY restart if we weren't already leading
      if (!wasAlreadyLeader) {
        this.stopConductorLoop();
        this.startConductorLoop();
      }
      
      await this.fetchAndSync();
      return true;
    } else {
      console.log("📉 Leadership claim failed (race condition lost).");
      return false;
    }
  }

  public async releaseLeadership() {
    if (!this.isLeaderLocal || !this.userId) return;
    const { error } = await supabase
      .from("broadcasts")
      .update({
        leader_id: null,
      })
      .eq("leader_id", this.userId);

    if (!error) {
      console.log("👑 Leadership released voluntarily.");
      this.isLeaderLocal = false;
      this.releasedAt = Date.now(); // Prevent auto-reclaim for a cooldown period
      this.state.leaderId = null;
      this.stopConductorLoop();
      this.emit("leaderIdChanged", null);
      this.emit("leaderChanged", false);
      await this.fetchAndSync();
    }
  }

  private async tryClaimLeadership() {
    try {
      // 1. Fetch current leader status
      const { data, error } = await supabase
        .from("broadcasts")
        .select("leader_id, last_heartbeat")
        .limit(1)
        .single();

      if (error) return;

      const remoteLeaderId = data.leader_id;
      const lastHeartbeat = data.last_heartbeat ? new Date(data.last_heartbeat).getTime() : 0;
      this.lastLeaderHeartbeatAt = lastHeartbeat;
      const isLeaderDead = !remoteLeaderId || (Date.now() - lastHeartbeat > 10000);

      if (this.state.leaderId !== remoteLeaderId) {
        this.state.leaderId = remoteLeaderId;
        this.emit("leaderIdChanged", remoteLeaderId);
      }

      const amILeader = remoteLeaderId === this.userId;

      // AUTO-CLAIM: If there is no leader, or the leader is dead, try to claim it
      // But skip if we just voluntarily released (15s cooldown)
      const releaseCooldown = Date.now() - this.releasedAt < 15000;
      if (isLeaderDead && this.userId && !releaseCooldown) {
        // console.debug("🔦 Leader is missing or dead. Attempting auto-claim...");
        // Auto-claim passes the previousLeaderId to prevent race conditions
        await this.claimLeadership(false, remoteLeaderId);
        return; // Next interval will pick up the change
      }

      if (amILeader) {
        if (!this.isLeaderLocal) {
          // console.debug("👑 I am now the Global Leader.");
          this.isLeaderLocal = true;
          this.emit("leaderChanged", true);
          this.startConductorLoop();

          // RE-CHECK TRIGGERS: If I just became leader, check if there's a trigger waiting
          this.fetchAndSync();
        }
        await supabase
          .from("broadcasts")
          .update({ last_heartbeat: new Date().toISOString() })
          .eq("leader_id", this.userId);
      } else if (this.isLeaderLocal) {
        // Only consider leadership lost if there's actually a different leader assigned
        if (remoteLeaderId && remoteLeaderId !== this.userId) {
          console.log("📉 Leadership lost to:", remoteLeaderId);
          this.isLeaderLocal = false;
          this.stopConductorLoop();
          this.emit("leaderChanged", false);
        }
      }
    } catch (e) {
      console.error("Election error:", e);
    }
  }

  private startConductorLoop() {
    if (this.conductorInterval) clearInterval(this.conductorInterval);
    console.log("👑 GlobalBroadcastManager: Starting Conductor Loop...");

    this.conductorInterval = window.setInterval(async () => {
      if (!this.isLeaderLocal) return;

      try {
        // 1. Health Check (Zombie / Silence Prevention)
        const nextSong = await PersistentRadioService.checkRadioHealth(this.state.nowPlaying);
        if (nextSong) {
          console.log("🛠️ Conductor: Kickstarted station with:", nextSong.title);
          await this.setNowPlaying(nextSong);
        }

        // 2. Voting Simulation
        await PersistentRadioService.runSimulationStep();
      } catch (e) {
        console.error("Conductor error:", e);
      }
    }, 10000); // 10s check

    (globalThis as any).__CLUB_YOUNIVERSE_CONDUCTOR__ = this.conductorInterval;
  }

  private stopConductorLoop() {
    if (this.conductorInterval) {
      console.log("🛑 GlobalBroadcastManager: Stopping Conductor Loop.");
      clearInterval(this.conductorInterval);
      this.conductorInterval = null;
    }
  }

  /**
   * Load volume/mute prefs from localStorage
   */
  private loadLocalState(): BroadcastState {
    let volume = 1;
    let isMuted = false;
    try {
      const stored = localStorage.getItem("club-youniverse-broadcast-state");
      if (stored) {
        const parsed = JSON.parse(stored);
        volume = parsed.volume ?? 1;
        isMuted = parsed.isMuted ?? false;
      }
    } catch (e) {
      console.error(e);
    }

    return {
      nowPlaying: null,
      nextSong: null,
      radioState: "POOL",
      currentTime: 0,
      songStartedAt: null,
      volume,
      isMuted,
      isPlaying: false,
      leaderId: null,
      djBanter: "",
    };
  }


  private scheduleBroadcastReconnect() {
    if (this.broadcastRetryTimer !== null) return;
    const delayMs = Math.min(30000, 5000 * Math.pow(2, Math.min(3, this.broadcastRetryCount)));
    this.broadcastRetryCount += 1;
    console.warn(`📡 Broadcast channel failed. Retrying in ${Math.round(delayMs / 1000)}s...`);
    this.broadcastRetryTimer = window.setTimeout(() => {
      this.broadcastRetryTimer = null;
      void this.initializeGlobalState();
    }, delayMs);
  }

  /**
   * Connect to Supabase for the Source of Truth
   */
  private async initializeGlobalState() {
    if (this.isInitializingGlobalState) return;
    this.isInitializingGlobalState = true;

    try {
      if (this.broadcastRetryTimer !== null) {
        window.clearTimeout(this.broadcastRetryTimer);
        this.broadcastRetryTimer = null;
      }

      console.log(
        `🌍 Initializing Global Broadcast Connection... (${supabaseConfigSource}: ${activeSupabaseUrl})`,
      );

      // 1. Fetch initial state with joined song data
      let data: any = null;
      let { data: primaryData, error } = await supabase
        .from("broadcasts")
        .select(QUERY)
        .limit(1)
        .maybeSingle();

      if (error && recoverFromInvalidApiKey(error)) {
        const retried = await supabase
          .from("broadcasts")
          .select(QUERY)
          .limit(1)
          .maybeSingle();
        primaryData = retried.data;
        error = retried.error;
      }

      if (error) {
        // Fallback query without foreign key alias joins if alias is mismatched
        const { data: fallbackData, error: fallbackError } = await supabase
          .from("broadcasts")
          .select("*")
          .limit(1)
          .maybeSingle();
        data = fallbackData;
        if (!fallbackData) {
          console.warn(
            "📡 Broadcast state unavailable, using local default state.",
            fallbackError?.message || error.message,
          );
        }
      } else {
        data = primaryData;
      }

      if (data) {
        this.syncStateFromRemote(data);
      }

      // 2. Subscribe to Realtime DB changes (for state, songs, leadership)
      if (this.broadcastChannel) {
        const previousBroadcast = this.broadcastChannel;
        this.broadcastChannel = null;
        await supabase.removeChannel(previousBroadcast);
      }

      const nextBroadcastChannel = supabase
        .channel("public:broadcasts")
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "broadcasts" },
          (_payload) => {
            this.fetchAndSync();
          },
        );

      this.broadcastChannel = nextBroadcastChannel;
      nextBroadcastChannel.subscribe((status, err) => {
        if (this.broadcastChannel !== nextBroadcastChannel) return;
        console.log("📡 Broadcast Subscription Status:", status, err || "");
        if (status === "SUBSCRIBED") {
          this.broadcastRetryCount = 0;
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          this.scheduleBroadcastReconnect();
        }
      });

      // 3. Subscribe to dedicated Broadcast channel for ephemeral site commands
      if (this.siteCommandChannel) {
        const previousSiteChannel = this.siteCommandChannel;
        this.siteCommandChannel = null;
        await supabase.removeChannel(previousSiteChannel);
      }

      const nextSiteChannel = supabase
        .channel("site-commands")
        .on("broadcast", { event: "site_command" }, (payload: any) => {
          const cmd = payload.payload;
          if (cmd && cmd.id && cmd.id !== this.lastCommandId) {
            this.lastCommandId = cmd.id;

            if (cmd.type === "dj_banter") {
              this.state.djBanter = cmd.payload?.text || "";
            }

            this.handleIncomingSiteCommand(cmd);
            this.emit("siteCommandReceived", cmd);

            if (this.isLeaderLocal && cmd.type === "skip") {
              this.handleStateTrigger("POOL");
            }
          }
        });

      this.siteCommandChannel = nextSiteChannel;
      nextSiteChannel.subscribe((status: string, err: any) => {
        if (this.siteCommandChannel !== nextSiteChannel) return;
        console.log("📡 Site Command Channel Status:", status, err || "");
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          this.scheduleBroadcastReconnect();
        }
      });
    } finally {
      this.isInitializingGlobalState = false;
    }
  }

  private async fetchAndSync() {
    let data: any = null;
    const { data: primaryData, error } = await supabase
      .from("broadcasts")
      .select(QUERY)
      .limit(1)
      .maybeSingle();

    if (error) {
      const { data: fallbackData } = await supabase
        .from("broadcasts")
        .select("*")
        .limit(1)
        .maybeSingle();
      data = fallbackData;
    } else {
      data = primaryData;
    }

    if (data) {
        this.syncStateFromRemote(data);
    } else {
        // Keep existing state if we fail to fetch new state during a reconnection attempt
        console.warn("📡 Using cached broadcast state due to fetch failure.");
    }
  }

  private syncStateFromRemote(data: any) {
    if (!data) return;
    
    const remoteSong = data.current_song
      ? PersistentRadioService.mapDbToApp(data.current_song)
      : null;
    const nextSong = data.next_song
      ? PersistentRadioService.mapDbToApp(data.next_song)
      : null;
    const remoteState = data.radio_state as RadioState;

    // Sync Radio State
    const actionStates: RadioState[] = ['POOL', 'THE_BOX', 'BOX_WIN', 'REBOOT'];
    const isActionState = actionStates.includes(remoteState);

    if (this.state.radioState !== remoteState || isActionState) {
      if (this.state.radioState !== remoteState) {
        console.log(
          `📻 Global State Update: ${this.state.radioState} -> ${remoteState}`,
        );
        this.state.radioState = remoteState;
        this.emit("radioStateChanged", remoteState);
      }

      // LEADER ACTION: If a trigger state is detected, perform the action
      // DEDUPLICATION: Only process if the update is NEWER than our last processed action
      // or if it's the first time we're seeing an action state.
      const remoteUpdatedAt = data.updated_at ? new Date(data.updated_at).getTime() : 0;
      const alreadyProcessed = (globalThis as any).__LAST_ACTION_TIMESTAMP__ >= remoteUpdatedAt;

      if (this.isLeaderLocal && isActionState && !alreadyProcessed) {
        console.log(`👑 Leader: Processing new action trigger (${remoteState}) at ${data.updated_at}`);
        (globalThis as any).__LAST_ACTION_TIMESTAMP__ = remoteUpdatedAt;
        this.handleStateTrigger(remoteState);
      }
    }

    // Sync Next Song
    if (nextSong?.id !== this.state.nextSong?.id) {
      this.state.nextSong = nextSong;
      this.emit("nextSongChanged", nextSong);
    }

    if (data.song_started_at !== this.state.songStartedAt) {
      this.state.songStartedAt = data.song_started_at || null;
    }
    if (data.last_heartbeat) {
      this.lastLeaderHeartbeatAt = new Date(data.last_heartbeat).getTime();
    }

    // Sync Now Playing
    if (remoteSong?.id !== this.state.nowPlaying?.id) {
      // console.log(`🎵 Global Song Update: ${data.current_song?.title || 'Unknown'}`);
      const mappedSong = data.current_song ? PersistentRadioService.mapDbToApp(data.current_song) : null;
      const offset = this.calculateOffset(data.song_started_at);
      this.setNowPlaying(mappedSong, offset);
    } else {
      // Check for drift > 2 seconds
      const expectedTime = this.calculateOffset(data.song_started_at);

      // Secondary check: if the song started 5 minutes ago and it's a 3 min song, don't just sync, let watchdog handle it.
      // But for drift:
      const drift = Math.abs(this.audioElement.currentTime - expectedTime);

      if (drift > 2 && this.state.isPlaying && !this.isLeaderLocal) {
        this.audioElement.currentTime = expectedTime;
      }
    }

    // Sync Site Commands
    if (data.site_command && data.site_command.id && data.site_command.id !== this.lastCommandId) {
      this.lastCommandId = data.site_command.id;

      // Prevent stale commands from re-triggering on initial load
      const isStale = data.site_command.timestamp && (Date.now() - data.site_command.timestamp > 10000);
      if (!isStale) {
        if (data.site_command.type === "dj_banter") {
          this.state.djBanter = data.site_command.payload?.text || "";
        }
        this.handleIncomingSiteCommand(data.site_command);
        this.emit("siteCommandReceived", data.site_command);
      } else {
        console.log("📡 Ignored stale site command from DB:", data.site_command.type);
      }
    }
  }

  /**
   * handleStateTrigger - Executes logic for Admin Triggers
   */
  private async handleStateTrigger(state: RadioState) {
    console.log(`⚡ Triggering Action: ${state}`);

    switch (state) {
      case 'POOL': // Cycle (Btn P)
      case 'BOX_WIN': // Force Win (Btn W)
        console.log("🎬 Cycle/Win Triggered");
        const nextSong = await PersistentRadioService.handleSongEnded(this.state.nowPlaying);
        if (nextSong) {
          await this.setNowPlaying(nextSong);
        } else {
          // If fallback fails, return to NOW_PLAYING to stop loop
          await this.setRadioState('NOW_PLAYING');
        }
        break;

      case 'THE_BOX': // Refresh Box (Btn B)
        console.log("♻️ Refresh Box Triggered");
        await PersistentRadioService.forceRefreshBox();
        // Return to NOW_PLAYING state after action
        await this.setRadioState('NOW_PLAYING');
        break;

      case 'REBOOT': // Force Nuke (Btn N)
        console.log("☢️ Hard Reset Triggered");
        await PersistentRadioService.hardReset();
        // hardReset sets DB state to POOL, which starts the cycle fresh
        break;

      case 'DJ_TALKING': // Mic Over (Btn M)
        // No action needed besides state change (UI handles overlay)
        break;

      default:
        // Normal states (NOW_PLAYING) don't trigger anything
        break;
    }
  }

  private calculateOffset(startedAt: string): number {
    if (!startedAt) return 0;
    const start = new Date(startedAt).getTime();
    const now = Date.now();
    // Return seconds elapsed
    return Math.max(0, (now - start) / 1000);
  }

  /**
   * Save local preferences
   */
  private saveState(): void {
    try {
      const toSave = {
        volume: this.state.volume,
        isMuted: this.state.isMuted,
      };
      localStorage.setItem(
        "club-youniverse-broadcast-state",
        JSON.stringify(toSave),
      );
    } catch (error) {
      console.error("Failed to save broadcast state", error);
    }
  }

  /**
   * Setup audio listeners
   */
  private setupAudioHandlers(): void {
    this.audioElement.addEventListener("play", () => {
      this.state.isPlaying = true;
      this.emit("playbackStateChanged", true);
      void this.syncAnalysisAudio();
    });
    this.audioElement.addEventListener("pause", () => {
      this.state.isPlaying = false;
      this.emit("playbackStateChanged", false);
      if (this.analysisAudio && !this.analysisAudio.paused) {
        this.analysisAudio.pause();
      }
    });
    this.audioElement.addEventListener("ended", async () => {
      this.state.isPlaying = false;
      if (this.analysisAudio && !this.analysisAudio.paused) {
        this.analysisAudio.pause();
      }
      this.emit("playbackStateChanged", false); // EXPLICIT
      this.emit("songEnded", this.state.nowPlaying);

      // LEADER LOGIC: Handle song end and transition
      if (this.isLeaderLocal) {
        console.log("👑 Leader: Song ended. Transitioning...");

        // 1. Get next song by completing current cycle
        const nextSong = await PersistentRadioService.handleSongEnded(this.state.nowPlaying);

        // 2. Clear current state locally to ensure clean transition
        this.state.nowPlaying = null;
        this.emit("nowPlayingChanged", null);

        // 3. Play the winner
        if (nextSong) {
          await this.setNowPlaying(nextSong);
        }
      }
    });

    // SYNC FIX: Listen to hardware/browser-driven volume changes
    this.audioElement.addEventListener("volumechange", () => {
        const newVol = this.audioElement.volume;
        const newMuted = this.audioElement.muted;

        let changed = false;
        if (this.state.volume !== newVol) {
            this.state.volume = newVol;
            this.emit("volumeChanged", newVol);
            changed = true;
        }
        if (this.state.isMuted !== newMuted) {
            this.state.isMuted = newMuted;
            this.emit("mutedChanged", newMuted);
            changed = true;
        }

        if (changed) {
            this.saveState();
            // console.debug(`🔊 Hardware Volume Sync: Vol=${newVol.toFixed(2)}, Muted=${newMuted}`);
        }
    });
    this.audioElement.addEventListener("error", (e) => {
      const errorDetails = this.audioElement.error;
      console.error("❌ Audio Error Event:", errorDetails ? `Code: ${errorDetails.code}, Message: ${errorDetails.message}` : "Unknown error");

      if (this.isLeaderLocal) {
        console.log("⚠️ Leader: Audio failed to load. Skipping corrupted track in 3s...");
        setTimeout(() => {
          this.handleStateTrigger('POOL');
        }, 3000);
      }
      this.emit("audioError", e);
    });

    this.audioElement.volume = this.state.volume;
    this.audioElement.muted = this.state.isMuted;
    
    // MOBILE FIX: Ensure playsinline for standard compliance
    this.audioElement.setAttribute("playsinline", "true");
    this.audioElement.setAttribute("webkit-playsinline", "true");

    // Initialize Media Session metadata if supported
    this.updateMediaSession();
  }

  private updateMediaSession() {
    if ('mediaSession' in navigator && this.state.nowPlaying) {
      const song = this.state.nowPlaying;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: song.title,
        artist: song.artistName,
        album: 'Club Youniverse',
        artwork: [
          { src: '/icons/icon-192.svg', sizes: '192x192', type: 'image/svg+xml' },
          { src: '/social-cover.png', sizes: '1200x630', type: 'image/png' }
        ]
      });

      // Unified handlers for lock screen controls: Mute instead of Pause for live show
      navigator.mediaSession.setActionHandler('play', () => {
        this.setMuted(false);
        this.play().catch(console.error);
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        this.setMuted(true);
      });
      
      // Explicitly disable skipping from lock screen to maintain live show integrity
      navigator.mediaSession.setActionHandler('nexttrack', null);
      navigator.mediaSession.setActionHandler('previoustrack', null);
    }
  }

  /**
   * Time updates for progress bar
   */
  private startTimeUpdates(): void {
    if (this.timeUpdateInterval) clearInterval(this.timeUpdateInterval);
    this.timeUpdateInterval = window.setInterval(() => {
      if (this.state.isPlaying && this.state.nowPlaying) {
        this.state.currentTime = this.audioElement.currentTime;
        if (
          this.analysisAudio &&
          !this.analysisAudio.paused &&
          Math.abs(this.analysisAudio.currentTime - this.audioElement.currentTime) > 0.35
        ) {
          try {
            this.analysisAudio.currentTime = this.audioElement.currentTime;
          } catch {
            // Ignore seek sync errors while buffering
          }
        }
        this.emit("timeUpdate", this.audioElement.currentTime);
      }
    }, 1000);

    (globalThis as any).__CLUB_YOUNIVERSE_TIME_UPDATE__ = this.timeUpdateInterval;
  }

  // --- PUBLIC API ---

  public get isLeader() {
    return this.isLeaderLocal;
  }

  public async setNowPlaying(
    song: Song | null,
    startOffset: number = 0,
  ): Promise<void> {
    const prevSongId = this.state.nowPlaying?.id;
    const storedVote = song ? this.getStoredLiveVote(song) : undefined;
    const hydratedSong =
      song && storedVote !== undefined && song.userRating === undefined
        ? { ...song, userRating: storedVote }
        : song;

    // Optimistic update
    this.state.nowPlaying = hydratedSong;

    // Consistency: If a song is set, we should be in NOW_PLAYING or DJ_TALKING state
    if (hydratedSong && this.state.radioState !== 'NOW_PLAYING' && this.state.radioState !== 'DJ_TALKING') {
      this.state.radioState = 'NOW_PLAYING';
      this.emit("radioStateChanged", 'NOW_PLAYING');
    }
    if (!song) {
      this.audioElement.pause();
      this.audioElement.removeAttribute("src");
      this.audioElement.load(); // Required to reset the element and stop it from complaining
      this.emit("nowPlayingChanged", null);

      // CRITICAL FIX: If we are clearing the song, we must also reset the state
      // This prevents "NOW_PLAYING" with no song
      if (this.isLeaderLocal) {
        await this.persistBroadcastState(false); // Force update to remove song ID
      }
      return;
    }

    if (!song.audioUrl) {
      console.error("❌ CRITICAL: Attempting to play song with NO AUDIO URL:", song.title);
      return;
    } else {
      // console.log(`🎵 Ready to play: ${song.title} -> ${song.audioUrl}`);
    }

    // CHECK: Is this the same song?
    // We check both the ID and the actual audio source
    const hasCorrectSrc = this.audioElement.src === song.audioUrl;
    const isSameId = prevSongId === song.id;

    if (!hasCorrectSrc) {
      console.log(`🎵 Setting audio source for: ${song.title}`);
      this.audioElement.src = song.audioUrl;
      
      // SYNC HARDENING: Explicitly re-apply volume and muted state after src change
      // Many browsers reset these properties when assigning a new src.
      this.audioElement.volume = this.state.volume;
      this.audioElement.muted = this.state.isMuted;

      // SYNC FIX: Wait for metadata before seeking to the offset
      const onMetadataLoaded = () => {
        // SYNC HARDENING: Some browsers reset volume/muted after load()
        // We re-apply here with a tiny delay to ensure they "stick"
        setTimeout(() => {
            this.audioElement.volume = this.state.volume;
            this.audioElement.muted = this.state.isMuted;
            
            if (startOffset > 0) {
                console.log(`➡️ Syncing to global time: +${startOffset.toFixed(1)}s`);
                this.audioElement.currentTime = startOffset;
            }
        }, 100);
        this.audioElement.removeEventListener("loadedmetadata", onMetadataLoaded);
      };
      this.audioElement.addEventListener("loadedmetadata", onMetadataLoaded);

      // Try to autoplay with robust fallback
      this.play().catch((e) => {
        if (e.name === 'AbortError') return; // Safe to ignore
        
        // BROADEN: Catch more than just NotAllowedError, especially on iOS
        if (e.name === 'NotAllowedError' || e.name === 'SecurityError' || this.audioElement.paused) {
          console.warn("🚫 Autoplay blocked or failed. User interaction required.");
          this.emit("autoplayBlocked", true);
        } else {
          console.warn("Initial playback failed, forcing reload:", e);
          this.audioElement.load();
          this.play().catch(e3 => {
            if (e3.name === 'AbortError') return;
            console.error("Force play (new song) failed:", e3);
            // Final fallback: show the overlay
            this.emit("autoplayBlocked", true);
          });
        }
      });
    } else {
      // console.log(`🔄 Updating metadata for current song: ${song.title}`);

      // FIX: Ensure it's actually playing!
      if (this.audioElement.paused) {
        console.log(`▶️ Attempting to resume playback...`);
        this.play().catch((e) => {
          if (e.name === 'NotAllowedError') {
            this.emit("autoplayBlocked", true);
          } else if (e.name === 'AbortError') {
            // Interrupted by a newer setNowPlaying or load() call - safe to ignore
            return;
          } else {
            console.warn("Simple resume failed, forcing reload:", e);
            this.audioElement.load();
            this.play().catch((e2) => {
              if (e2.name !== 'AbortError') console.error("Force play failed:", e2);
            });
          }
        });
      }
      // If we're already playing, just check for drift
      const expectedTime = startOffset;
      if (
        expectedTime > 0 &&
        Math.abs(this.audioElement.currentTime - expectedTime) > 2
      ) {
        console.log(`🕒 Drift detected, re-syncing: ${this.audioElement.currentTime.toFixed(1)} -> ${expectedTime.toFixed(1)}`);
        this.audioElement.currentTime = expectedTime;
      }
    }

    this.emit("nowPlayingChanged", this.state.nowPlaying);
    
    // Sync with OS Media Session (Lock Screen)
    this.updateMediaSession();

    // PERSIST TO GLOBAL STATE (Only if Leader)
    if (this.isLeaderLocal) {
      // Auto-update Radio State to NOW_PLAYING if we are playing a song
      if (song && this.state.radioState !== 'NOW_PLAYING') {
        this.state.radioState = 'NOW_PLAYING';
        this.emit("radioStateChanged", 'NOW_PLAYING');
      }
      await this.persistBroadcastState(!hasCorrectSrc || !isSameId);
      
      // TRIGGER LYRIC GENERATION:
      // If we are leader, and this song has no lyrics, start processing them async.
      // This ensures all users see lyrics eventually without blocking the start of the song.
      const hasLyrics = song.lyrics && (Array.isArray(song.lyrics) ? song.lyrics.length > 0 : String(song.lyrics).trim().length > 0);
      if (!hasLyrics) {
          console.log(`🎤 Leader: Song "${song.title}" missing lyrics. Initializing VJ Engine...`);
          LyricService.processMissingLyrics(song).catch(e => console.error("VJ Init Error:", e));
      }
    }
  }

  private async persistBroadcastState(newSongStartedAt: boolean = false) {
    // GATEKEEPER: Only Leader can write to DB State!
    if (!this.isLeaderLocal) {
      // console.log("🔒 Not leader. Skipping DB persist.");
      return;
    }

    try {
      const payload: any = {
        current_song_id: this.state.nowPlaying?.id || null,
        next_song_id: this.state.nextSong?.id || null,
        radio_state: this.state.radioState,
        updated_at: new Date().toISOString(),
      };

      if (newSongStartedAt) {
        const startedIso = new Date().toISOString();
        payload.song_started_at = startedIso;
        this.state.songStartedAt = startedIso;
      }

      // Using the '000...000' ID from the SQL setup or generic update
      await supabase
        .from("broadcasts")
        .update(payload)
        .eq("id", "00000000-0000-0000-0000-000000000000");
    } catch (e) {
      console.error("Failed to persist broadcast state:", e);
    }
  }

  public async setRadioState(state: RadioState) {
    const actionStates: RadioState[] = ['POOL', 'THE_BOX', 'BOX_WIN', 'REBOOT'];
    const isActionState = actionStates.includes(state);

    if (this.state.radioState !== state || isActionState) {
      this.state.radioState = state;
      this.emit("radioStateChanged", state);
      if (this.isLeaderLocal && isActionState) {
          this.handleStateTrigger(state);
      }
      await this.persistBroadcastState();
    }
  }

  public getNowPlaying() {
    return this.state.nowPlaying;
  }

  public async sendSiteCommand(type: string, payload: any) {
    const commandId = Math.random().toString(36).substring(2, 15);
    const cmd = { type, payload, timestamp: Date.now(), id: commandId };

    // Fire locally immediately for the sender
    this.lastCommandId = commandId;
    this.emit("siteCommandReceived", cmd);

    try {
      // PRIMARY: Send via Supabase Broadcast channel (instant, ephemeral)
      if (this.siteCommandChannel) {
        await this.siteCommandChannel.send({
          type: "broadcast",
          event: "site_command",
          payload: cmd,
        });
        console.log("📡 Site command sent via broadcast channel:", type);
      }

      // SECONDARY: Also persist to DB as fallback
      await supabase.from("broadcasts").update({
        site_command: cmd
      }).eq("id", "00000000-0000-0000-0000-000000000000");
    } catch (e) {
      console.error("Site Command Failed:", e);
    }
  }
  public getDjBanter() {
    return this.state.djBanter;
  }
  public getNextSong() {
    return this.state.nextSong;
  }
  public async setNextSong(song: Song | null) {
    this.state.nextSong = song;
    this.emit("nextSongChanged", song);
    if (this.isLeaderLocal) {
      await this.persistBroadcastState();
    }
  }
  public getRadioState() {
    return this.state.radioState;
  }
  public getCurrentTime() {
    return this.audioElement.currentTime;
  }
  public getEffectiveDuration(): number {
    const audioDur =
      Number.isFinite(this.audioElement.duration) && this.audioElement.duration > 0
        ? this.audioElement.duration
        : 0;
    const metaDur = this.state.nowPlaying?.durationSec || 0;
    return audioDur > 0 ? audioDur : metaDur;
  }
  public getBoxRemainingSeconds(): number | null {
    if (!this.state.nowPlaying) return null;
    const dur = this.getEffectiveDuration();
    if (dur <= 0) return null;

    const elapsed =
      !this.audioElement.paused && this.audioElement.currentTime > 0
        ? this.audioElement.currentTime
        : this.state.songStartedAt
          ? this.calculateOffset(this.state.songStartedAt)
          : this.audioElement.currentTime;

    return Math.max(0, Math.floor(dur - elapsed));
  }
  public setActiveListenerCount(count: number) {
    const normalized = Math.max(1, Math.floor(count || 1));
    if (this.activeListenerCount !== normalized) {
      this.activeListenerCount = normalized;
      this.emit("repopulateVoteUpdated");
    }
  }
  public getRequiredRepopulateVotes(): number {
    if (this.activeListenerCount <= 1) return 1;
    return Math.min(5, Math.floor(this.activeListenerCount / 2) + 1);
  }
  private isLeaderAlive(): boolean {
    return Boolean(
      this.state.leaderId && Date.now() - this.lastLeaderHeartbeatAt < 12000,
    );
  }
  public getRepopulateVoteState(roundKey: string | null, userId?: string): RepopulateVoteState {
    const remainingSec = this.getBoxRemainingSeconds();
    const requiredVotes = this.getRequiredRepopulateVotes();
    const voters = roundKey ? this.repopulateVotersByRound.get(roundKey) : undefined;
    const voteCount = voters ? voters.size : 0;
    const hasVoted = Boolean(roundKey && userId && voters?.has(userId));
    const isRepopulating = Boolean(roundKey && this.repopulatingRounds.has(roundKey));
    const canRepopulate =
      Boolean(roundKey) &&
      remainingSec !== null &&
      remainingSec >= MIN_BOX_REPOPULATE_SECONDS &&
      !isRepopulating;

    return {
      roundKey: roundKey || "",
      voteCount,
      requiredVotes,
      hasVoted,
      remainingSec,
      canRepopulate,
      isRepopulating,
    };
  }
  public async castRepopulateVote(params: {
    roundKey: string;
    candidateIds: string[];
    voterId: string;
    voterName?: string;
  }): Promise<{
    accepted: boolean;
    reason?: string;
    state: RepopulateVoteState;
  }> {
    const { roundKey, candidateIds, voterId, voterName } = params;
    const remainingSec = this.getBoxRemainingSeconds();

    if (!roundKey || candidateIds.length === 0) {
      return {
        accepted: false,
        reason: "The Box is currently syncing.",
        state: this.getRepopulateVoteState(roundKey, voterId),
      };
    }

    if (remainingSec === null || remainingSec < MIN_BOX_REPOPULATE_SECONDS) {
      return {
        accepted: false,
        reason: "Repopulate is locked with less than 1:00 remaining in the current box.",
        state: this.getRepopulateVoteState(roundKey, voterId),
      };
    }

    if (this.repopulatingRounds.has(roundKey) || this.completedRepopulates.has(roundKey)) {
      return {
        accepted: false,
        reason: "Repopulation is already in progress for this box.",
        state: this.getRepopulateVoteState(roundKey, voterId),
      };
    }

    let voters = this.repopulateVotersByRound.get(roundKey);
    if (!voters) {
      voters = new Set<string>();
      this.repopulateVotersByRound.set(roundKey, voters);
    }

    if (voters.has(voterId)) {
      return {
        accepted: false,
        reason: "You already voted to repopulate this box.",
        state: this.getRepopulateVoteState(roundKey, voterId),
      };
    }

    voters.add(voterId);
    this.addBoxContributorToRound(candidateIds, {
      userId: voterId,
      username: voterName || "",
      contribution: "repopulate_vote",
      contributedAt: Date.now(),
    });
    const requiredVotes = this.getRequiredRepopulateVotes();
    this.emit("repopulateVoteUpdated");

    await this.sendSiteCommand("box_repopulate_vote", {
      roundKey,
      candidateIds,
      voterId,
      voterName,
      voters: Array.from(voters),
      requiredVotes,
      remainingSec,
    });

    if (voters.size >= requiredVotes) {
      await this.coordinateBoxRepopulate(roundKey, candidateIds, true);
    }

    return {
      accepted: true,
      state: this.getRepopulateVoteState(roundKey, voterId),
    };
  }
  private getCandidatePairKey(candidateIds: string[]): string {
    return [...candidateIds].filter(Boolean).sort().join("_");
  }
  private addBoxContributorToRound(
    candidateIds: string[],
    contributor: BoxRoundContributor,
  ) {
    const cleanName = contributor.username.trim();
    if (!cleanName || cleanName.toLowerCase() === "listener") return;
    const key = this.getCandidatePairKey(candidateIds);
    if (!key) return;

    let roundMap = this.boxContributorsByCandidateKey.get(key);
    if (!roundMap) {
      roundMap = new Map<string, BoxRoundContributor>();
      this.boxContributorsByCandidateKey.set(key, roundMap);
      if (this.boxContributorsByCandidateKey.size > 12) {
        const oldestKey = this.boxContributorsByCandidateKey.keys().next().value;
        if (oldestKey !== undefined) {
          this.boxContributorsByCandidateKey.delete(oldestKey);
        }
      }
    }

    roundMap.set(contributor.userId || cleanName.toLowerCase(), {
      ...contributor,
      username: cleanName,
    });
  }
  public getCurrentBoxContributors(candidateIds: string[]): BoxRoundContributor[] {
    const key = this.getCandidatePairKey(candidateIds);
    if (!key) return [];
    const roundMap = this.boxContributorsByCandidateKey.get(key);
    if (!roundMap) return [];
    return Array.from(roundMap.values());
  }
  public async recordBoxSongVote(params: {
    candidateIds: string[];
    songId: string;
    songTitle?: string;
    voterId: string;
    voterName?: string;
  }): Promise<void> {
    const { candidateIds, songId, songTitle, voterId, voterName } = params;
    const cleanName = voterName?.trim() || "";
    if (!cleanName || cleanName.toLowerCase() === "listener") return;
    if (!candidateIds || candidateIds.length === 0) return;

    this.addBoxContributorToRound(candidateIds, {
      userId: voterId,
      username: cleanName,
      contribution: "box_vote",
      songId,
      songTitle,
      contributedAt: Date.now(),
    });

    if (this.siteCommandChannel) {
      try {
        const commandId = Math.random().toString(36).substring(2, 15);
        this.lastCommandId = commandId;
        await this.siteCommandChannel.send({
          type: "broadcast",
          event: "site_command",
          payload: {
            type: "box_song_vote",
            payload: {
              candidateIds,
              songId,
              songTitle,
              voterId,
              voterName: cleanName,
            },
            timestamp: Date.now(),
            id: commandId,
          },
        });
      } catch {
        // Non-critical ephemeral broadcast failure
      }
    }
  }
  private handleIncomingSiteCommand(cmd: any) {
    if (!cmd?.type) return;
    if (cmd.type === "box_repopulate_vote" && cmd.payload?.roundKey) {
      const { roundKey, candidateIds, voterId, voterName, voters } = cmd.payload as {
        roundKey: string;
        candidateIds?: string[];
        voterId?: string;
        voterName?: string;
        voters?: string[];
      };
      let roundVoters = this.repopulateVotersByRound.get(roundKey);
      if (!roundVoters) {
        roundVoters = new Set<string>();
        this.repopulateVotersByRound.set(roundKey, roundVoters);
      }
      if (Array.isArray(voters)) {
        for (const v of voters) {
          if (v) roundVoters.add(v);
        }
      }
      if (voterId) roundVoters.add(voterId);
      if (voterId && voterName && Array.isArray(candidateIds) && candidateIds.length > 0) {
        this.addBoxContributorToRound(candidateIds, {
          userId: voterId,
          username: voterName,
          contribution: "repopulate_vote",
          contributedAt: Date.now(),
        });
      }
      this.emit("repopulateVoteUpdated");

      if (
        this.isLeaderLocal &&
        roundVoters.size >= this.getRequiredRepopulateVotes() &&
        Array.isArray(candidateIds) &&
        candidateIds.length > 0
      ) {
        void this.coordinateBoxRepopulate(roundKey, candidateIds, false);
      }
    } else if (cmd.type === "box_song_vote" && cmd.payload?.voterName) {
      const { candidateIds, songId, songTitle, voterId, voterName } = cmd.payload as {
        candidateIds?: string[];
        songId?: string;
        songTitle?: string;
        voterId?: string;
        voterName?: string;
      };
      if (Array.isArray(candidateIds) && candidateIds.length > 0 && voterName) {
        this.addBoxContributorToRound(candidateIds, {
          userId: voterId || voterName.toLowerCase(),
          username: voterName,
          contribution: "box_vote",
          songId,
          songTitle,
          contributedAt: Date.now(),
        });
      }
    } else if (cmd.type === "box_repopulated" && cmd.payload?.previousRoundKey) {
      const prevKey = String(cmd.payload.previousRoundKey);
      this.completedRepopulates.add(prevKey);
      this.repopulatingRounds.delete(prevKey);
      const colonIdx = prevKey.indexOf(":");
      if (colonIdx !== -1) {
        this.boxContributorsByCandidateKey.delete(prevKey.slice(colonIdx + 1));
      }
      this.emit("boxRepopulated", cmd.payload);
      this.emit("repopulateVoteUpdated");
    }
  }
  private async coordinateBoxRepopulate(
    roundKey: string,
    candidateIds: string[],
    initiatedLocally: boolean,
  ) {
    const remaining = this.getBoxRemainingSeconds();
    if (remaining === null || remaining < MIN_BOX_REPOPULATE_SECONDS) {
      return;
    }
    if (this.repopulatingRounds.has(roundKey) || this.completedRepopulates.has(roundKey)) {
      return;
    }

    const executeRefresh = async () => {
      const recheck = this.getBoxRemainingSeconds();
      if (recheck === null || recheck < MIN_BOX_REPOPULATE_SECONDS) {
        this.repopulatingRounds.delete(roundKey);
        this.emit("repopulateVoteUpdated");
        return;
      }
      this.repopulatingRounds.add(roundKey);
      this.emit("repopulateVoteUpdated");
      try {
        const newSongs = await PersistentRadioService.forceRefreshBox(candidateIds);
        this.completedRepopulates.add(roundKey);
        this.repopulatingRounds.delete(roundKey);
        const payload = {
          previousRoundKey: roundKey,
          newSongs,
          newSongIds: newSongs.map((s) => s.id),
        };
        await this.sendSiteCommand("box_repopulated", payload);
        this.emit("boxRepopulated", payload);
        this.emit("repopulateVoteUpdated");
      } catch (err) {
        console.error("Failed to repopulate The Box:", err);
        this.repopulatingRounds.delete(roundKey);
        this.emit("repopulateVoteUpdated");
      }
    };

    if (this.isLeaderLocal) {
      await executeRefresh();
    } else if (initiatedLocally) {
      // Allow active leader 1.4s to process; fallback locally if no live leader responded
      window.setTimeout(() => {
        if (
          !this.completedRepopulates.has(roundKey) &&
          !this.repopulatingRounds.has(roundKey) &&
          !this.isLeaderAlive()
        ) {
          void executeRefresh();
        }
      }, 1400);
    }
  }
  public isPlaying() {
    return !this.audioElement.paused;
  }

  public getVolume() {
    return this.state.volume;
  }
  public isMuted() {
    return this.state.isMuted;
  }

  private async checkCorsSupport(url: string): Promise<boolean> {
    if (!url) return false;
    if (this.corsSupportCache.has(url)) {
      return this.corsSupportCache.get(url)!;
    }
    try {
      const parsed = new URL(url, window.location.origin);
      if (parsed.origin === window.location.origin || url.startsWith("blob:") || url.startsWith("data:")) {
        this.corsSupportCache.set(url, true);
        return true;
      }
    } catch {
      return false;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 2500);
    try {
      const res = await fetch(url, { method: "HEAD", mode: "cors", signal: controller.signal });
      const ok = res.ok;
      this.corsSupportCache.set(url, ok);
      return ok;
    } catch {
      this.corsSupportCache.set(url, false);
      return false;
    } finally {
      window.clearTimeout(timeoutId);
    }
  }

  private async syncAnalysisAudio() {
    if (this.activeAnalysisConsumers <= 0 || this.audioElement.paused) {
      if (this.analysisAudio && !this.analysisAudio.paused) {
        this.analysisAudio.pause();
      }
      return;
    }

    const songUrl = this.state.nowPlaying?.audioUrl;
    if (!songUrl) return;

    const corsOk = await this.checkCorsSupport(songUrl);
    if (!corsOk || this.activeAnalysisConsumers <= 0 || this.audioElement.paused) {
      if (this.analysisAudio && !this.analysisAudio.paused) {
        this.analysisAudio.pause();
      }
      return;
    }

    await this.ensureAudioContext();
    if (!this.audioContext || !this.analyser || !this.analysisAudio) return;

    if (this.analysisAudio.src !== songUrl) {
      this.analysisAudio.src = songUrl;
      this.analysisAudio.load();
    }

    try {
      const targetTime = this.audioElement.currentTime || 0;
      if (Math.abs(this.analysisAudio.currentTime - targetTime) > 0.35) {
        this.analysisAudio.currentTime = targetTime;
      }
      if (this.analysisAudio.paused) {
        await this.analysisAudio.play();
      }
    } catch {
      // Silent fallback if browser restricts background muted element autoplay
    }
  }

  private async ensureAudioContext() {
    if (!this.audioContext) {
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        this.audioContext = new AudioCtx();
        this.analyser = this.audioContext.createAnalyser();
        this.analyser.fftSize = 512;
        this.analyser.smoothingTimeConstant = 0.78;
        this.dataArray = new Uint8Array(this.analyser.frequencyBinCount);
        this.timeDataArray = new Uint8Array(this.analyser.fftSize);

        // Silent follower <audio> element prevents non-CORS tracks from muting main playback
        this.analysisAudio = new Audio();
        this.analysisAudio.crossOrigin = "anonymous";
        this.analysisAudio.preload = "auto";
        this.analysisAudio.volume = 1;
        this.analysisAudio.muted = false;
        this.analysisAudio.setAttribute("playsinline", "true");
        this.analysisAudio.addEventListener("error", () => {
          if (this.analysisAudio?.src) {
            this.corsSupportCache.set(this.analysisAudio.src, false);
          }
        });

        this.analysisSource = this.audioContext.createMediaElementSource(this.analysisAudio);
        this.analysisGain = this.audioContext.createGain();
        this.analysisGain.gain.value = 0; // Keep audible output muted; pre-gain samples feed AnalyserNode

        this.analysisSource.connect(this.analyser);
        this.analyser.connect(this.analysisGain);
        this.analysisGain.connect(this.audioContext.destination);
      } catch (e) {
        console.warn("AudioContext initialization failed:", e);
      }
    }

    if (this.audioContext && this.audioContext.state === 'suspended') {
      try {
        await this.audioContext.resume();
      } catch (e) {
        console.warn("Failed to resume context:", e);
      }
    }
  }

  public async resumeAudioContext() {
    await this.ensureAudioContext();
    await this.syncAnalysisAudio();
  }

  public async play() {
    if (this.state.nowPlaying) {
      // SHIFT: Don't initialize AudioContext here. Keep it raw for mobile landing page.
      if (this.audioContext && this.audioContext.state === 'suspended') {
        this.audioContext.resume().catch(() => {});
      }

      try {
        // Force load logic
        if (this.audioElement.readyState === 0 && this.audioElement.src) {
          console.log("📥 Loading audio source...");
          this.audioElement.load();
        }
        
        // REMOVED: Force volume/mute for debug (it was overwriting user preferences)
        // this.audioElement.volume = 1;
        // this.audioElement.muted = false;
        
        await this.audioElement.play();
        this.state.isPlaying = true;
        this.emit("playbackStateChanged", true);
        this.updateMediaSession(); // Refresh handlers on state change
      } catch (e: any) {
        if (e.name === 'AbortError') return; // New request is already in progress
        
        console.error("❌ play() failed:", e.name, e.message);
        
        // BROADEN: Detect any block
        if (e.name === 'NotAllowedError' || e.name === 'SecurityError' || this.audioElement.paused) {
          console.warn("🚫 GlobalBroadcastManager: Play blocked. Emitting autoplayBlocked.");
          this.emit("autoplayBlocked", true);
        }
        throw e;
      }
    }
  }

  public getBassIntensity(): number {
    if (!this.analyser || !this.dataArray || this.audioElement.paused) {
      // If we are playing but analyser isn't ready, try to prime it
      if (!this.audioElement.paused && !this.analyser) {
        this.ensureAudioContext();
      }
      return 0;
    }
    this.analyser.getByteFrequencyData(this.dataArray as any);
    // Focus on the first few bins (bass)
    const bassSum = this.dataArray[0] + this.dataArray[1] + this.dataArray[2];
    return bassSum / 765; // Normalize to 0-1
  }

  public pause() {
    if (!this.audioElement.paused) {
      this.audioElement.pause();
      this.state.isPlaying = false;
      this.emit("playbackStateChanged", false);
    }
  }

  public async togglePlay() {
    if (this.audioElement.paused) await this.play();
    else this.pause();
  }

  public seekTo(time: number) {
    this.audioElement.currentTime = time;
    if (this.analysisAudio && !this.analysisAudio.paused) {
      try {
        this.analysisAudio.currentTime = time;
      } catch {
        // Ignore seek errors
      }
    }
  }

  public setVolume(vol: number) {
    this.state.volume = Math.max(0, Math.min(1, vol));
    this.audioElement.volume = this.state.volume;
    this.saveState();
    this.emit("volumeChanged", this.state.volume);
  }

  public setMuted(muted: boolean) {
    this.state.isMuted = muted;
    this.audioElement.muted = muted;
    this.saveState();
    this.emit("mutedChanged", muted);
  }
  
  private getPlayVoteKey(song: Song): string {
    const playToken = song.lastPlayedAt || "live";
    return `cy_live_vote_${song.id}_${playToken}`;
  }

  private getStoredLiveVote(song: Song): number | undefined {
    try {
      const raw = localStorage.getItem(this.getPlayVoteKey(song));
      if (!raw) return undefined;
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 10) {
        return Math.round(parsed);
      }
    } catch {
      // Ignore storage access errors
    }
    return undefined;
  }

  private saveStoredLiveVote(song: Song, stars: number): void {
    try {
      localStorage.setItem(this.getPlayVoteKey(song), String(stars));
    } catch {
      // Ignore storage access errors
    }
  }

  public async castVote(
    stars: number,
  ): Promise<{ isNewVote: boolean; changed: boolean; rating: number } | void> {
    if (!this.state.nowPlaying) return;

    const clampedStars = Math.max(1, Math.min(10, Math.round(stars)));
    const prevRating =
      this.state.nowPlaying.userRating ??
      this.getStoredLiveVote(this.state.nowPlaying);

    if (prevRating === clampedStars) {
      return { isNewVote: false, changed: false, rating: clampedStars };
    }

    const isNewVote = typeof prevRating !== "number" || prevRating < 1;
    const sumDelta = isNewVote ? clampedStars : clampedStars - prevRating;
    const countDelta = isNewVote ? 1 : 0;

    this.saveStoredLiveVote(this.state.nowPlaying, clampedStars);

    // Update local state for immediate UI feedback
    const updatedSong = {
      ...this.state.nowPlaying,
      userRating: clampedStars,
      liveStarsSum: Math.max(0, (this.state.nowPlaying.liveStarsSum || 0) + sumDelta),
      liveStarsCount: Math.max(0, (this.state.nowPlaying.liveStarsCount || 0) + countDelta),
    };
    this.state.nowPlaying = updatedSong;
    this.emit("nowPlayingChanged", updatedSong);

    // Persist delta to DB
    try {
      const { data: current } = await supabase
        .from("songs")
        .select("live_stars_sum, live_stars_count")
        .eq("id", updatedSong.id)
        .single();

      if (current) {
        await supabase
          .from("songs")
          .update({
            live_stars_sum: Math.max(0, (current.live_stars_sum || 0) + sumDelta),
            live_stars_count: Math.max(0, (current.live_stars_count || 0) + countDelta),
          })
          .eq("id", updatedSong.id);
      }
    } catch (e) {
      console.error("Failed to cast live vote:", e);
    }

    return { isNewVote, changed: true, rating: clampedStars };
  }

  public on(event: string, callback: EventCallback) {
    if (!this.eventListeners.has(event))
      this.eventListeners.set(event, new Set());
    this.eventListeners.get(event)!.add(callback);
    return () => this.off(event, callback);
  }

  public off(event: string, callback: EventCallback) {
    const listeners = this.eventListeners.get(event);
    if (listeners) listeners.delete(callback);
  }

  private emit(event: string, ...args: any[]) {
    const listeners = this.eventListeners.get(event);
    if (listeners) {
      listeners.forEach((cb) => {
        try {
          cb(...args);
        } catch (e) {
          console.error(e);
        }
      });
    }
  }

  public destroy() {
    if (this.timeUpdateInterval) clearInterval(this.timeUpdateInterval);
    if (this.heartbeatInterval) clearInterval(this.heartbeatInterval);
    this.audioElement.pause();
    this.eventListeners.clear();
    GlobalBroadcastManager.instance = null;
  }
}

export const getBroadcastManager = () => GlobalBroadcastManager.getInstance();

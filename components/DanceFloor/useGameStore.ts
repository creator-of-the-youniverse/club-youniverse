import { create } from 'zustand';
import { supabase } from '../../services/supabaseClient';

export type Vector3 = { x: number; y: number; z: number };

export interface Player {
  id: string; // "slot-0", "slot-1", etc.
  name?: string;
  color: string;
  position: Vector3 | null;
  energy: number;
  maxEnergy: number;
  isPlaying: boolean;
  controllerId: string | null;
}

export interface ForceField {
  id: string;
  position: Vector3;
  type: 'attractor' | 'repulsor' | 'black_hole';
  ownerId: string;
  createdAt: number;
  color: string;
}

export interface Snapshot {
  time: number;
  players: Record<string, Player>;
  forceFields: Record<string, ForceField>;
}

const DEFAULT_SLOT_CONFIGS = [
  { id: 'slot-0', color: '#ff4444', position: { x: -15, y: 0, z: -15 } },
  { id: 'slot-1', color: '#4488ff', position: { x: 15, y: 0, z: -15 } },
  { id: 'slot-2', color: '#ff8800', position: { x: -15, y: 0, z: 15 } },
  { id: 'slot-3', color: '#44ff88', position: { x: 15, y: 0, z: 15 } },
];

const createInitialPlayers = (): Record<string, Player> => {
  const map: Record<string, Player> = {};
  for (const c of DEFAULT_SLOT_CONFIGS) {
    map[c.id] = {
      id: c.id,
      color: c.color,
      position: c.position,
      energy: 2500,
      maxEnergy: 10000,
      isPlaying: true,
      controllerId: null,
      name: undefined,
    };
  }
  return map;
};

interface GameState {
  myId: string | null;
  mySlotId: string | null;
  players: Record<string, Player>;
  forceFields: Record<string, ForceField>;
  replayPlayers: Record<string, Player> | null;
  replayForceFields: Record<string, ForceField> | null;
  isReplaying: boolean;
  isPlayingReplay: boolean;
  snapshots: Snapshot[];
  replayTime: number; // 0 to 1
  ws: WebSocket | null;
  isConnected: boolean;
  joinError: string | null;
  gameEndTime: number | null;
  timerRunning: boolean;
  isWaiting: boolean;
  waitingEndTime: number | null;
  leaderboard: { name: string; wins: number }[];
  songLeaderboard: { title: string; artist: string; stars: number }[];
  leaderboardTab: 'youniversal' | 'songs';
  setLeaderboardTab: (tab: 'youniversal' | 'songs') => void;
  
  // Actions
  connect: () => void;
  disconnect: () => void;
  claimSlot: (slotId: string, name?: string, userId?: string) => void;
  sendCursor: (position: Vector3) => void;
  addForce: (position: Vector3, type: 'attractor' | 'repulsor') => void;
  transferEnergy: (targetSlotId: string, amount: number) => void;
  resetGame: () => void;
  
  // HUD/Settings
  selectedForceType: 'attractor' | 'repulsor';
  setSelectedForceType: (type: 'attractor' | 'repulsor') => void;
  trailLength: number;
  trailWidth: number;
  setTrailLength: (length: number) => void;
  setTrailWidth: (width: number) => void;
  
  // Replay Actions
  startReplay: () => void;
  stopReplay: () => void;
  setReplayTime: (time: number) => void;
  setIsPlayingReplay: (playing: boolean) => void;
  recordSnapshot: () => void;
  fetchLeaderboard: () => Promise<void>;
}

let localSimulationTimer: NodeJS.Timeout | null = null;

export const useGameStore = create<GameState>((set, get) => ({
  myId: `user-${Math.random().toString(36).substring(2, 9)}`,
  mySlotId: null,
  players: createInitialPlayers(),
  forceFields: {},
  ws: null,
  isConnected: false,
  joinError: null,
  gameEndTime: Date.now() + 10 * 60 * 1000,
  timerRunning: true,
  isWaiting: false,
  waitingEndTime: null,
  leaderboard: [],
  songLeaderboard: [],
  leaderboardTab: 'youniversal',
  setLeaderboardTab: (tab) => set({ leaderboardTab: tab }),
  selectedForceType: 'attractor',
  trailLength: 8,
  trailWidth: 0.2,
  replayPlayers: null,
  replayForceFields: null,
  isReplaying: false,
  isPlayingReplay: false,
  snapshots: [],
  replayTime: 0,

  setSelectedForceType: (type) => set({ selectedForceType: type }),
  setTrailLength: (length) => set({ trailLength: length }),
  setTrailWidth: (width) => set({ trailWidth: width }),

  fetchLeaderboard: async () => {
    try {
      // 1. Fetch Game Leaderboard
      const { data: gameData } = await supabase
        .from('youniversal_leaderboard')
        .select('name, wins')
        .order('wins', { ascending: false })
        .limit(3);
      
      // 2. Fetch Top Songs of the Week
      const { data: songData } = await supabase
        .from('songs')
        .select('title, artist_name, stars')
        .order('stars', { ascending: false })
        .limit(3);

      set({ 
        leaderboard: gameData || [],
        songLeaderboard: (songData || []).map(s => ({
            title: s.title,
            artist: s.artist_name,
            stars: s.stars
        }))
      });
    } catch {
       // Graceful catch for leaderboard fetch
    }
  },

  startReplay: () => {
    const { snapshots } = get();
    if (snapshots.length > 0) {
      set({ 
        isReplaying: true, 
        isPlayingReplay: true, 
        replayTime: 0, 
        replayPlayers: snapshots[0].players, 
        replayForceFields: snapshots[0].forceFields 
      });
    }
  },
  stopReplay: () => set({ isReplaying: false, isPlayingReplay: false, replayPlayers: null, replayForceFields: null }),
  setReplayTime: (time) => {
    const { snapshots } = get();
    if (snapshots.length === 0) return;
    const index = Math.floor(time * (snapshots.length - 1));
    const snapshot = snapshots[index];
    set({ replayTime: time, replayPlayers: snapshot.players, replayForceFields: snapshot.forceFields });
  },
  setIsPlayingReplay: (playing) => set({ isPlayingReplay: playing }),
  recordSnapshot: () => {
    const { players, forceFields, snapshots, isReplaying } = get();
    if (isReplaying) return;
    const newSnapshots = [...snapshots, { time: Date.now(), players: { ...players }, forceFields: { ...forceFields } }];
    if (newSnapshots.length > 600) {
      newSnapshots.shift();
    }
    set({ snapshots: newSnapshots });
  },

  connect: () => {
    const { ws: currentWs } = get();
    if (currentWs && (currentWs.readyState === WebSocket.CONNECTING || currentWs.readyState === WebSocket.OPEN)) {
      return;
    }

    // Start local simulation cleanup loop for fallback
    if (!localSimulationTimer) {
      localSimulationTimer = setInterval(() => {
        const state = get();
        if (state.isReplaying) return;

        const now = Date.now();
        const forceFields = { ...state.forceFields };
        let changed = false;

        // Cleanup expired force fields (> 15s)
        for (const [id, f] of Object.entries(forceFields)) {
          if (now - f.createdAt > 15000) {
            delete forceFields[id];
            changed = true;
          }
        }

        // Slight passive energy boost for offline experience
        const players = { ...state.players };
        for (const [id, p] of Object.entries(players)) {
          if (p.isPlaying && p.energy < p.maxEnergy) {
            players[id] = { ...p, energy: Math.min(p.maxEnergy, p.energy + 1) };
            changed = true;
          }
        }

        if (changed) {
          set({ forceFields, players });
        }
      }, 1000);
    }

    try {
      if (typeof window !== 'undefined' && 'WebSocket' in window) {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${protocol}//${window.location.hostname}:3000`;
        const ws = new WebSocket(wsUrl);

        ws.onopen = () => {
          set({ isConnected: true });
        };

        ws.onerror = () => {
          // Graceful fallback to client-side simulation when standalone server is not on port
          set({ isConnected: false });
        };

        ws.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            
            if (data.type === 'init') {
              set({ 
                myId: data.id, 
                gameEndTime: data.gameEndTime,
                timerRunning: data.timerRunning,
                isWaiting: data.isWaiting || false,
                waitingEndTime: data.waitingEndTime || null
              });
              const playersMap: Record<string, Player> = {};
              let mySlotId = null;

              data.players.forEach((p: Player) => {
                playersMap[p.id] = p;
                if (p.controllerId === data.id) {
                  mySlotId = p.id;
                }
              });
              
              const forcesMap: Record<string, ForceField> = {};
              data.forceFields.forEach((f: ForceField) => {
                forcesMap[f.id] = f;
              });
              
              set({ players: playersMap, forceFields: forcesMap, mySlotId });
            } else if (data.type === 'player_update') {
              set((state) => {
                const p = data.player;
                let newMySlotId = state.mySlotId;
                
                if (p.controllerId === state.myId) {
                   newMySlotId = p.id;
                } else if (state.mySlotId === p.id && p.controllerId !== state.myId) {
                   newMySlotId = null;
                }
                
                return {
                  players: { ...state.players, [p.id]: p },
                  mySlotId: newMySlotId
                };
              });
            } else if (data.type === 'force_added') {
              set((state) => {
                const newForces: Record<string, ForceField> = { ...state.forceFields, [data.force.id]: data.force };
                
                if (data.removedForces) {
                  data.removedForces.forEach((id: string) => delete newForces[id]);
                }
                
                const updates: any = { forceFields: newForces };
                if (data.player) {
                  updates.players = { ...state.players, [data.player.id]: data.player };
                }
                
                return updates;
              });
            } else if (data.type === 'sync') {
              set((state) => {
                const newPlayers: Record<string, Player> = {};
                let newMySlotId = state.mySlotId;
                
                data.players.forEach((p: Player) => {
                  newPlayers[p.id] = p;
                  if (p.controllerId === state.myId) {
                     newMySlotId = p.id;
                  } else if (state.mySlotId === p.id && p.controllerId !== state.myId) {
                     newMySlotId = null;
                  }
                });
                
                const newForces: Record<string, ForceField> = {};
                if (data.forceFields) {
                  data.forceFields.forEach((f: ForceField) => {
                    newForces[f.id] = f;
                  });
                }
                
                return { players: newPlayers, forceFields: newForces, mySlotId: newMySlotId };
              });
            } else if (data.type === 'timer_update') {
              set({ 
                gameEndTime: data.gameEndTime !== undefined ? data.gameEndTime : get().gameEndTime,
                timerRunning: data.running !== undefined ? data.running : get().timerRunning
              });
            } else if (data.type === 'waiting_update') {
              set({
                isWaiting: data.waiting,
                waitingEndTime: data.waitingEndTime || null
              });
            }
          } catch {
            // Ignore malformed WS frames
          }
        };

        ws.onclose = () => {
          set({ isConnected: false });
        };

        set({ ws });
      }
    } catch {
      set({ isConnected: false });
    }
  },

  disconnect: () => {
    const { ws } = get();
    if (ws) {
      try {
        ws.close();
      } catch {
        // Safe close
      }
      set({ ws: null, isConnected: false });
    }
  },

  claimSlot: (slotId: string, name?: string, userId?: string) => {
    const { ws, myId, players } = get();
    if (ws && ws.readyState === WebSocket.OPEN) {
      set({ joinError: null });
      ws.send(JSON.stringify({ type: 'claim_slot', slotId, name, userId }));
      return;
    }

    // Local / Offline fallback claiming
    const targetPlayer = players[slotId];
    if (targetPlayer) {
      const updatedPlayers = { ...players };
      // Release previously claimed slot
      Object.keys(updatedPlayers).forEach((k) => {
        if (updatedPlayers[k].controllerId === myId) {
          updatedPlayers[k] = { ...updatedPlayers[k], controllerId: null, name: undefined };
        }
      });
      updatedPlayers[slotId] = {
        ...targetPlayer,
        controllerId: myId,
        name: name || `GUEST_${(myId || '0000').substring(0, 4).toUpperCase()}`,
      };
      set({ players: updatedPlayers, mySlotId: slotId, joinError: null });
    }
  },

  sendCursor: (position: Vector3) => {
    const { ws, isReplaying, mySlotId, players } = get();
    if (isReplaying) return;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'cursor', position }));
      return;
    }

    // Local fallback
    if (mySlotId && players[mySlotId]) {
      set((state) => ({
        players: {
          ...state.players,
          [mySlotId]: { ...state.players[mySlotId], position },
        },
      }));
    }
  },

  addForce: (position: Vector3, type: 'attractor' | 'repulsor') => {
    const { ws, mySlotId, players, isReplaying, forceFields } = get();
    if (isReplaying || !mySlotId) return;
    const me = players[mySlotId];
    if (!me) return;

    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'add_force', position, forceType: type, color: me.color }));
      return;
    }

    // Local fallback
    const cost = type === 'repulsor' ? 2500 : 500;
    if (me.energy < cost) return;

    const newForce: ForceField = {
      id: `force-${Math.random().toString(36).substring(2, 9)}`,
      position,
      type,
      ownerId: mySlotId,
      createdAt: Date.now(),
      color: me.color,
    };

    const newForces = { ...forceFields, [newForce.id]: newForce };
    set({
      forceFields: newForces,
      players: {
        ...players,
        [mySlotId]: { ...me, energy: me.energy - cost },
      },
    });
  },

  transferEnergy: (targetSlotId: string, amount: number) => {
    const { ws, mySlotId, players } = get();
    if (!mySlotId) return;

    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'transfer_energy', targetSlotId, amount }));
      return;
    }

    // Local fallback
    const sender = players[mySlotId];
    const target = players[targetSlotId];
    if (!sender || !target || sender.energy < amount) return;

    set({
      players: {
        ...players,
        [mySlotId]: { ...sender, energy: sender.energy - amount },
        [targetSlotId]: { ...target, energy: Math.min(target.maxEnergy, target.energy + amount) },
      },
    });
  },

  resetGame: () => {
    const { ws } = get();
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'reset_game' }));
      return;
    }

    // Local fallback
    set({
      players: createInitialPlayers(),
      forceFields: {},
      mySlotId: null,
      gameEndTime: Date.now() + 10 * 60 * 1000,
      timerRunning: true,
      isWaiting: false,
    });
  },
}));


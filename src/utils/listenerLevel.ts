import type React from "react";
import { supabase } from "../../services/supabaseClient";
import type { Profile } from "../../types";

export type ListenerTier =
  | "rookie"
  | "regular"
  | "digger"
  | "tastemaker"
  | "boss"
  | "headliner"
  | "legend";

export interface ListenerLevelInfo {
  level: number;
  rankTitle: string;
  xp: number;
  currentTierMinXp: number;
  nextLevelXp: number;
  progressPct: number;
  votesCast: number;
  uploads: number;
  tier: ListenerTier;
}

const LEVEL_THRESHOLDS: Array<{
  level: number;
  minXp: number;
  title: string;
  tier: ListenerTier;
}> = [
  { level: 1, minXp: 0, title: "Listener", tier: "rookie" },
  { level: 2, minXp: 30, title: "Regular", tier: "regular" },
  { level: 3, minXp: 100, title: "Crate Digger", tier: "digger" },
  { level: 4, minXp: 220, title: "Tastemaker", tier: "tastemaker" },
  { level: 5, minXp: 400, title: "Floor Boss", tier: "boss" },
  { level: 6, minXp: 650, title: "Headliner", tier: "headliner" },
  { level: 7, minXp: 1000, title: "Youniverse Legend", tier: "legend" },
];

export const VOTE_XP = 10;
export const SUBMISSION_XP = 50;

export function calculateListenerLevel(
  votesCast: number = 0,
  uploads: number = 0,
): ListenerLevelInfo {
  const safeVotes = Math.max(0, Math.floor(Number(votesCast) || 0));
  const safeUploads = Math.max(0, Math.floor(Number(uploads) || 0));
  const xp = safeVotes * VOTE_XP + safeUploads * SUBMISSION_XP;

  // Levels 7+ scale every 400 XP above 1000
  if (xp >= 1000) {
    const extraLevels = Math.floor((xp - 1000) / 400);
    const level = 7 + extraLevels;
    const currentTierMinXp = 1000 + extraLevels * 400;
    const nextLevelXp = currentTierMinXp + 400;
    const progressPct = Math.min(
      100,
      Math.round(((xp - currentTierMinXp) / 400) * 100),
    );
    return {
      level,
      rankTitle: level >= 10 ? "Youniverse Icon" : "Youniverse Legend",
      xp,
      currentTierMinXp,
      nextLevelXp,
      progressPct,
      votesCast: safeVotes,
      uploads: safeUploads,
      tier: "legend",
    };
  }

  let matchedIndex = 0;
  for (let i = LEVEL_THRESHOLDS.length - 1; i >= 0; i--) {
    if (xp >= LEVEL_THRESHOLDS[i].minXp) {
      matchedIndex = i;
      break;
    }
  }

  const current = LEVEL_THRESHOLDS[matchedIndex];
  const next = LEVEL_THRESHOLDS[matchedIndex + 1];
  const span = next ? next.minXp - current.minXp : 400;
  const progressPct = next
    ? Math.min(100, Math.round(((xp - current.minXp) / span) * 100))
    : 100;

  return {
    level: current.level,
    rankTitle: current.title,
    xp,
    currentTierMinXp: current.minXp,
    nextLevelXp: next ? next.minXp : current.minXp + 400,
    progressPct,
    votesCast: safeVotes,
    uploads: safeUploads,
    tier: current.tier,
  };
}

export async function incrementListenerStat(
  profile: Profile | null | undefined,
  setProfile: React.Dispatch<React.SetStateAction<Profile | null>> | undefined,
  statField: "votes_cast" | "uploads",
  delta: number = 1,
): Promise<void> {
  if (!profile) return;

  const prevStats = profile.stats || {
    plays: 0,
    uploads: 0,
    votes_cast: 0,
    graveyard_count: 0,
  };

  const nextStats = {
    ...prevStats,
    [statField]: Math.max(0, (prevStats[statField] || 0) + delta),
  };

  if (setProfile) {
    setProfile((prev) =>
      prev
        ? {
            ...prev,
            stats: {
              ...(prev.stats || prevStats),
              [statField]: Math.max(
                0,
                ((prev.stats || prevStats)[statField] || 0) + delta,
              ),
            },
          }
        : prev,
    );
  }

  const isValidUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    profile.user_id || "",
  );

  if (isValidUuid && supabase) {
    try {
      await supabase
        .from("profiles")
        .update({ stats: nextStats })
        .eq("user_id", profile.user_id);
    } catch (e) {
      console.warn("Failed to persist listener stat:", e);
    }
  }
}

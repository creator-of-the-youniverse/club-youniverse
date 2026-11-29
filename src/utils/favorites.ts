import type React from "react";
import { supabase } from "../../services/supabaseClient";
import { PersistentRadioService } from "../../services/PersistentRadioService";
import { DEFAULT_POOL_SONGS } from "../../data/defaultSongs";
import type { Profile, Song } from "../../types";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value?: string | null): value is string {
  return typeof value === "string" && UUID_REGEX.test(value);
}

function getStorageKey(userId?: string | null): string {
  return `cy_user_favorites_${userId || "guest"}`;
}

export function getLocalFavoriteIds(userId?: string | null): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(getStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(parsed.filter((id): id is string => typeof id === "string" && id.length > 0)),
    );
  } catch {
    return [];
  }
}

export function saveLocalFavoriteIds(
  userId: string | null | undefined,
  ids: string[],
): void {
  if (typeof window === "undefined") return;
  try {
    const deduped = Array.from(new Set(ids.filter(Boolean)));
    window.localStorage.setItem(getStorageKey(userId), JSON.stringify(deduped));
  } catch {
    // Ignore storage quota errors
  }
}

export function getImmediateFavoriteIds(
  profile?: Profile | null,
  explicitUserId?: string | null,
): Set<string> {
  const targetUserId = explicitUserId || profile?.user_id;
  const profileIds = Array.isArray(profile?.stats?.favorite_song_ids)
    ? profile.stats.favorite_song_ids
    : [];
  const localIds = getLocalFavoriteIds(targetUserId);
  return new Set([...profileIds, ...localIds]);
}

export async function fetchUserFavoriteIds(
  profile?: Profile | null,
  explicitUserId?: string | null,
): Promise<Set<string>> {
  const merged = getImmediateFavoriteIds(profile, explicitUserId);
  const targetUserId = explicitUserId || profile?.user_id;

  if (isValidUuid(targetUserId) && supabase) {
    try {
      const { data, error } = await supabase
        .from("user_favorites")
        .select("song_id")
        .eq("user_id", targetUserId);

      if (!error && Array.isArray(data)) {
        for (const row of data) {
          if (typeof row?.song_id === "string" && row.song_id) {
            merged.add(row.song_id);
          }
        }
      }
    } catch {
      // Fallback gracefully to profile stats + localStorage
    }
  }

  return merged;
}

export async function resolveFavoriteSongsFromIds(
  songIds: string[],
  existingSongs: Song[] = [],
): Promise<Song[]> {
  const byId = new Map<string, Song>();
  for (const song of existingSongs) {
    if (song?.id) byId.set(song.id, song);
  }

  const missingIds = Array.from(new Set(songIds)).filter(
    (id) => id && !byId.has(id),
  );
  if (missingIds.length === 0) {
    return Array.from(byId.values());
  }

  // Match any fallback/default pool songs first
  for (const fallbackSong of DEFAULT_POOL_SONGS) {
    if (missingIds.includes(fallbackSong.id)) {
      byId.set(fallbackSong.id, fallbackSong);
    }
  }

  const missingUuids = missingIds.filter((id) => !byId.has(id) && isValidUuid(id));
  if (missingUuids.length > 0 && supabase) {
    try {
      const { data, error } = await supabase
        .from("songs")
        .select("*")
        .in("id", missingUuids);

      if (!error && Array.isArray(data)) {
        for (const row of data) {
          const mapped = PersistentRadioService.mapDbToApp(row);
          byId.set(mapped.id, mapped);
        }
      }
    } catch {
      // Ignore query failures and keep resolved songs
    }
  }

  return songIds
    .map((id) => byId.get(id))
    .filter((song): song is Song => Boolean(song));
}

export interface ToggleFavoriteResult {
  isFavorited: boolean;
  favoritesCount: number;
  favoriteIds: string[];
}

export async function toggleFavoriteTrack(params: {
  song: Song;
  profile?: Profile | null;
  setProfile?: React.Dispatch<React.SetStateAction<Profile | null>>;
  knownFavoriteIds?: Set<string>;
  currentlyFavorited?: boolean;
}): Promise<ToggleFavoriteResult> {
  const { song, profile, setProfile, knownFavoriteIds, currentlyFavorited } = params;
  const userId = profile?.user_id;

  const existingIdSet = new Set<string>([
    ...(knownFavoriteIds ? Array.from(knownFavoriteIds) : []),
    ...Array.from(getImmediateFavoriteIds(profile, userId)),
  ]);

  const wasFavorited =
    typeof currentlyFavorited === "boolean"
      ? currentlyFavorited
      : existingIdSet.has(song.id);

  const nextFavorited = !wasFavorited;

  if (nextFavorited) {
    existingIdSet.add(song.id);
  } else {
    existingIdSet.delete(song.id);
  }

  const nextIds = Array.from(existingIdSet);
  const prevStats = profile?.stats || {
    plays: 0,
    uploads: 0,
    votes_cast: 0,
    graveyard_count: 0,
  };
  const currentFavoritesCount = prevStats.favorites ?? 0;
  const nextFavoritesCount = nextFavorited
    ? Math.max(currentFavoritesCount + 1, nextIds.length)
    : Math.max(nextIds.length, Math.max(0, currentFavoritesCount - 1));

  const nextStats = {
    ...prevStats,
    favorites: nextFavoritesCount,
    favorite_song_ids: nextIds,
  };

  saveLocalFavoriteIds(userId, nextIds);

  if (setProfile && profile) {
    setProfile((prev) => {
      if (!prev) return prev;
      const latestStats = prev.stats || prevStats;
      return {
        ...prev,
        stats: {
          ...latestStats,
          favorites: nextFavoritesCount,
          favorite_song_ids: nextIds,
        },
      };
    });
  }

  if (isValidUuid(userId) && supabase) {
    if (isValidUuid(song.id)) {
      try {
        if (nextFavorited) {
          await supabase
            .from("user_favorites")
            .upsert(
              { user_id: userId, song_id: song.id },
              { onConflict: "user_id,song_id" },
            );
        } else {
          await supabase
            .from("user_favorites")
            .delete()
            .eq("user_id", userId)
            .eq("song_id", song.id);
        }
      } catch (err) {
        console.warn("Failed to sync user_favorites row:", err);
      }
    }

    try {
      await supabase
        .from("profiles")
        .update({ stats: nextStats })
        .eq("user_id", userId);
    } catch (err) {
      console.warn("Failed to persist favorites stat on profile:", err);
    }
  }

  return {
    isFavorited: nextFavorited,
    favoritesCount: nextFavoritesCount,
    favoriteIds: nextIds,
  };
}

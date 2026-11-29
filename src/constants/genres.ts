export const SONG_GENRES = [
  "House",
  "Deep House",
  "Techno",
  "Synthwave",
  "Electro",
  "Electronic",
  "Ambient Synth",
  "Space Ambient",
  "Cyberpunk",
  "Hip-Hop",
  "R&B / Soul",
  "Lo-Fi",
  "Pop",
  "Indie / Alt",
  "Drum & Bass",
  "Trap",
  "Experimental",
  "Other",
] as const;

export type SongGenre = (typeof SONG_GENRES)[number];

export interface GenreSonicProfile {
  bpm: number;
  intensity: number;
  primaryRgb: [number, number, number];
  secondaryRgb: [number, number, number];
  accentRgb: [number, number, number];
}

export function normalizeGenre(genre?: string | null): string {
  const cleaned = genre?.trim();
  return cleaned && cleaned.length > 0 ? cleaned : "Uncategorized";
}

export function getGenreSonicProfile(genre?: string | null): GenreSonicProfile {
  const key = (genre || "").trim().toLowerCase();

  if (key.includes("techno") || key.includes("cyberpunk")) {
    return {
      bpm: 132,
      intensity: 1.0,
      primaryRgb: [212, 175, 55],   // Champagne gold
      secondaryRgb: [190, 48, 88],  // Velvet crimson
      accentRgb: [108, 128, 255],   // Indigo steel
    };
  }

  if (key.includes("drum") || key.includes("d&b") || key.includes("trap")) {
    return {
      bpm: 142,
      intensity: 1.05,
      primaryRgb: [224, 159, 62],   // Burnished amber
      secondaryRgb: [176, 42, 72],  // Deep ruby
      accentRgb: [120, 145, 220],   // Cool slate
    };
  }

  if (key.includes("deep house") || key.includes("house")) {
    return {
      bpm: 124,
      intensity: 0.9,
      primaryRgb: [212, 175, 55],   // Champagne gold
      secondaryRgb: [72, 118, 184], // Midnight sapphire
      accentRgb: [214, 124, 92],    // Warm copper
    };
  }

  if (key.includes("synthwave") || key.includes("electro") || key.includes("electronic")) {
    return {
      bpm: 112,
      intensity: 0.85,
      primaryRgb: [218, 165, 85],   // Warm gold
      secondaryRgb: [130, 88, 198], // Nocturnal violet
      accentRgb: [86, 174, 212],    // Ice blue
    };
  }

  if (key.includes("ambient") || key.includes("lo-fi") || key.includes("r&b")) {
    return {
      bpm: 80,
      intensity: 0.62,
      primaryRgb: [198, 166, 100],  // Muted brass
      secondaryRgb: [64, 92, 148],  // Deep twilight
      accentRgb: [128, 108, 156],   // Plum dusk
    };
  }

  return {
    bpm: 108,
    intensity: 0.78,
    primaryRgb: [212, 175, 55],
    secondaryRgb: [88, 106, 164],
    accentRgb: [176, 86, 112],
  };
}

import React from "react";
import { AudioVisualizer } from "./AudioVisualizer";

interface CurbAudioBackdropProps {
  isPlaying: boolean;
  playbackTime: number;
  genre?: string | null;
  energyMode: "live" | "preview" | "idle";
}

export const CurbAudioBackdrop: React.FC<CurbAudioBackdropProps> = ({
  isPlaying,
  playbackTime,
  genre,
  energyMode,
}) => {
  return (
    <AudioVisualizer
      variant="red-carpet"
      isBackground={true}
      intensity={energyMode === "idle" ? 0.45 : 0.92}
      overridePlaying={isPlaying}
      overrideTime={playbackTime}
      overrideGenre={genre}
      preferLiveWebAudio={energyMode !== "preview"}
      className="fixed inset-0 z-0 pointer-events-none select-none"
    />
  );
};

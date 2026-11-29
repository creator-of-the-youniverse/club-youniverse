import React, { useContext } from "react";
import { RadioContext } from "../contexts/AudioPlayerContext";
import { VolumeX, Volume1, Volume2 } from "lucide-react";

interface VolumeControlProps {
  showPercentage?: boolean;
  compact?: boolean;
}

export const VolumeControl: React.FC<VolumeControlProps> = ({
  showPercentage = true,
  compact = false,
}) => {
  const context = useContext(RadioContext);
  if (!context) return null;

  const { volume, setVolume, isMuted, setMuted } = context;
  const effectiveVolume = isMuted ? 0 : Math.max(0, Math.min(1, volume));
  const volumePercent = Math.round(effectiveVolume * 100);

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newVolume = parseFloat(e.target.value);
    setVolume(newVolume);
    if (newVolume > 0 && isMuted) {
      setMuted(false);
    }
  };

  const toggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isMuted) {
      if (volume <= 0) {
        setVolume(0.5);
      }
      setMuted(false);
    } else {
      setMuted(true);
    }
  };

  return (
    <div
      className="flex items-center gap-2 shrink-0"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={toggleMute}
        className="w-6 h-6 flex items-center justify-center rounded-md text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
        aria-label={isMuted || effectiveVolume === 0 ? "Unmute station audio" : "Mute station audio"}
        title={isMuted || effectiveVolume === 0 ? "Unmute station audio" : "Mute station audio"}
      >
        {isMuted || effectiveVolume === 0 ? (
          <VolumeX size={14} className="text-zinc-400" />
        ) : effectiveVolume < 0.5 ? (
          <Volume1 size={14} className="text-purple-300" />
        ) : (
          <Volume2 size={14} className="text-purple-300" />
        )}
      </button>

      <div
        className={`relative flex items-center h-5 ${
          compact ? "w-16 sm:w-20" : "w-20 sm:w-28"
        } group/slider`}
      >
        {/* Background track */}
        <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden pointer-events-none">
          <div
            className={`h-full rounded-full transition-[width] duration-75 ${
              isMuted
                ? "bg-zinc-500/60"
                : "bg-linear-to-r from-purple-500 to-cyan-400"
            }`}
            style={{ width: `${volumePercent}%` }}
          />
        </div>

        {/* Visual thumb */}
        <div
          className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-white shadow-[0_0_8px_rgba(168,85,247,0.65)] pointer-events-none transition-transform duration-100 group-hover/slider:scale-110 ${
            isMuted ? "opacity-50" : "opacity-100"
          }`}
          style={{ left: `${volumePercent}%` }}
        />

        {/* Native accessible range input */}
        <input
          type="range"
          min="0"
          max="1"
          step="0.01"
          value={effectiveVolume}
          onChange={handleVolumeChange}
          aria-label="Global station volume"
          aria-valuetext={`${volumePercent}%`}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />
      </div>

      {showPercentage && (
        <span className="hidden sm:inline-block w-8 text-right text-[10px] font-mono tabular-nums text-zinc-400 whitespace-nowrap shrink-0">
          {volumePercent}%
        </span>
      )}
    </div>
  );
};

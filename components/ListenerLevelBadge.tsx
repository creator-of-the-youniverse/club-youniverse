import React from "react";
import type { ListenerLevelInfo, ListenerTier } from "../src/utils/listenerLevel";

interface ListenerLevelBadgeProps {
  info: ListenerLevelInfo;
  compact?: boolean;
  className?: string;
}

const TIER_STYLES: Record<ListenerTier, string> = {
  rookie: "text-zinc-300 border-zinc-600/50 bg-zinc-900/70",
  regular: "text-emerald-300 border-emerald-500/40 bg-emerald-500/15",
  digger: "text-cyan-300 border-cyan-500/45 bg-cyan-500/15",
  tastemaker: "text-purple-300 border-purple-500/45 bg-purple-500/15",
  boss: "text-rose-300 border-rose-500/45 bg-rose-500/15",
  headliner: "text-amber-300 border-amber-500/50 bg-amber-500/15",
  legend: "text-[#F5E1A4] border-[#E5C158]/60 bg-[#E5C158]/20",
};

export const ListenerLevelBadge: React.FC<ListenerLevelBadgeProps> = ({
  info,
  compact = false,
  className = "",
}) => {
  const styleClass = TIER_STYLES[info.tier] || TIER_STYLES.rookie;
  const tooltip = `Level ${info.level} · ${info.rankTitle} (${info.votesCast} votes · ${info.uploads} submissions · ${info.xp} XP)`;

  return (
    <span
      title={tooltip}
      aria-label={tooltip}
      className={`inline-flex items-center gap-1 rounded border font-mono uppercase tracking-wider leading-none shrink-0 tabular-nums ${
        compact
          ? "px-1 py-0.5 text-[7px] font-bold"
          : "px-1.5 py-0.5 text-[8px] font-black"
      } ${styleClass} ${className}`.trim()}
    >
      <span>LVL {info.level}</span>
      {!compact && (
        <>
          <span className="opacity-45">·</span>
          <span>{info.rankTitle}</span>
        </>
      )}
    </span>
  );
};

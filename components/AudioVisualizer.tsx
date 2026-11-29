/**
 * @file AudioVisualizer - Real-Time Web Audio API Visualizer
 * Connects to GlobalBroadcastManager's AnalyserNode for live FFT frequency bands,
 * time-domain waveform, and adaptive beat-onset detection.
 * - variant="club" (default): Nocturnal club aurora waves, beat shockwave rings,
 *   56-band mirrored FFT spectrum, and live oscilloscope waveform.
 * - variant="red-carpet" (Curbside only): Red Carpet premiere runway, brass stanchions
 *   & velvet ropes, sweeping spotlights, carpet pulse waves, and paparazzi flashbulbs.
 */

import React, { useContext, useEffect, useRef } from "react";
import { RadioContext } from "../contexts/AudioPlayerContext";
import { getBroadcastManager } from "../services/globalBroadcastManager";
import { getGenreSonicProfile } from "../src/constants/genres";

export type AudioVisualizerVariant = "club" | "red-carpet";

interface AudioVisualizerProps {
  variant?: AudioVisualizerVariant;
  isBackground?: boolean;
  intensity?: number;
  volume?: number;
  className?: string;
  overridePlaying?: boolean;
  overrideTime?: number;
  overrideGenre?: string | null;
  preferLiveWebAudio?: boolean;
}

interface FlashBulb {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  radius: number;
  angle: number;
  hue: "gold" | "white" | "crimson";
}

interface PulseWave {
  progress: number; // 0 -> 1
  strength: number;
}

interface EmberParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  tint: number; // 0 = primary, 1 = secondary, 2 = accent/gold
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export const AudioVisualizer: React.FC<AudioVisualizerProps> = ({
  variant = "club",
  isBackground = true,
  intensity = 1.0,
  volume,
  className = "",
  overridePlaying,
  overrideTime,
  overrideGenre,
  preferLiveWebAudio = true,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const radioContext = useContext(RadioContext);

  const propsRef = useRef({
    variant,
    intensity,
    volume: volume ?? radioContext?.volume ?? 0.8,
    isMuted: radioContext?.isMuted ?? false,
    isPlaying:
      overridePlaying ??
      radioContext?.isPlaying ??
      getBroadcastManager().isPlaying(),
    currentTime:
      overrideTime ??
      radioContext?.currentTime ??
      getBroadcastManager().getCurrentTime(),
    genre:
      overrideGenre ??
      radioContext?.nowPlaying?.genre ??
      getBroadcastManager().getNowPlaying()?.genre ??
      "",
    hasOverride: overridePlaying !== undefined,
    preferLiveWebAudio,
    lastSyncAt: performance.now(),
  });

  useEffect(() => {
    const bm = getBroadcastManager();
    propsRef.current = {
      variant,
      intensity,
      volume: volume ?? radioContext?.volume ?? bm.getVolume() ?? 0.8,
      isMuted: radioContext?.isMuted ?? bm.isMuted(),
      isPlaying:
        overridePlaying !== undefined
          ? overridePlaying
          : (radioContext?.isPlaying ?? bm.isPlaying()),
      currentTime:
        overrideTime !== undefined
          ? overrideTime
          : (radioContext?.currentTime ?? bm.getCurrentTime()),
      genre:
        overrideGenre !== undefined
          ? (overrideGenre || "")
          : (radioContext?.nowPlaying?.genre ?? bm.getNowPlaying()?.genre ?? ""),
      hasOverride: overridePlaying !== undefined,
      preferLiveWebAudio,
      lastSyncAt: performance.now(),
    };
  }, [
    variant,
    intensity,
    volume,
    overridePlaying,
    overrideTime,
    overrideGenre,
    preferLiveWebAudio,
    radioContext?.volume,
    radioContext?.isMuted,
    radioContext?.isPlaying,
    radioContext?.currentTime,
    radioContext?.nowPlaying?.genre,
  ]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const bm = getBroadcastManager();
    const releaseAnalysis = bm.retainRealtimeAnalysis();

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let rafId = 0;
    let width = container.clientWidth || window.innerWidth;
    let height = container.clientHeight || window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = container.clientWidth || window.innerWidth;
      height = container.clientHeight || window.innerHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener("resize", resize);
    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(resize)
        : null;
    resizeObserver?.observe(container);

    // Beat detector & multi-band state
    const energyHistory: number[] = new Array(28).fill(0.08);
    let historyIdx = 0;
    let lastBeatAt = 0;
    let lastFlashAt = 0;
    let beatImpulse = 0;

    let smoothSubBass = 0;
    let smoothBass = 0;
    let smoothLowMid = 0;
    let smoothHighMid = 0;
    let smoothTreble = 0;
    let smoothRms = 0;
    let phase = 0;
    let lastFrameAt = performance.now();
    let smoothPrimary: [number, number, number] = [212, 175, 55];
    let smoothSecondary: [number, number, number] = [92, 118, 224];
    let smoothAccent: [number, number, number] = [184, 72, 152];

    const spectrumBands = new Float32Array(56);
    const waveformSamples = new Float32Array(96);
    const flashes: FlashBulb[] = [];
    const pulseWaves: PulseWave[] = [];
    const embers: EmberParticle[] = Array.from({ length: 42 }, () => ({
      x: Math.random(),
      y: Math.random(),
      vx: (Math.random() - 0.5) * 0.014,
      vy: -(0.015 + Math.random() * 0.035),
      size: 1 + Math.random() * 2.2,
      alpha: 0.2 + Math.random() * 0.5,
      tint: Math.random(),
    }));

    const spawnFlash = (side?: "left" | "right") => {
      const chooseLeft = side ? side === "left" : Math.random() < 0.5;
      const horizonY = height * 0.56;
      const t = 0.22 + Math.random() * 0.72; // Depth along rope
      const y = lerp(horizonY + 8, height * 0.94, t);
      const halfCarpetW = lerp(width * 0.05, width * 0.44, Math.pow(t, 1.15));
      const xOffset = halfCarpetW + 18 + Math.random() * Math.max(36, width * 0.14);
      const x = chooseLeft
        ? clamp(width * 0.5 - xOffset, 24, width * 0.46)
        : clamp(width * 0.5 + xOffset, width * 0.54, width - 24);

      flashes.push({
        x,
        y,
        life: 0,
        maxLife: 0.22 + Math.random() * 0.22,
        radius: 18 + Math.random() * 34,
        angle: Math.random() * Math.PI,
        hue: Math.random() > 0.68 ? "gold" : Math.random() > 0.25 ? "white" : "crimson",
      });
      if (flashes.length > 18) flashes.shift();
    };

    const sampleBandAverage = (
      data: Uint8Array,
      sampleRate: number,
      minHz: number,
      maxHz: number,
    ): number => {
      const nyquist = sampleRate / 2;
      const startBin = Math.max(0, Math.floor((minHz / nyquist) * data.length));
      const endBin = Math.min(data.length - 1, Math.ceil((maxHz / nyquist) * data.length));
      if (endBin <= startBin) return data[startBin] / 255;
      let sum = 0;
      for (let i = startBin; i <= endBin; i++) {
        sum += data[i];
      }
      return sum / ((endBin - startBin + 1) * 255);
    };

    const drawFrame = (now: number) => {
      const dt = Math.min((now - lastFrameAt) / 1000, 0.05);
      lastFrameAt = now;

      const state = propsRef.current;
      const isRedCarpet = state.variant === "red-carpet";
      const livePlaying = state.hasOverride
        ? state.isPlaying
        : bm.isPlaying() || state.isPlaying;
      const effectiveVolume = state.isMuted ? 0.18 : clamp(state.volume, 0.15, 1.0);
      const masterIntensity = clamp(state.intensity, 0.2, 1.5);
      const sonicProfile = getGenreSonicProfile(state.genre);

      // Smoothly interpolate genre palette for club aurora & accents
      const colorRate = Math.min(1, dt * 3.0);
      for (let i = 0; i < 3; i++) {
        smoothPrimary[i] = lerp(smoothPrimary[i], sonicProfile.primaryRgb[i], colorRate);
        smoothSecondary[i] = lerp(smoothSecondary[i], sonicProfile.secondaryRgb[i], colorRate);
        smoothAccent[i] = lerp(smoothAccent[i], sonicProfile.accentRgb[i], colorRate);
      }
      const pRgb = `${Math.round(smoothPrimary[0])}, ${Math.round(smoothPrimary[1])}, ${Math.round(smoothPrimary[2])}`;
      const sRgb = `${Math.round(smoothSecondary[0])}, ${Math.round(smoothSecondary[1])}, ${Math.round(smoothSecondary[2])}`;
      const aRgb = `${Math.round(smoothAccent[0])}, ${Math.round(smoothAccent[1])}, ${Math.round(smoothAccent[2])}`;

      // 1. Read real-time Web Audio API data from GlobalBroadcastManager
      const snapshot =
        livePlaying && state.preferLiveWebAudio
          ? bm.getRealtimeAudioSnapshot()
          : { hasLiveFft: false, freqData: null, timeData: null, sampleRate: 44100 };

      let rawSubBass = 0;
      let rawBass = 0;
      let rawLowMid = 0;
      let rawHighMid = 0;
      let rawTreble = 0;
      let rawRms = 0;

      if (snapshot.hasLiveFft && snapshot.freqData && snapshot.timeData) {
        const freq = snapshot.freqData;
        const time = snapshot.timeData;
        const sr = snapshot.sampleRate;

        rawSubBass = sampleBandAverage(freq, sr, 20, 85);
        rawBass = sampleBandAverage(freq, sr, 85, 250);
        rawLowMid = sampleBandAverage(freq, sr, 250, 1100);
        rawHighMid = sampleBandAverage(freq, sr, 1100, 4200);
        rawTreble = sampleBandAverage(freq, sr, 4200, 14000);
        rawRms =
          rawSubBass * 0.3 +
          rawBass * 0.28 +
          rawLowMid * 0.2 +
          rawHighMid * 0.14 +
          rawTreble * 0.08;

        // Logarithmic mapping into 56 display spectrum bars
        for (let i = 0; i < spectrumBands.length; i++) {
          const norm = i / (spectrumBands.length - 1);
          const logIndex = Math.min(
            freq.length - 1,
            Math.floor(Math.pow(norm, 1.65) * (freq.length * 0.72)),
          );
          const val = (freq[logIndex] / 255) * (0.65 + 0.5 * effectiveVolume);
          spectrumBands[i] = lerp(spectrumBands[i], val, Math.min(1, dt * 16));
        }

        // Downsample real-time oscilloscope waveform
        for (let i = 0; i < waveformSamples.length; i++) {
          const idx = Math.floor((i / waveformSamples.length) * time.length);
          const normalized = (time[idx] - 128) / 128;
          waveformSamples[i] = lerp(waveformSamples[i], normalized, Math.min(1, dt * 22));
        }
      } else if (livePlaying) {
        // Fallback synthesis locked to track time & genre BPM when external CDN blocks CORS FFT or previewing
        const elapsedSinceSync = (now - state.lastSyncAt) / 1000;
        const audioClock = state.hasOverride
          ? state.currentTime + elapsedSinceSync
          : bm.getCurrentTime() || state.currentTime + elapsedSinceSync;
        const beatsPerSec = sonicProfile.bpm / 60;
        const beatPhase = audioClock * beatsPerSec;

        const kick = Math.pow(Math.max(0, Math.cos(beatPhase * Math.PI * 2)), 7);
        const offbeatSnare = Math.pow(Math.max(0, Math.sin(beatPhase * Math.PI)), 10);
        const hiHat = Math.pow(Math.max(0, Math.sin(beatPhase * Math.PI * 4)), 6);

        rawSubBass = clamp(0.18 + kick * 0.72 * sonicProfile.intensity, 0, 1);
        rawBass = clamp(0.16 + kick * 0.64 + offbeatSnare * 0.2, 0, 1);
        rawLowMid = clamp(0.18 + 0.28 * (0.5 + 0.5 * Math.sin(beatPhase * 1.5)) + offbeatSnare * 0.35, 0, 1);
        rawHighMid = clamp(0.14 + offbeatSnare * 0.52 + 0.16 * Math.cos(beatPhase * 3.1), 0, 1);
        rawTreble = clamp(0.12 + hiHat * 0.58 + offbeatSnare * 0.3, 0, 1);
        rawRms = (rawSubBass + rawBass + rawLowMid + rawHighMid + rawTreble) / 5;

        for (let i = 0; i < spectrumBands.length; i++) {
          const norm = i / (spectrumBands.length - 1);
          const bandEnergy =
            norm < 0.25
              ? rawSubBass
              : norm < 0.5
                ? rawBass
                : norm < 0.75
                  ? rawLowMid
                  : rawTreble;
          const shimmer = 0.65 + 0.35 * Math.sin(i * 0.7 + beatPhase * 4.2);
          spectrumBands[i] = lerp(
            spectrumBands[i],
            clamp(bandEnergy * shimmer * effectiveVolume, 0.04, 1),
            Math.min(1, dt * 12),
          );
        }

        for (let i = 0; i < waveformSamples.length; i++) {
          const t = (i / waveformSamples.length) * Math.PI * 6;
          const sample =
            Math.sin(t + beatPhase * 5) * (0.18 + rawBass * 0.45) +
            Math.cos(t * 2.4 - beatPhase * 9) * (0.08 + rawTreble * 0.28);
          waveformSamples[i] = lerp(waveformSamples[i], sample, Math.min(1, dt * 16));
        }
      } else {
        // Calm standby ambiance
        for (let i = 0; i < spectrumBands.length; i++) {
          const idle = 0.04 + 0.025 * Math.sin(i * 0.35 + phase * 1.4);
          spectrumBands[i] = lerp(spectrumBands[i], idle, Math.min(1, dt * 5));
        }
        for (let i = 0; i < waveformSamples.length; i++) {
          const idleW = 0.03 * Math.sin((i / waveformSamples.length) * Math.PI * 4 + phase * 1.2);
          waveformSamples[i] = lerp(waveformSamples[i], idleW, Math.min(1, dt * 6));
        }
      }

      // 2. Smooth multi-band envelopes & adaptive beat-onset detection
      smoothSubBass = lerp(smoothSubBass, rawSubBass * effectiveVolume, Math.min(1, dt * 14));
      smoothBass = lerp(smoothBass, rawBass * effectiveVolume, Math.min(1, dt * 14));
      smoothLowMid = lerp(smoothLowMid, rawLowMid * effectiveVolume, Math.min(1, dt * 11));
      smoothHighMid = lerp(smoothHighMid, rawHighMid * effectiveVolume, Math.min(1, dt * 11));
      smoothTreble = lerp(smoothTreble, rawTreble * effectiveVolume, Math.min(1, dt * 16));
      smoothRms = lerp(smoothRms, rawRms * effectiveVolume, Math.min(1, dt * 10));

      const instantBeatEnergy = rawSubBass * 0.62 + rawBass * 0.38;
      const rollingAvg =
        energyHistory.reduce((acc, v) => acc + v, 0) / energyHistory.length;
      energyHistory[historyIdx] = instantBeatEnergy;
      historyIdx = (historyIdx + 1) % energyHistory.length;

      const beatCooldownMs = Math.max(230, (60000 / Math.max(90, sonicProfile.bpm)) * 0.58);
      if (
        livePlaying &&
        instantBeatEnergy > Math.max(0.24, rollingAvg * 1.28) &&
        now - lastBeatAt > beatCooldownMs
      ) {
        lastBeatAt = now;
        beatImpulse = 1.0;
        pulseWaves.push({ progress: 0, strength: clamp(instantBeatEnergy, 0.45, 1.0) });
        if (pulseWaves.length > 8) pulseWaves.shift();

        if (isRedCarpet && !reducedMotion && Math.random() < 0.75) {
          spawnFlash();
        }
      } else {
        beatImpulse = Math.max(0, beatImpulse - dt * 3.4);
      }

      // Treble spikes trigger paparazzi flashes strictly in Red Carpet Curbside mode
      if (
        isRedCarpet &&
        livePlaying &&
        !reducedMotion &&
        rawTreble > 0.44 &&
        now - lastFlashAt > 190
      ) {
        lastFlashAt = now;
        spawnFlash();
      }

      if (!reducedMotion) {
        phase += dt * (livePlaying ? 0.8 + smoothRms * 1.8 : 0.22);
      }

      // Update transient animations
      for (let i = pulseWaves.length - 1; i >= 0; i--) {
        pulseWaves[i].progress += dt * (0.72 + smoothBass * 0.55);
        if (pulseWaves[i].progress >= 1.05) {
          pulseWaves.splice(i, 1);
        }
      }

      for (let i = flashes.length - 1; i >= 0; i--) {
        flashes[i].life += dt;
        if (flashes[i].life >= flashes[i].maxLife) {
          flashes.splice(i, 1);
        }
      }

      // === RENDER SCENE ===
      const horizonY = height * (isRedCarpet ? 0.54 : 0.52);
      const centerX = width * 0.5;

      if (isRedCarpet) {
        // ============================================================
        // CURBSIDE ONLY: RED CARPET PREMIERE STAGE
        // ============================================================
        const topCarpetHalfW = clamp(width * 0.045, 28, 72);
        const bottomCarpetHalfW = clamp(width * 0.34, 150, 480);

        // A. Obsidian-Crimson Night Backdrop
        const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
        skyGrad.addColorStop(0, "#040205");
        skyGrad.addColorStop(0.5, "#0D0409");
        skyGrad.addColorStop(0.75, "#15050B");
        skyGrad.addColorStop(1, "#070204");
        ctx.fillStyle = skyGrad;
        ctx.fillRect(0, 0, width, height);

        // B. Stage Horizon Ambient Glow (Sub-bass + Beat Reactive)
        const haloRadius = Math.max(width, height) * (0.42 + beatImpulse * 0.09 + smoothSubBass * 0.14);
        const haloGrad = ctx.createRadialGradient(centerX, horizonY, 4, centerX, horizonY, haloRadius);
        haloGrad.addColorStop(
          0,
          `rgba(229, 193, 88, ${(0.14 + beatImpulse * 0.18 + smoothBass * 0.14) * masterIntensity})`,
        );
        haloGrad.addColorStop(
          0.28,
          `rgba(185, 28, 62, ${(0.18 + smoothBass * 0.22) * masterIntensity})`,
        );
        haloGrad.addColorStop(0.68, `rgba(74, 8, 24, ${0.1 * masterIntensity})`);
        haloGrad.addColorStop(1, "rgba(5, 2, 5, 0)");
        ctx.fillStyle = haloGrad;
        ctx.fillRect(0, 0, width, height);

        // C. Sweeping Hollywood Premiere Searchlights (Low-Mid & Beat Driven)
        const drawSearchlight = (
          originX: number,
          originY: number,
          baseAngle: number,
          swing: number,
          beamColor: string,
        ) => {
          const sweep = reducedMotion
            ? baseAngle
            : baseAngle + Math.sin(phase * 0.72 + swing) * (0.34 + smoothLowMid * 0.22);
          const beamLength = Math.max(width, height) * 1.15;
          const spread = 0.095 + smoothLowMid * 0.08 + beatImpulse * 0.04;

          const x1 = originX + Math.cos(sweep - spread) * beamLength;
          const y1 = originY + Math.sin(sweep - spread) * beamLength;
          const x2 = originX + Math.cos(sweep + spread) * beamLength;
          const y2 = originY + Math.sin(sweep + spread) * beamLength;

          const beamGrad = ctx.createLinearGradient(
            originX,
            originY,
            originX + Math.cos(sweep) * beamLength * 0.78,
            originY + Math.sin(sweep) * beamLength * 0.78,
          );
          const beamAlpha = (0.065 + smoothLowMid * 0.12 + beatImpulse * 0.07) * masterIntensity;
          beamGrad.addColorStop(0, `rgba(${beamColor}, ${clamp(beamAlpha * 1.7, 0, 0.42)})`);
          beamGrad.addColorStop(0.55, `rgba(${beamColor}, ${clamp(beamAlpha * 0.55, 0, 0.22)})`);
          beamGrad.addColorStop(1, `rgba(${beamColor}, 0)`);

          ctx.save();
          ctx.beginPath();
          ctx.moveTo(originX, originY);
          ctx.lineTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.closePath();
          ctx.fillStyle = beamGrad;
          ctx.fill();
          ctx.restore();
        };

        drawSearchlight(width * 0.14, horizonY + 30, -Math.PI * 0.34, 0, "245, 225, 164");
        drawSearchlight(width * 0.86, horizonY + 30, -Math.PI * 0.66, 2.1, "245, 225, 164");
        drawSearchlight(width * 0.28, horizonY + 18, -Math.PI * 0.42, 4.2, "215, 56, 88");
        drawSearchlight(width * 0.72, horizonY + 18, -Math.PI * 0.58, 5.4, "215, 56, 88");

        // D. Real-Time Horizon Frequency Spectrum Arch (Logarithmic FFT Bins)
        const halfSpan = Math.min(width * 0.44, 520);
        const barCount = spectrumBands.length;
        const barStep = halfSpan / barCount;
        for (let i = 0; i < barCount; i++) {
          const val = spectrumBands[i];
          const barH = Math.max(2, val * (height * 0.17) * masterIntensity);
          const offset = i * barStep;
          const barW = Math.max(1.5, barStep * 0.56);
          const fade = 1 - (i / barCount) * 0.55;
          const alpha = (0.14 + val * 0.58) * fade * masterIntensity;

          ctx.fillStyle =
            i % 4 === 0
              ? `rgba(245, 225, 164, ${clamp(alpha, 0, 0.75)})`
              : `rgba(218, 44, 82, ${clamp(alpha, 0, 0.75)})`;

          ctx.fillRect(centerX + offset, horizonY - barH, barW, barH);
          if (i > 0) {
            ctx.fillRect(centerX - offset - barW, horizonY - barH, barW, barH);
          }
        }

        // E. Live Time-Domain Waveform Ribbon Across Stage Horizon
        ctx.save();
        ctx.beginPath();
        const waveSpan = Math.min(width * 0.82, 980);
        const waveLeft = centerX - waveSpan * 0.5;
        for (let i = 0; i < waveformSamples.length; i++) {
          const norm = i / (waveformSamples.length - 1);
          const envelope = Math.sin(norm * Math.PI);
          const wx = waveLeft + norm * waveSpan;
          const wy =
            horizonY -
            8 +
            waveformSamples[i] * (28 + smoothHighMid * 46) * envelope * masterIntensity;
          if (i === 0) ctx.moveTo(wx, wy);
          else ctx.lineTo(wx, wy);
        }
        ctx.strokeStyle = `rgba(245, 225, 164, ${clamp((0.25 + smoothHighMid * 0.55) * masterIntensity, 0.12, 0.85)})`;
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.restore();

        // F. Red Carpet Perspective Runway
        const carpetGrad = ctx.createLinearGradient(0, horizonY, 0, height);
        const carpetGlow = 0.08 + beatImpulse * 0.14 + smoothSubBass * 0.12;
        carpetGrad.addColorStop(0, `rgba(196, 26, 62, ${clamp(0.45 + carpetGlow, 0.35, 0.88)})`);
        carpetGrad.addColorStop(0.35, `rgba(138, 12, 38, ${clamp(0.75 + carpetGlow * 0.5, 0.55, 0.95)})`);
        carpetGrad.addColorStop(1, "#2A040D");

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(centerX - topCarpetHalfW, horizonY);
        ctx.lineTo(centerX + topCarpetHalfW, horizonY);
        ctx.lineTo(centerX + bottomCarpetHalfW, height);
        ctx.lineTo(centerX - bottomCarpetHalfW, height);
        ctx.closePath();
        ctx.fillStyle = carpetGrad;
        ctx.fill();

        const sheenGrad = ctx.createLinearGradient(0, horizonY, 0, height);
        sheenGrad.addColorStop(0, `rgba(245, 225, 164, ${(0.22 + beatImpulse * 0.25) * masterIntensity})`);
        sheenGrad.addColorStop(0.6, `rgba(220, 48, 84, ${0.12 * masterIntensity})`);
        sheenGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.beginPath();
        ctx.moveTo(centerX - topCarpetHalfW * 0.45, horizonY);
        ctx.lineTo(centerX + topCarpetHalfW * 0.45, horizonY);
        ctx.lineTo(centerX + bottomCarpetHalfW * 0.45, height);
        ctx.lineTo(centerX - bottomCarpetHalfW * 0.45, height);
        ctx.closePath();
        ctx.fillStyle = sheenGrad;
        ctx.fill();

        // G. Beat-Synced Pulse Waves Traveling Forward Along the Carpet
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(centerX - topCarpetHalfW, horizonY);
        ctx.lineTo(centerX + topCarpetHalfW, horizonY);
        ctx.lineTo(centerX + bottomCarpetHalfW, height);
        ctx.lineTo(centerX - bottomCarpetHalfW, height);
        ctx.closePath();
        ctx.clip();

        for (const wave of pulseWaves) {
          const p = Math.pow(wave.progress, 1.55);
          const wy = lerp(horizonY, height, p);
          const wHalf = lerp(topCarpetHalfW, bottomCarpetHalfW, p);
          const bandThickness = lerp(4, 28, p);
          const waveAlpha = (1 - wave.progress) * wave.strength * 0.48 * masterIntensity;

          const wg = ctx.createLinearGradient(0, wy - bandThickness, 0, wy + bandThickness);
          wg.addColorStop(0, "rgba(245, 225, 164, 0)");
          wg.addColorStop(0.5, `rgba(245, 225, 164, ${clamp(waveAlpha, 0, 0.65)})`);
          wg.addColorStop(1, "rgba(229, 55, 92, 0)");
          ctx.fillStyle = wg;
          ctx.fillRect(centerX - wHalf, wy - bandThickness, wHalf * 2, bandThickness * 2);
        }
        ctx.restore();

        // Gold carpet edge trim
        ctx.strokeStyle = `rgba(229, 193, 88, ${clamp((0.35 + smoothBass * 0.38) * masterIntensity, 0.2, 0.85)})`;
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.moveTo(centerX - topCarpetHalfW, horizonY);
        ctx.lineTo(centerX - bottomCarpetHalfW, height);
        ctx.moveTo(centerX + topCarpetHalfW, horizonY);
        ctx.lineTo(centerX + bottomCarpetHalfW, height);
        ctx.stroke();
        ctx.restore();

        // H. Champagne-Gold Stanchion Posts & Draped Velvet Ropes
        const stanchionDepths = [0.06, 0.2, 0.4, 0.66, 0.96];
        const drawRopeSide = (side: -1 | 1) => {
          const posts = stanchionDepths.map((t) => {
            const persp = Math.pow(t, 1.25);
            const baseY = lerp(horizonY + 4, height + 10, persp);
            const carpetEdgeX =
              centerX + side * (lerp(topCarpetHalfW, bottomCarpetHalfW, persp) + lerp(6, 22, persp));
            const postHeight = lerp(18, 88, persp);
            return { x: carpetEdgeX, baseY, topY: baseY - postHeight, persp };
          });

          for (let i = 0; i < posts.length - 1; i++) {
            const p1 = posts[i];
            const p2 = posts[i + 1];
            const sag = lerp(6, 26, (p1.persp + p2.persp) * 0.5) + beatImpulse * 2.5;
            const midX = (p1.x + p2.x) * 0.5;
            const midY = (p1.topY + p2.topY) * 0.5 + sag;

            ctx.beginPath();
            ctx.moveTo(p1.x, p1.topY + 4);
            ctx.quadraticCurveTo(midX, midY, p2.x, p2.topY + 4);
            ctx.strokeStyle = `rgba(176, 18, 48, ${clamp(0.7 * masterIntensity, 0.3, 0.92)})`;
            ctx.lineWidth = lerp(2.2, 6.5, p2.persp);
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(p1.x, p1.topY + 3);
            ctx.quadraticCurveTo(midX, midY - 1, p2.x, p2.topY + 3);
            ctx.strokeStyle = `rgba(245, 225, 164, ${clamp((0.2 + smoothHighMid * 0.45) * masterIntensity, 0.12, 0.72)})`;
            ctx.lineWidth = lerp(0.7, 1.8, p2.persp);
            ctx.stroke();
          }

          for (const post of posts) {
            const postW = lerp(2, 6.5, post.persp);
            const grad = ctx.createLinearGradient(post.x - postW, 0, post.x + postW, 0);
            grad.addColorStop(0, "rgba(130, 98, 34, 0.85)");
            grad.addColorStop(0.5, "rgba(248, 228, 168, 0.95)");
            grad.addColorStop(1, "rgba(110, 82, 28, 0.85)");

            ctx.fillStyle = grad;
            ctx.fillRect(post.x - postW * 0.5, post.topY, postW, post.baseY - post.topY);

            ctx.beginPath();
            ctx.arc(post.x, post.topY, postW * 0.95, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(245, 225, 164, ${clamp(0.78 + beatImpulse * 0.22, 0.6, 1)})`;
            ctx.fill();
          }
        };

        drawRopeSide(-1);
        drawRopeSide(1);

        // I. Paparazzi Camera Flashbulbs
        for (const flash of flashes) {
          const progress = flash.life / flash.maxLife;
          const envelope = Math.sin(progress * Math.PI);
          const alpha = Math.pow(envelope, 0.65) * 0.9 * masterIntensity;
          const r = flash.radius * (0.4 + envelope * 0.85);

          const color =
            flash.hue === "gold"
              ? "255, 232, 168"
              : flash.hue === "crimson"
                ? "255, 140, 170"
                : "255, 255, 255";

          const fGrad = ctx.createRadialGradient(flash.x, flash.y, 0, flash.x, flash.y, r);
          fGrad.addColorStop(0, `rgba(255, 255, 255, ${clamp(alpha, 0, 1)})`);
          fGrad.addColorStop(0.25, `rgba(${color}, ${clamp(alpha * 0.75, 0, 0.9)})`);
          fGrad.addColorStop(1, `rgba(${color}, 0)`);
          ctx.fillStyle = fGrad;
          ctx.beginPath();
          ctx.arc(flash.x, flash.y, r, 0, Math.PI * 2);
          ctx.fill();

          ctx.save();
          ctx.translate(flash.x, flash.y);
          ctx.rotate(flash.angle);
          ctx.strokeStyle = `rgba(${color}, ${clamp(alpha * 0.85, 0, 0.95)})`;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(-r * 0.9, 0);
          ctx.lineTo(r * 0.9, 0);
          ctx.moveTo(0, -r * 0.9);
          ctx.lineTo(0, r * 0.9);
          ctx.stroke();
          ctx.restore();
        }

        // J. Floating Champagne & Ruby Bokeh Dust
        for (const p of embers) {
          if (!reducedMotion) {
            const speedBoost = 1 + smoothRms * 2.4;
            p.x += p.vx * dt * 10 * speedBoost;
            p.y += p.vy * dt * 10 * speedBoost;
            if (p.y < -0.05) {
              p.y = 1.04;
              p.x = Math.random();
            }
            if (p.x < -0.05) p.x = 1.04;
            if (p.x > 1.05) p.x = -0.04;
          }
          const px = p.x * width;
          const py = p.y * height;
          const pAlpha = p.alpha * (0.45 + smoothTreble * 0.8) * masterIntensity;
          ctx.fillStyle =
            p.tint > 0.35
              ? `rgba(245, 225, 164, ${clamp(pAlpha, 0.05, 0.75)})`
              : `rgba(225, 62, 98, ${clamp(pAlpha, 0.05, 0.65)})`;
          ctx.beginPath();
          ctx.arc(px, py, p.size * (1 + beatImpulse * 0.35), 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // ============================================================
        // INSIDE THE CLUB: NOCTURNAL AURORA & WEB AUDIO SPECTRUM STAGE
        // ============================================================

        // A. Deep Obsidian-Indigo Club Backdrop
        const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
        skyGrad.addColorStop(0, "#040308");
        skyGrad.addColorStop(0.52, "#090716");
        skyGrad.addColorStop(1, "#040409");
        ctx.fillStyle = skyGrad;
        ctx.fillRect(0, 0, width, height);

        // B. Genre Sonic-Palette Ambient Nebulae (Bass & Low-Mid Driven)
        const orb1X = width * (0.28 + Math.sin(phase * 0.34) * 0.09);
        const orb1Y = height * (0.34 + Math.cos(phase * 0.27) * 0.08);
        const orb1R = Math.max(width, height) * (0.44 + smoothSubBass * 0.16 + beatImpulse * 0.08);
        const g1 = ctx.createRadialGradient(orb1X, orb1Y, 4, orb1X, orb1Y, orb1R);
        g1.addColorStop(0, `rgba(${pRgb}, ${clamp((0.1 + smoothBass * 0.18 + beatImpulse * 0.1) * masterIntensity, 0, 0.5)})`);
        g1.addColorStop(0.45, `rgba(${pRgb}, ${clamp((0.04 + smoothBass * 0.08) * masterIntensity, 0, 0.25)})`);
        g1.addColorStop(1, "rgba(4, 3, 8, 0)");
        ctx.fillStyle = g1;
        ctx.fillRect(0, 0, width, height);

        const orb2X = width * (0.74 + Math.cos(phase * 0.3) * 0.09);
        const orb2Y = height * (0.4 + Math.sin(phase * 0.39) * 0.08);
        const orb2R = Math.max(width, height) * (0.46 + smoothLowMid * 0.15);
        const g2 = ctx.createRadialGradient(orb2X, orb2Y, 4, orb2X, orb2Y, orb2R);
        g2.addColorStop(0, `rgba(${sRgb}, ${clamp((0.09 + smoothLowMid * 0.16) * masterIntensity, 0, 0.45)})`);
        g2.addColorStop(0.5, `rgba(${sRgb}, ${clamp(0.035 * masterIntensity, 0, 0.2)})`);
        g2.addColorStop(1, "rgba(4, 3, 8, 0)");
        ctx.fillStyle = g2;
        ctx.fillRect(0, 0, width, height);

        const centerHaloR = Math.max(width, height) * (0.35 + beatImpulse * 0.1 + smoothRms * 0.12);
        const g3 = ctx.createRadialGradient(centerX, horizonY, 2, centerX, horizonY, centerHaloR);
        g3.addColorStop(0, `rgba(${aRgb}, ${clamp((0.08 + beatImpulse * 0.16 + smoothHighMid * 0.1) * masterIntensity, 0, 0.42)})`);
        g3.addColorStop(1, "rgba(4, 3, 8, 0)");
        ctx.fillStyle = g3;
        ctx.fillRect(0, 0, width, height);

        // C. Beat-Synced Expanding Radial Stage Shockwave Rings
        const maxRingRadius = Math.max(width, height) * 0.52;
        for (const wave of pulseWaves) {
          const radius = 24 + Math.pow(wave.progress, 0.85) * maxRingRadius;
          const ringAlpha = (1 - wave.progress) * wave.strength * 0.34 * masterIntensity;
          ctx.beginPath();
          ctx.ellipse(centerX, horizonY, radius, radius * 0.42, 0, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(${pRgb}, ${clamp(ringAlpha, 0, 0.55)})`;
          ctx.lineWidth = 1.4 + (1 - wave.progress) * 1.8;
          ctx.stroke();
        }

        // D. Sweeping Harmonic Aurora Wave Ribbons
        for (let r = 0; r < 3; r++) {
          ctx.beginPath();
          const amp = (16 + r * 11) * (0.35 + smoothBass * 1.1 + beatImpulse * 0.4) * masterIntensity;
          const freq = 0.0026 + r * 0.001;
          const speed = phase * (0.95 + r * 0.32);

          for (let x = 0; x <= width; x += 16) {
            const norm = x / width;
            const taper = Math.sin(norm * Math.PI);
            const yOffset =
              Math.sin(x * freq + speed) * amp * taper +
              Math.cos(x * freq * 1.85 - speed * 1.25) * (amp * 0.42) * taper;
            const y = horizonY + (r - 1) * 32 + yOffset;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }

          const lineAlpha = clamp((0.08 + smoothLowMid * 0.22 + beatImpulse * 0.08) * masterIntensity, 0.04, 0.48);
          ctx.strokeStyle =
            r === 0
              ? `rgba(${pRgb}, ${lineAlpha})`
              : r === 1
                ? `rgba(${sRgb}, ${lineAlpha * 0.85})`
                : `rgba(${aRgb}, ${lineAlpha * 0.75})`;
          ctx.lineWidth = r === 0 ? 1.6 : 1.1;
          ctx.stroke();
        }

        // E. Real-Time Mirrored 56-Band FFT Spectrum Horizon
        const halfSpan = Math.min(width * 0.45, 560);
        const barCount = spectrumBands.length;
        const barStep = halfSpan / barCount;
        for (let i = 0; i < barCount; i++) {
          const val = spectrumBands[i];
          const barH = Math.max(2, val * (height * 0.22) * masterIntensity);
          const offset = i * barStep;
          const barW = Math.max(1.5, barStep * 0.54);
          const fade = 1 - (i / barCount) * 0.5;
          const alpha = (0.14 + val * 0.62) * fade * masterIntensity;

          ctx.fillStyle =
            i % 3 === 0
              ? `rgba(${pRgb}, ${clamp(alpha, 0, 0.78)})`
              : `rgba(${sRgb}, ${clamp(alpha * 0.9, 0, 0.74)})`;

          // Upper + subtle downward reflection across club horizon
          ctx.fillRect(centerX + offset, horizonY - barH, barW, barH);
          ctx.fillRect(centerX + offset, horizonY + 2, barW, barH * 0.28);
          if (i > 0) {
            ctx.fillRect(centerX - offset - barW, horizonY - barH, barW, barH);
            ctx.fillRect(centerX - offset - barW, horizonY + 2, barW, barH * 0.28);
          }
        }

        // F. Dual-Layer Live Time-Domain Oscilloscope Waveform
        ctx.save();
        const waveSpan = Math.min(width * 0.84, 1020);
        const waveLeft = centerX - waveSpan * 0.5;

        ctx.beginPath();
        for (let i = 0; i < waveformSamples.length; i++) {
          const norm = i / (waveformSamples.length - 1);
          const envelope = Math.sin(norm * Math.PI);
          const wx = waveLeft + norm * waveSpan;
          const wy =
            horizonY +
            waveformSamples[i] * (32 + smoothHighMid * 52) * envelope * masterIntensity;
          if (i === 0) ctx.moveTo(wx, wy);
          else ctx.lineTo(wx, wy);
        }
        ctx.strokeStyle = `rgba(${pRgb}, ${clamp((0.24 + smoothHighMid * 0.55) * masterIntensity, 0.12, 0.82)})`;
        ctx.lineWidth = 1.65;
        ctx.stroke();

        ctx.beginPath();
        for (let i = 0; i < waveformSamples.length; i++) {
          const norm = i / (waveformSamples.length - 1);
          const envelope = Math.sin(norm * Math.PI);
          const wx = waveLeft + norm * waveSpan;
          const wy =
            horizonY -
            waveformSamples[i] * (20 + smoothTreble * 36) * envelope * masterIntensity;
          if (i === 0) ctx.moveTo(wx, wy);
          else ctx.lineTo(wx, wy);
        }
        ctx.strokeStyle = `rgba(${aRgb}, ${clamp((0.16 + smoothTreble * 0.45) * masterIntensity, 0.08, 0.65)})`;
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.restore();

        // G. Floating Nocturnal Genre-Tinted Bokeh Dust
        for (const p of embers) {
          if (!reducedMotion) {
            const speedBoost = 1 + smoothRms * 2.2;
            p.x += p.vx * dt * 10 * speedBoost;
            p.y += p.vy * dt * 10 * speedBoost;
            if (p.y < -0.05) {
              p.y = 1.04;
              p.x = Math.random();
            }
            if (p.x < -0.05) p.x = 1.04;
            if (p.x > 1.05) p.x = -0.04;
          }
          const px = p.x * width;
          const py = p.y * height;
          const pAlpha = p.alpha * (0.4 + smoothTreble * 0.75) * masterIntensity;
          ctx.fillStyle =
            p.tint > 0.55
              ? `rgba(${pRgb}, ${clamp(pAlpha, 0.05, 0.7)})`
              : p.tint > 0.25
                ? `rgba(${sRgb}, ${clamp(pAlpha, 0.05, 0.65)})`
                : `rgba(${aRgb}, ${clamp(pAlpha, 0.05, 0.6)})`;
          ctx.beginPath();
          ctx.arc(px, py, p.size * (1 + beatImpulse * 0.3), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Subtle Vignette Preserving Foreground UI Readability
      const vig = ctx.createRadialGradient(
        centerX,
        height * 0.5,
        Math.min(width, height) * 0.28,
        centerX,
        height * 0.5,
        Math.max(width, height) * 0.82,
      );
      vig.addColorStop(0, "rgba(0, 0, 0, 0)");
      vig.addColorStop(1, "rgba(3, 2, 5, 0.68)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, width, height);

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    rafId = window.requestAnimationFrame(drawFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      resizeObserver?.disconnect();
      releaseAnalysis();
    };
  }, []);

  const hasPositionClass = /\b(fixed|absolute|relative|sticky)\b/.test(className);
  const hasZClass = /\b-?z-/.test(className);
  const positionClasses = hasPositionClass
    ? ""
    : isBackground
      ? "fixed top-0 left-0 w-full h-full"
      : "relative w-full h-full";
  const zIndexClass = hasZClass ? "" : "-z-10";

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={`${positionClasses} ${zIndexClass} pointer-events-none overflow-hidden ${className}`.trim()}
    >
      <canvas ref={canvasRef} className="block w-full h-full" />
    </div>
  );
};

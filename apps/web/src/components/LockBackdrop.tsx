import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { LockscreenWeatherEffect } from '@hudumika/types';
import { LockScene, type LockSky } from './LockScene.js';
import { LOCKSCREEN_SCENE_PRESETS, type ResolvedLockscreenConfig } from '../lib/lockscreen.js';

interface LockBackdropProps {
  config: ResolvedLockscreenConfig;
  sky: LockSky;
  isDark: boolean;
  autoWeatherEffect?: Exclude<LockscreenWeatherEffect, 'auto'>;
  /** Compact mode when rendered inside Profile -> Lockscreen live preview. */
  preview?: boolean;
}

export const LockBackdrop: React.FC<LockBackdropProps> = ({
  config,
  sky,
  isDark,
  autoWeatherEffect = 'none',
  preview = false,
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const motionCanvasRef = useRef<HTMLCanvasElement>(null);
  const fxCanvasRef = useRef<HTMLCanvasElement>(null);

  const slides = useMemo(() => {
    const list = config.slider_images.filter(Boolean);
    return list.length > 0 ? list : [LOCKSCREEN_SCENE_PRESETS[0].url];
  }, [config.slider_images]);

  const [slideIdx, setSlideIdx] = useState(0);
  const [videoFailed, setVideoFailed] = useState(false);

  useEffect(() => {
    setSlideIdx(0);
  }, [slides.length]);

  useEffect(() => {
    setVideoFailed(false);
  }, [config.video_url]);

  useEffect(() => {
    if (config.bg_mode !== 'slider' || slides.length <= 1) return;
    const ms = Math.max(4, config.slider_interval_sec) * 1000;
    const t = window.setInterval(() => {
      setSlideIdx(i => (i + 1) % slides.length);
    }, ms);
    return () => window.clearInterval(t);
  }, [config.bg_mode, config.slider_interval_sec, slides.length]);

  const isBuiltinVideo = config.bg_mode === 'video' && config.video_url.startsWith('builtin:');
  const effectiveWeather: Exclude<LockscreenWeatherEffect, 'auto'> =
    config.weather_effect === 'auto'
      ? (isBuiltinVideo && config.video_url === 'builtin:monsoon-glass' ? 'rain' : autoWeatherEffect)
      : config.weather_effect;

  // ── Procedural Aurora / Built-in Ambient Video Stream Canvas ──
  useEffect(() => {
    const needsMotionCanvas = config.bg_mode === 'aurora' || isBuiltinVideo || (config.bg_mode === 'video' && videoFailed);
    if (!needsMotionCanvas) return;
    const canvas = motionCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    let width = 0;
    let height = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const scale = preview ? 0.6 : 0.55;
      width = Math.max(240, Math.floor(rect.width * scale));
      height = Math.max(140, Math.floor(rect.height * scale));
      canvas.width = width;
      canvas.height = height;
    };
    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);

    const variant = isBuiltinVideo ? config.video_url : 'aurora';
    const start = performance.now();

    const draw = (now: number) => {
      const t = reduced ? 1.2 : (now - start) * 0.001;
      const g = ctx.createLinearGradient(0, 0, width * 0.35, height);
      if (variant === 'builtin:alpine-drift') {
        if (isDark) {
          g.addColorStop(0, '#0f172a');
          g.addColorStop(0.55, '#1e293b');
          g.addColorStop(1, '#162536');
        } else {
          g.addColorStop(0, '#cbd5e1');
          g.addColorStop(0.55, '#e2e8f0');
          g.addColorStop(1, '#bfd4df');
        }
      } else if (variant === 'builtin:ocean-stream') {
        if (isDark) {
          g.addColorStop(0, '#071928');
          g.addColorStop(0.5, '#0c3547');
          g.addColorStop(1, '#092434');
        } else {
          g.addColorStop(0, '#bde4ec');
          g.addColorStop(0.5, '#7cc6d6');
          g.addColorStop(1, '#4ca1b5');
        }
      } else {
        // GMTL-inspired Cobalt & Cyan Aurora Water
        if (isDark) {
          g.addColorStop(0, '#0d1b3a');
          g.addColorStop(0.5, '#162d5c');
          g.addColorStop(1, '#0b1e38');
        } else {
          g.addColorStop(0, '#cfe4f2');
          g.addColorStop(0.5, '#b8dae8');
          g.addColorStop(1, '#99c5d8');
        }
      }
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, width, height);

      // Flowing aurora / ocean ribbons
      const ribbons = [
        {
          amp: height * 0.055,
          yBase: height * 0.36,
          speed: 0.55,
          freq: 0.006,
          color: isDark ? 'rgba(34, 211, 238, 0.20)' : 'rgba(13, 148, 136, 0.16)',
        },
        {
          amp: height * 0.065,
          yBase: height * 0.54,
          speed: -0.42,
          freq: 0.0045,
          color: isDark ? 'rgba(59, 130, 246, 0.22)' : 'rgba(14, 116, 144, 0.16)',
        },
        {
          amp: height * 0.045,
          yBase: height * 0.72,
          speed: 0.35,
          freq: 0.0075,
          color: isDark ? 'rgba(20, 184, 166, 0.18)' : 'rgba(255, 255, 255, 0.26)',
        },
      ];

      for (const r of ribbons) {
        ctx.beginPath();
        ctx.moveTo(0, height);
        for (let x = 0; x <= width; x += 16) {
          const y =
            r.yBase +
            Math.sin(x * r.freq + t * r.speed) * r.amp +
            Math.cos(x * r.freq * 0.6 - t * r.speed * 0.8) * (r.amp * 0.5);
          ctx.lineTo(x, y);
        }
        ctx.lineTo(width, height);
        ctx.closePath();
        ctx.fillStyle = r.color;
        ctx.fill();
      }

      // Soft radial horizon sheen
      const cx = width * (0.55 + Math.sin(t * 0.22) * 0.12);
      const cy = height * (0.34 + Math.cos(t * 0.18) * 0.06);
      const rg = ctx.createRadialGradient(cx, cy, 8, cx, cy, width * 0.52);
      rg.addColorStop(0, isDark ? 'rgba(45, 212, 191, 0.22)' : 'rgba(255, 255, 255, 0.45)');
      rg.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, width, height);

      if (!reduced) raf = window.requestAnimationFrame(draw);
    };

    raf = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [config.bg_mode, config.video_url, isBuiltinVideo, isDark, preview, videoFailed]);

  // ── Interactive 2D Wave-Equation Water Ripples & Weather Atmosphere ──
  useEffect(() => {
    const wantsRipples = config.water_ripples || config.bg_mode === 'aurora';
    const wantsWeather = effectiveWeather !== 'none';
    if (!wantsRipples && !wantsWeather) return;

    const canvas = fxCanvasRef.current;
    const container = rootRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced && !wantsWeather) return;

    let width = 0;
    let height = 0;
    let cols = 0;
    let rows = 0;
    let curr = new Float32Array(0);
    let prev = new Float32Array(0);
    let rippleImg: ImageData | null = null;
    const offscreen = document.createElement('canvas');
    const offCtx = offscreen.getContext('2d');

    const CELL = preview ? 5 : 6;

    interface Particle {
      x: number;
      y: number;
      vx: number;
      vy: number;
      len: number;
      size: number;
      alpha: number;
      phase: number;
    }
    let particles: Particle[] = [];

    const seedParticles = () => {
      particles = [];
      if (effectiveWeather === 'rain') {
        const count = preview ? 38 : 95;
        for (let i = 0; i < count; i++) {
          particles.push({
            x: Math.random() * width,
            y: Math.random() * height,
            vx: -1.8 - Math.random() * 1.1,
            vy: 11 + Math.random() * 6,
            len: 13 + Math.random() * 12,
            size: 1 + Math.random() * 0.7,
            alpha: 0.22 + Math.random() * 0.26,
            phase: Math.random() * Math.PI * 2,
          });
        }
      } else if (effectiveWeather === 'snow') {
        const count = preview ? 26 : 65;
        for (let i = 0; i < count; i++) {
          particles.push({
            x: Math.random() * width,
            y: Math.random() * height,
            vx: -0.35 + Math.random() * 0.7,
            vy: 0.7 + Math.random() * 1.3,
            len: 0,
            size: 1.6 + Math.random() * 2.4,
            alpha: 0.45 + Math.random() * 0.4,
            phase: Math.random() * Math.PI * 2,
          });
        }
      } else if (effectiveWeather === 'stars') {
        const count = preview ? 30 : 75;
        for (let i = 0; i < count; i++) {
          particles.push({
            x: Math.random() * width,
            y: Math.random() * (height * 0.68),
            vx: 0,
            vy: 0,
            len: 0,
            size: 0.9 + Math.random() * 1.5,
            alpha: 0.3 + Math.random() * 0.55,
            phase: Math.random() * Math.PI * 2,
          });
        }
      } else if (effectiveWeather === 'mist') {
        const count = 5;
        for (let i = 0; i < count; i++) {
          particles.push({
            x: (i / count) * width,
            y: height * (0.25 + i * 0.14),
            vx: (i % 2 === 0 ? 1 : -1) * (0.18 + i * 0.05),
            vy: 0,
            len: width * 0.65,
            size: height * 0.18,
            alpha: isDark ? 0.08 : 0.14,
            phase: i * 1.3,
          });
        }
      }
    };

    const resize = () => {
      const rect = container.getBoundingClientRect();
      width = Math.max(200, Math.floor(rect.width));
      height = Math.max(120, Math.floor(rect.height));
      canvas.width = width;
      canvas.height = height;

      if (wantsRipples && !reduced) {
        cols = Math.max(32, Math.floor(width / CELL));
        rows = Math.max(20, Math.floor(height / CELL));
        curr = new Float32Array(cols * rows);
        prev = new Float32Array(cols * rows);
        offscreen.width = cols;
        offscreen.height = rows;
        rippleImg = offCtx ? offCtx.createImageData(cols, rows) : null;
      }
      seedParticles();
    };

    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(container);

    const dropAt = (nx: number, ny: number, radiusCells: number, strength: number) => {
      if (!wantsRipples || reduced || cols < 4 || rows < 4) return;
      const cx = Math.floor(nx * cols);
      const cy = Math.floor(ny * rows);
      const r2 = radiusCells * radiusCells;
      for (let dy = -radiusCells; dy <= radiusCells; dy++) {
        const y = cy + dy;
        if (y <= 1 || y >= rows - 1) continue;
        for (let dx = -radiusCells; dx <= radiusCells; dx++) {
          const x = cx + dx;
          if (x <= 1 || x >= cols - 1) continue;
          const d2 = dx * dx + dy * dy;
          if (d2 <= r2) {
            const falloff = Math.cos((Math.sqrt(d2) / radiusCells) * (Math.PI * 0.5));
            prev[y * cols + x] += strength * falloff;
          }
        }
      }
    };

    // Initial gentle welcome ripple
    if (wantsRipples && !reduced) {
      dropAt(0.5, 0.48, 5, 110);
    }

    let lastPtr = { x: -1, y: -1, t: 0 };
    const onPointerMove = (e: PointerEvent) => {
      if (!wantsRipples || reduced) return;
      const now = performance.now();
      if (now - lastPtr.t < 24) return;
      const rect = container.getBoundingClientRect();
      if (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      ) {
        return;
      }
      const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
      const ny = (e.clientY - rect.top) / Math.max(1, rect.height);
      const dist = Math.hypot(nx - lastPtr.x, ny - lastPtr.y);
      if (dist > 0.008) {
        dropAt(nx, ny, 3, Math.min(130, 48 + dist * 420));
        lastPtr = { x: nx, y: ny, t: now };
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!wantsRipples || reduced) return;
      const rect = container.getBoundingClientRect();
      if (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      ) {
        return;
      }
      const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
      const ny = (e.clientY - rect.top) / Math.max(1, rect.height);
      dropAt(nx, ny, 5, 175);
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });

    let raf = 0;
    let lastAmbientDrop = performance.now();
    const start = performance.now();

    const step = (now: number) => {
      const t = (now - start) * 0.001;
      ctx.clearRect(0, 0, width, height);

      // 1. Water heightfield simulation & specular caustic rendering
      if (wantsRipples && !reduced && rippleImg && offCtx && cols > 4 && rows > 4) {
        const dropInterval = effectiveWeather === 'rain' ? 180 : 1650;
        if (now - lastAmbientDrop > dropInterval) {
          dropAt(0.08 + Math.random() * 0.84, 0.12 + Math.random() * 0.76, effectiveWeather === 'rain' ? 3 : 4, effectiveWeather === 'rain' ? 85 : 105);
          lastAmbientDrop = now;
        }

        const data = rippleImg.data;
        const damping = 0.982;
        for (let y = 1; y < rows - 1; y++) {
          const rowOff = y * cols;
          for (let x = 1; x < cols - 1; x++) {
            const idx = rowOff + x;
            const val =
              ((prev[idx - 1] + prev[idx + 1] + prev[idx - cols] + prev[idx + cols]) * 0.5 -
                curr[idx]) *
              damping;
            curr[idx] = val;

            const dx = prev[idx - 1] - prev[idx + 1];
            const dy = prev[idx - cols] - prev[idx + cols];
            const shade = (dx + dy) * 0.85;
            const p = idx * 4;
            if (shade > 1.2) {
              // Specular crest highlight
              data[p] = isDark ? 165 : 255;
              data[p + 1] = isDark ? 243 : 255;
              data[p + 2] = 255;
              data[p + 3] = Math.min(96, shade * 1.65);
            } else if (shade < -1.2) {
              // Trough refraction shadow
              data[p] = 8;
              data[p + 1] = 24;
              data[p + 2] = 42;
              data[p + 3] = Math.min(72, -shade * 1.15);
            } else {
              data[p + 3] = 0;
            }
          }
        }
        // Swap heightfield buffers
        const tmp = prev;
        prev = curr;
        curr = tmp;

        offCtx.putImageData(rippleImg, 0, 0);
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(offscreen, 0, 0, width, height);
        ctx.restore();
      }

      // 2. Weather atmosphere layer
      if (effectiveWeather === 'sunbeams') {
        ctx.save();
        const beamGrad = ctx.createLinearGradient(width * 0.82, 0, width * 0.18, height * 0.85);
        beamGrad.addColorStop(0, isDark ? 'rgba(253, 224, 71, 0.10)' : 'rgba(255, 251, 235, 0.34)');
        beamGrad.addColorStop(0.5, isDark ? 'rgba(45, 212, 191, 0.05)' : 'rgba(254, 243, 199, 0.14)');
        beamGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = beamGrad;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      } else if (effectiveWeather === 'rain') {
        ctx.save();
        ctx.lineCap = 'round';
        for (const p of particles) {
          ctx.strokeStyle = isDark
            ? `rgba(186, 230, 253, ${p.alpha})`
            : `rgba(56, 116, 152, ${p.alpha * 0.9})`;
          ctx.lineWidth = p.size;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x + p.vx * 1.4, p.y + p.len);
          ctx.stroke();

          if (!reduced) {
            p.x += p.vx;
            p.y += p.vy;
            if (p.y > height) {
              p.y = -p.len;
              p.x = Math.random() * (width + 80);
            }
            if (p.x < -40) p.x = width + 20;
          }
        }
        ctx.restore();
      } else if (effectiveWeather === 'snow') {
        ctx.save();
        for (const p of particles) {
          ctx.fillStyle = isDark
            ? `rgba(241, 245, 249, ${p.alpha})`
            : `rgba(255, 255, 255, ${Math.min(0.95, p.alpha + 0.2)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
          if (!reduced) {
            p.y += p.vy;
            p.x += p.vx + Math.sin(t + p.phase) * 0.25;
            if (p.y > height + 6) {
              p.y = -6;
              p.x = Math.random() * width;
            }
          }
        }
        ctx.restore();
      } else if (effectiveWeather === 'stars') {
        ctx.save();
        for (const p of particles) {
          const twinkle = reduced ? p.alpha : p.alpha * (0.55 + 0.45 * Math.sin(t * 1.8 + p.phase));
          ctx.fillStyle = `rgba(248, 250, 252, ${twinkle})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      } else if (effectiveWeather === 'mist') {
        ctx.save();
        for (const p of particles) {
          const rg = ctx.createRadialGradient(p.x, p.y, 10, p.x, p.y, p.len * 0.55);
          rg.addColorStop(0, isDark ? `rgba(203, 213, 225, ${p.alpha})` : `rgba(255, 255, 255, ${p.alpha * 1.8})`);
          rg.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = rg;
          ctx.fillRect(0, 0, width, height);
          if (!reduced) {
            p.x += p.vx;
            if (p.x > width + p.len * 0.4) p.x = -p.len * 0.4;
            if (p.x < -p.len * 0.4) p.x = width + p.len * 0.4;
          }
        }
        ctx.restore();
      }

      if (!reduced) raf = window.requestAnimationFrame(step);
    };

    raf = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      ro?.disconnect();
    };
  }, [config.bg_mode, config.water_ripples, effectiveWeather, isDark, preview]);

  return (
    <div ref={rootRef} className={`ls-backdrop ls-backdrop-${config.bg_mode}`} aria-hidden="true">
      {config.bg_mode === 'landscape' && <LockScene sky={sky} />}

      {(config.bg_mode === 'aurora' || isBuiltinVideo || (config.bg_mode === 'video' && videoFailed)) && (
        <canvas ref={motionCanvasRef} className="ls-backdrop-canvas" />
      )}

      {config.bg_mode === 'image' && (
        <div
          className="ls-backdrop-photo"
          style={{ backgroundImage: `url("${config.image_url}")` }}
        />
      )}

      {config.bg_mode === 'slider' && (
        <div className="ls-backdrop-slider">
          {slides.map((src, idx) => (
            <div
              key={`${idx}-${src.slice(0, 42)}`}
              className={`ls-backdrop-slide${idx === slideIdx ? ' is-active' : ''}`}
              style={{ backgroundImage: `url("${src}")` }}
            />
          ))}
        </div>
      )}

      {config.bg_mode === 'video' && !isBuiltinVideo && !videoFailed && (
        <video
          className="ls-backdrop-video"
          src={config.video_url}
          autoPlay
          muted
          loop
          playsInline
          onError={() => setVideoFailed(true)}
        />
      )}

      {/* Subtle contrast veil on custom photo/slider/video so foreground text stays crisp */}
      {(config.bg_mode === 'image' || config.bg_mode === 'slider' || config.bg_mode === 'video' || config.bg_mode === 'aurora') && (
        <div className={`ls-backdrop-scrim${isDark ? ' is-dark' : ''}`} />
      )}

      {(config.water_ripples || config.bg_mode === 'aurora' || effectiveWeather !== 'none') && (
        <canvas ref={fxCanvasRef} className="ls-backdrop-fx" />
      )}
    </div>
  );
};

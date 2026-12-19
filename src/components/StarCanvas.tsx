import React, { useEffect, useRef } from 'react';
import { AnimationIntensity, StarDensity } from '../settings/types';

interface Star {
  x: number;
  y: number;
  radius: number;
  alpha: number;
  baseAlpha: number;
  speed: number;
  twinkleSpeed: number;
}

// The stars drift by a few pixels a second: 15 frames look the same as 60 and cost a fraction of the CPU
const FRAME_INTERVAL_MS = 1000 / 15;

interface StarCanvasProps {
  density?: StarDensity;
  intensity?: AnimationIntensity;
  enabled?: boolean;
  particleColor?: string;
  className?: string;
}

export const StarCanvas: React.FC<StarCanvasProps> = ({
  density = 'medium',
  intensity = 'subtle',
  enabled = true,
  particleColor = '#f0f6fc',
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!enabled || intensity === 'paused') {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let frameTimer: ReturnType<typeof setTimeout> | undefined;
    let animationFrameId = 0;
    // Moves only in the window the user is working in; elsewhere the last frame stays on screen
    const shouldAnimate = () => !document.hidden && document.hasFocus();

    // Determine star count based on density
    const starCount = density === 'low' ? 60 : density === 'high' ? 180 : 100;
    const speedMultiplier = intensity === 'subtle' ? 0.12 : intensity === 'energetic' ? 0.6 : 0.28;

    let width = (canvas.width = canvas.parentElement?.clientWidth || window.innerWidth);
    let height = (canvas.height = canvas.parentElement?.clientHeight || window.innerHeight);

    // Initialize stars
    const stars: Star[] = [];
    for (let i = 0; i < starCount; i++) {
      const baseAlpha = Math.random() * 0.6 + 0.2;
      stars.push({
        x: Math.random() * width,
        y: Math.random() * height,
        radius: Math.random() * 1.1 + 0.4,
        alpha: baseAlpha,
        baseAlpha,
        speed: (Math.random() * 0.35 + 0.1) * speedMultiplier,
        twinkleSpeed: (Math.random() * 0.02 + 0.005) * (intensity === 'subtle' ? 0.8 : 1.4),
      });
    }

    // Handle resize efficiently with throttle
    let resizeTimeout: any;
    const handleResize = () => {
      clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(() => {
        if (!canvas || !canvas.parentElement) return;
        width = canvas.width = canvas.parentElement.clientWidth;
        height = canvas.height = canvas.parentElement.clientHeight;
        draw(0); // resizing clears the canvas, and a paused animation would leave it empty
      }, 100);
    };

    window.addEventListener('resize', handleResize);

    let lastTime = performance.now();

    // delta: time since the previous frame, in 60 fps frames
    const draw = (delta: number) => {
      const now = performance.now();
      ctx.clearRect(0, 0, width, height);

      // Render stars
      for (let i = 0; i < stars.length; i++) {
        const star = stars[i];

        // Move star subtly upward
        star.y -= star.speed * delta;
        if (star.y < 0) {
          star.y = height;
          star.x = Math.random() * width;
        }

        // Gentle twinkle
        star.alpha += Math.sin(now * star.twinkleSpeed) * 0.015 * delta;
        star.alpha = Math.max(0.1, Math.min(0.85, star.alpha));

        ctx.beginPath();
        ctx.arc(star.x, star.y, star.radius, 0, Math.PI * 2);
        ctx.globalAlpha = star.alpha;
        ctx.fillStyle = particleColor;
        ctx.fill();
      }
      ctx.globalAlpha = 1.0;
    };

    const stop = () => {
      clearTimeout(frameTimer);
      cancelAnimationFrame(animationFrameId);
    };

    const tick = () => {
      const now = performance.now();
      draw(Math.min((now - lastTime) / 16.67, 8));
      lastTime = now;
      frameTimer = setTimeout(() => {
        animationFrameId = requestAnimationFrame(tick);
      }, FRAME_INTERVAL_MS - 8); // the rest is the wait for the next display frame
    };

    const update = () => {
      stop();
      if (!shouldAnimate()) return;
      lastTime = performance.now();
      tick();
    };

    window.addEventListener('focus', update);
    window.addEventListener('blur', update);
    document.addEventListener('visibilitychange', update);

    draw(0);
    update();

    return () => {
      stop();
      clearTimeout(resizeTimeout);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('focus', update);
      window.removeEventListener('blur', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [density, intensity, enabled, particleColor]);

  if (!enabled || intensity === 'paused') {
    return null;
  }

  return (
    <canvas
      ref={canvasRef}
      className={`absolute inset-0 pointer-events-none z-0 ${className}`}
      style={{ willChange: 'contents' }}
    />
  );
};

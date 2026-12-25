'use client';

import React, { useRef, useLayoutEffect } from 'react';
import { gsap } from 'gsap';

interface AnimatedContentProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  container?: Element | string | null;
  distance?: number;
  direction?: 'vertical' | 'horizontal';
  reverse?: boolean;
  duration?: number;
  ease?: string;
  initialOpacity?: number;
  animateOpacity?: boolean;
  scale?: number;
  threshold?: number;
  delay?: number;
  disappearAfter?: number;
  disappearDuration?: number;
  disappearEase?: string;
  onComplete?: () => void;
  onDisappearanceComplete?: () => void;
}

const AnimatedContent: React.FC<AnimatedContentProps> = ({
  children,
  container,
  distance = 100,
  direction = 'vertical',
  reverse = false,
  duration = 0.8,
  ease = 'power3.out',
  initialOpacity = 0,
  animateOpacity = true,
  scale = 1,
  threshold = 0.1,
  delay = 0,
  disappearAfter = 0,
  disappearDuration = 0.5,
  disappearEase = 'power3.in',
  onComplete,
  onDisappearanceComplete,
  className = '',
  style,
  ...props
}) => {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    let scrollerTarget: Element | string | null = container || document.getElementById('snap-main-container') || null;

    if (typeof scrollerTarget === 'string') {
      scrollerTarget = document.querySelector(scrollerTarget);
    }
    const scrollerEl = scrollerTarget instanceof Element ? scrollerTarget : null;

    const axis = direction === 'horizontal' ? 'x' : 'y';
    const offset = reverse ? -distance : distance;
    const startFraction = 1 - threshold;

    // Reduced motion: show the settled content immediately; no JS tween runs.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      gsap.set(el, { [axis]: 0, scale: 1, opacity: 1, visibility: 'visible' });
      return;
    }

    gsap.set(el, {
      [axis]: offset,
      scale,
      opacity: animateOpacity ? initialOpacity : 1,
      visibility: 'visible'
    });

    let timeline: gsap.core.Timeline | null = null;
    let started = false;
    let frame = 0;

    const play = () => {
      if (started) return;
      started = true;
      timeline = gsap.timeline({
        delay,
        onComplete: () => {
          if (onComplete) onComplete();

          if (disappearAfter > 0) {
            gsap.to(el, {
              [axis]: reverse ? distance : -distance,
              scale: 0.8,
              opacity: animateOpacity ? initialOpacity : 0,
              delay: disappearAfter,
              duration: disappearDuration,
              ease: disappearEase,
              onComplete: () => onDisappearanceComplete?.()
            });
          }
        }
      });

      timeline.to(el, {
        [axis]: 0,
        scale: 1,
        opacity: 1,
        duration,
        ease
      });
    };

    const inView = () => {
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
      const boundary = scrollerEl
        ? scrollerEl.getBoundingClientRect().top + scrollerEl.clientHeight * startFraction
        : viewportHeight * startFraction;
      return el.getBoundingClientRect().top <= boundary;
    };

    const check = () => {
      frame = 0;
      if (inView()) {
        window.removeEventListener('scroll', onScroll);
        scrollerEl?.removeEventListener('scroll', onScroll);
        window.removeEventListener('resize', onScroll);
        play();
      }
    };

    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(check);
    };

    // Content already inside its trigger line starts on mount in the same layout frame;
    // below-the-fold content waits for a passive scroll check. No global ticker stays awake.
    check();
    if (!started) {
      if (scrollerEl) scrollerEl.addEventListener('scroll', onScroll, { passive: true });
      else window.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('resize', onScroll, { passive: true });
    }

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      scrollerEl?.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      timeline?.kill();
    };
  }, [
    container,
    distance,
    direction,
    reverse,
    duration,
    ease,
    initialOpacity,
    animateOpacity,
    scale,
    threshold,
    delay,
    disappearAfter,
    disappearDuration,
    disappearEase,
    onComplete,
    onDisappearanceComplete
  ]);

  return (
    <div ref={ref} className={className} style={{ visibility: 'hidden', ...style }} {...props}>
      {children}
    </div>
  );
};

export default AnimatedContent;

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import AnimatedContent from '../bits/AnimatedContent';
import BlurText from '../bits/BlurText';
import LiquidEther from '../bits/LiquidEther';
import PixelCard from '../bits/PixelCard';
import { QuestStage } from '../components/QuestStage';
import { Brand } from '../components/Brand';
import { RollingStepCount } from '../components/RollingStepCount';
import { ThemeToggle } from '../components/ThemeToggle';
import { EXTENSION_INSTALL_URL } from '../content/links';

const QUEST_STUDENT_URL = 'https://quest.cns.utexas.edu/student/';

const FEATURES = [
  {
    key: 'deadlines',
    title: 'Deadlines in one view',
    gainDetail: 'See due dates and progress across courses.',
    lossDetail: 'Check each course separately for due dates.',
  },
  {
    key: 'streaks',
    title: 'Streaks and freezes',
    gainDetail: 'Answer a question to keep your streak.',
    lossDetail: 'Daily streak tracking and freezes stop.',
  },
  {
    key: 'saved',
    title: 'Saved questions and notes',
    gainDetail: 'Bookmark any question with its link and a private note.',
    lossDetail: 'Bookmarks and private notes leave the Quest view.',
  },
  {
    key: 'calendar',
    title: 'Google Calendar sync',
    gainDetail: 'Due dates update in your Google Calendar every day.',
    lossDetail: 'Google Calendar stops receiving deadline updates.',
  },
  {
    key: 'tools',
    title: 'Dark mode and PDF tools',
    gainDetail: 'Zoom in on PDFs or switch Quest to dark mode.',
    lossDetail: 'Quest returns to its usual theme and PDF viewer.',
  },
] as const;

const SAD_FACE_ROWS = [
  '..#######..',
  '.#.......#.',
  '#.........#',
  '#.........#',
  '#..##.##..#',
  '#..##.##..#',
  '#.........#',
  '#...###...#',
  '#..#...#..#',
  '.#.......#.',
  '..#######..',
] as const;

const SAD_FACE_POSITIONS = [
  [12, 12],
  [76, 12],
  [12, 76],
  [76, 76],
] as const;

function SadFaceWall() {
  const cell = 4;
  return (
    <svg className="lifecycle-sad-wall" aria-hidden="true" focusable="false">
      <defs>
        <pattern id="bq-sad-face-wall" width="132" height="132" patternUnits="userSpaceOnUse">
          {SAD_FACE_POSITIONS.map(([ox, oy], faceIndex) => (
            <g key={faceIndex} transform={`translate(${ox} ${oy})`} fill="currentColor">
              {SAD_FACE_ROWS.flatMap((row, y) =>
                row.split('').map((char, x) =>
                  char === '#' ? (
                    <circle
                      key={`${faceIndex}-${x}-${y}`}
                      cx={x * cell + cell / 2}
                      cy={y * cell + cell / 2}
                      r={(x + y) % 2 === 0 ? 1.55 : 1.05}
                    />
                  ) : null,
                ),
              )}
            </g>
          ))}
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#bq-sad-face-wall)" />
    </svg>
  );
}

type LifecycleKind = 'install' | 'uninstall';

type StepCopy = { title: string; detail: string };

type LifecycleCopy = {
  status: string;
  title: string;
  lede: string;
  primaryLabel: string;
  primaryHref: string;
  visualTitle: string;
  setup?: StepCopy[];
  reasons?: string[];
  bullets: StepCopy[];
};

const COPY: Record<LifecycleKind, LifecycleCopy> = {
  install: {
    status: 'Installed',
    title: "You're ready for Quest.",
    lede: 'BetterQuest brings your deadlines, streaks and notes into Quest.',
    primaryLabel: 'Open Quest',
    primaryHref: QUEST_STUDENT_URL,
    visualTitle: 'What you get',
    setup: [
      {
        title: 'Pin BetterQuest to Chrome',
        detail: "Pin BetterQuest in Chrome’s puzzle-piece menu.",
      },
      {
        title: 'Keep BetterQuest on',
        detail: 'It runs automatically on Quest student pages.',
      },
      {
        title: 'Sign in to Quest',
        detail: 'Use your usual UT account.',
      },
    ],
    bullets: FEATURES.map(({ title, gainDetail }) => ({ title, detail: gainDetail })),
  },
  uninstall: {
    status: 'Removed from Chrome',
    title: 'Bring your Quest tools back.',
    lede: 'You can still use Quest. Reinstall BetterQuest for assignment tracking, saved questions and calendar sync.',
    primaryLabel: 'Reinstall BetterQuest',
    primaryHref: EXTENSION_INSTALL_URL,
    visualTitle: 'What you lose',
    reasons: [
      'Use your existing Quest sign-in.',
    ],
    bullets: FEATURES.map(({ title, lossDetail }) => ({ title, detail: lossDetail })),
  },
};

const STEP_MS = 3400;
const HOLD_MS = 2800;
const FILL_START = 0.04;
const FILL_END = 0.28;
const STREAM_START = 0.4;
const FADE_START = 0.6;
const FADE_END = 0.76;
const PREFILL_START = 0.54;
const PREFILL_END = 0.78;
const HOLD_RESET_START = 0.62;

type MarkerState = {
  level: number;
  opacity: number;
  result: number;
  active: boolean;
  incoming: boolean;
  complete: boolean;
};

type StreamState = { head: number; tail: number };

type Cycle = {
  activeIndex: number;
  holding: boolean;
  markers: MarkerState[];
  streams: StreamState[];
};

const STILL_MARKER: MarkerState = {
  level: 0,
  opacity: 0,
  result: 0,
  active: false,
  incoming: false,
  complete: false,
};

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

function easeInOutCubic(value: number) {
  const t = clamp01(value);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function readStaticCycle(count: number, activeIndex: number): Cycle {
  return {
    activeIndex,
    holding: true,
    markers: Array.from({ length: count }, (_, index) => ({
      ...STILL_MARKER,
      result: 1,
      complete: true,
      active: index === activeIndex,
    })),
    streams: Array.from({ length: Math.max(0, count - 1) }, () => ({ head: 0, tail: 0 })),
  };
}

function readStillCycle(count: number): Cycle {
  return readStaticCycle(count, -1);
}

function readCycle(elapsedMs: number, count: number): Cycle {
  const sequenceMs = count * STEP_MS;
  const totalMs = sequenceMs + HOLD_MS;
  const elapsed = elapsedMs % totalMs;

  if (elapsed >= sequenceMs) {
    const holding = (elapsed - sequenceMs) / HOLD_MS;
    const reset = holding < HOLD_RESET_START
      ? 0
      : easeInOutCubic((holding - HOLD_RESET_START) / (1 - HOLD_RESET_START));
    const keep = 1 - reset;
    return {
      activeIndex: -1,
      holding: true,
      markers: Array.from({ length: count }, () => ({
        ...STILL_MARKER,
        result: keep,
        complete: keep > 0.02,
      })),
      streams: Array.from({ length: Math.max(0, count - 1) }, () => ({ head: 0, tail: 0 })),
    };
  }

  const activeIndex = Math.floor(elapsed / STEP_MS);
  const t = (elapsed % STEP_MS) / STEP_MS;
  const fade = easeInOutCubic(clamp01((t - FADE_START) / (FADE_END - FADE_START)));

  const markers = Array.from({ length: count }, (_, index): MarkerState => {
    if (index < activeIndex) {
      return { ...STILL_MARKER, result: 1, complete: true };
    }

    if (index === activeIndex) {
      const fill = activeIndex === 0
        ? easeInOutCubic(clamp01((t - FILL_START) / (FILL_END - FILL_START)))
        : 1;
      return {
        level: fill,
        opacity: 1 - fade,
        result: fade,
        active: true,
        incoming: false,
        complete: false,
      };
    }

    if (index === activeIndex + 1) {
      const pour = easeInOutCubic(clamp01((t - PREFILL_START) / (PREFILL_END - PREFILL_START)));
      return {
        level: pour,
        opacity: 1,
        result: 0,
        active: false,
        incoming: pour > 0.015,
        complete: false,
      };
    }

    return { ...STILL_MARKER };
  });

  const streams = Array.from({ length: Math.max(0, count - 1) }, (_, index): StreamState => {
    if (index !== activeIndex || activeIndex >= count - 1) return { head: 0, tail: 0 };
    const head = easeInOutCubic(clamp01((t - STREAM_START) / 0.2));
    const tail = easeInOutCubic(clamp01((t - PREFILL_START) / (PREFILL_END - PREFILL_START)));
    return { head, tail };
  });

  return { activeIndex, holding: false, markers, streams };
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  return reduced;
}

function useFeatureCycle(count: number, reducedMotion: boolean) {
  // `?at=<ms>` freezes the sequence at a chosen moment for deterministic QA captures.
  const [frozenAt] = useState(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('at');
    if (raw === null) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  });
  const [paused, setPaused] = useState(false);
  const [jumpTick, setJumpTick] = useState(0);
  const elapsedRef = useRef(frozenAt ?? 0);
  const [cycle, setCycle] = useState<Cycle>(() =>
    (reducedMotion ? readStillCycle(count) : readCycle(frozenAt ?? 0, count)));

  useEffect(() => {
    if (reducedMotion) {
      setCycle(readStillCycle(count));
      return;
    }
    if (frozenAt !== null) {
      elapsedRef.current = frozenAt;
      setCycle(readCycle(frozenAt, count));
      return;
    }
    // Paused means no loop at all: the effect tears down its requestAnimationFrame and
    // restarts from the held elapsed time when playback resumes.
    if (paused) return;

    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = Math.min(64, Math.max(0, now - last));
      last = now;
      elapsedRef.current += delta;
      setCycle(readCycle(elapsedRef.current, count));
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [count, reducedMotion, frozenAt, paused]);

  const togglePaused = () => {
    setPaused((value) => !value);
  };

  const selectStep = (index: number) => {
    setPaused(false);
    setJumpTick((value) => value + 1);
    if (reducedMotion) {
      setCycle(readStaticCycle(count, index));
      return;
    }
    const totalMs = count * STEP_MS + HOLD_MS;
    const cycleStart = Math.floor(elapsedRef.current / totalMs) * totalMs;
    elapsedRef.current = cycleStart + index * STEP_MS;
    setCycle(readCycle(elapsedRef.current, count));
  };

  return { cycle, paused, togglePaused, selectStep, jumpTick };
}

const MARKER_SIZE = 40;
const MARKER_RADIUS = 18;

function VaseMarker({ kind, index, marker }: { kind: LifecycleKind; index: number; marker: MarkerState }) {
  const clipId = `vase-clip-${kind}-${index}`;
  const gradId = `vase-grad-${kind}-${index}`;
  const level = clamp01(marker.level);
  const liquidHeight = MARKER_SIZE * level;
  const classes = [
    'vase-svg',
    `vase-svg--${kind}`,
    marker.active ? 'is-active' : '',
    marker.incoming ? 'is-incoming' : '',
    marker.complete ? 'is-complete' : '',
  ].filter(Boolean).join(' ');

  return (
    <svg className={classes} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id={clipId}>
          <circle cx="20" cy="20" r={MARKER_RADIUS} />
        </clipPath>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          {kind === 'install' ? (
            <>
              <stop offset="0%" stopColor="#e9d5ff" />
              <stop offset="45%" stopColor="#a855f7" />
              <stop offset="100%" stopColor="#6d28d9" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#fed7aa" />
              <stop offset="45%" stopColor="#f97316" />
              <stop offset="100%" stopColor="#c2410c" />
            </>
          )}
        </linearGradient>
      </defs>
      <circle className="vase-glass" cx="20" cy="20" r={MARKER_RADIUS} />
      <g clipPath={`url(#${clipId})`}>
        {level > 0.015 && marker.opacity > 0.015 ? (
          <rect
            className="vase-liquid"
            x="0"
            y="0"
            width="40"
            height={liquidHeight + 2}
            fill={`url(#${gradId})`}
            style={{ opacity: marker.opacity }}
          />
        ) : null}
      </g>
      <circle className="vase-outline" cx="20" cy="20" r={MARKER_RADIUS} />
      {marker.complete || marker.result > 0.015 ? (
        <path
          className={`vase-done${kind === 'uninstall' ? ' vase-done--x' : ''}`}
          pathLength={1}
          d={kind === 'install' ? 'M13.5 20.4 L17.8 24.6 L26.5 15.4' : 'M14.5 14.5 L25.5 25.5 M25.5 14.5 L14.5 25.5'}
          style={{
            opacity: marker.complete ? 1 : Math.min(1, marker.result * 1.6),
            strokeDashoffset: 1 - (marker.complete ? 1 : marker.result),
          }}
        />
      ) : null}
    </svg>
  );
}

function StatusMark({ kind }: { kind: LifecycleKind }) {
  return (
    <span className={`lifecycle-status-mark lifecycle-status-mark--${kind}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" focusable="false">
        <circle cx="12" cy="12" r="9.2" />
        {kind === 'install'
          ? <path d="M7.8 12.4 10.7 15.2 16.4 9.2" />
          : <path d="M8.4 8.4 15.6 15.6M15.6 8.4 8.4 15.6" />}
      </svg>
    </span>
  );
}

function PrimaryAction({
  href,
  label,
  attention = false,
}: {
  href: string;
  label: string;
  attention?: boolean;
}) {
  const ref = useRef<HTMLAnchorElement>(null);
  const trackPointer = (event: ReactPointerEvent<HTMLAnchorElement>) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--cta-x', `${(((event.clientX - rect.left) / rect.width) * 100).toFixed(1)}%`);
    el.style.setProperty('--cta-y', `${(((event.clientY - rect.top) / rect.height) * 100).toFixed(1)}%`);
  };
  return (
    <span className={`lifecycle-cta-wrap${attention ? ' lifecycle-cta-attention' : ''}`}>
      <a
        ref={ref}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="lifecycle-action lifecycle-cta"
        onPointerMove={trackPointer}
      >
        <span className="lifecycle-cta-glow" aria-hidden="true" />
        <span className="lifecycle-cta-sheen" aria-hidden="true" />
        <span className="lifecycle-cta-label">
          {label}
          <span className="visually-hidden"> (opens in a new tab)</span>
        </span>
        <span className="lifecycle-cta-icon" aria-hidden="true">
          <svg viewBox="0 0 20 20" focusable="false">
            <path d="M5.5 14.5 14.5 5.5" />
            <path d="M7.5 5.5h7v7" />
          </svg>
        </span>
      </a>
    </span>
  );
}

function PauseIcon({ paused }: { paused: boolean }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {paused
        ? <path d="M5 3.2 12.4 8 5 12.8Z" />
        : <path d="M5 3.2v9.6M11 3.2v9.6" />}
    </svg>
  );
}

function LifecycleVisual({ kind, copy, reducedMotion }: {
  kind: LifecycleKind;
  copy: LifecycleCopy;
  reducedMotion: boolean;
}) {
  const count = copy.bullets.length;
  const { cycle, paused, togglePaused: onTogglePause, selectStep: onSelectStep, jumpTick } = useFeatureCycle(count, reducedMotion);
  const activeNumber = cycle.activeIndex >= 0 ? cycle.activeIndex + 1 : count;
  const stageRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const triggerRefs = useRef<Array<HTMLButtonElement | null>>([]);
  // Roving tabindex: the step list is one tab stop, arrows move inside it, Enter or Space jumps.
  const [rovingIndex, setRovingIndex] = useState(0);
  const [announcement, setAnnouncement] = useState('');
  const [jumping, setJumping] = useState(false);

  useEffect(() => {
    if (cycle.activeIndex < 0) return;
    if (listRef.current?.contains(document.activeElement)) return;
    setRovingIndex(cycle.activeIndex);
  }, [cycle.activeIndex]);

  useEffect(() => {
    if (!jumpTick || reducedMotion) return;
    setJumping(true);
    const timer = window.setTimeout(() => setJumping(false), 320);
    return () => window.clearTimeout(timer);
  }, [jumpTick, reducedMotion]);

  const tiltStage = (event: ReactPointerEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el || reducedMotion || event.pointerType === 'touch') return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = (event.clientX - rect.left) / rect.width - 0.5;
    const ny = (event.clientY - rect.top) / rect.height - 0.5;
    el.style.setProperty('--stage-ry', `${(nx * 5).toFixed(2)}deg`);
    el.style.setProperty('--stage-rx', `${(-ny * 4).toFixed(2)}deg`);
  };
  const restStage = () => {
    const el = stageRef.current;
    if (!el) return;
    el.style.setProperty('--stage-ry', '0deg');
    el.style.setProperty('--stage-rx', '0deg');
  };

  const handleTogglePause = () => {
    const nextPaused = !paused;
    onTogglePause();
    setAnnouncement(nextPaused ? 'Animation paused' : 'Animation playing');
  };

  const handleSelectStep = (index: number) => {
    setRovingIndex(index);
    onSelectStep(index);
    setAnnouncement(`Showing step ${index + 1} of ${count}: ${copy.bullets[index].title}`);
  };

  const handleListKeys = (event: ReactKeyboardEvent<HTMLOListElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    let next: number | null = null;
    if (event.key === 'ArrowDown') next = (rovingIndex + 1) % count;
    else if (event.key === 'ArrowUp') next = (rovingIndex - 1 + count) % count;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = count - 1;
    if (next === null) return;
    event.preventDefault();
    setRovingIndex(next);
    triggerRefs.current[next]?.focus();
  };

  const stageClass = [
    'lifecycle-stage',
    cycle.holding ? 'is-resting' : '',
    paused ? 'is-paused' : '',
    jumping && !reducedMotion ? 'is-jumping' : '',
  ].filter(Boolean).join(' ');
  const visualClass = [
    'lifecycle-visual',
    `lifecycle-visual--${kind}`,
    paused ? 'is-paused' : '',
  ].join(' ');
  const stepsId = `lifecycle-steps-${kind}`;
  const hintId = `lifecycle-steps-hint-${kind}`;
  const titleId = `lifecycle-title-${kind}`;

  return (
    <PixelCard
      variant="purple"
      gap={12}
      speed={18}
      colors="#0b0913,#11101b,#171223,#211838,#2d2150"
      paused={paused}
      className={visualClass}
    >
      <div className="lifecycle-visual-inner">
        <div
          ref={stageRef}
          className={stageClass}
          onPointerMove={tiltStage}
          onPointerLeave={restStage}
          onPointerCancel={restStage}
        >
          <div className="stage-ether" aria-hidden="true">
            <LiquidEther
              primaryColor="#6d28d9"
              secondaryColor="#a855f7"
              accentColor="#f97316"
              waveSpeed={0.62}
              paused={paused}
            />
          </div>
          <QuestStage feature={FEATURES[cycle.activeIndex]?.key ?? "rest"} removed={kind === "uninstall"} />
          {paused ? <span className="stage-paused" aria-hidden="true">Paused</span> : null}
        </div>

        <div className="lifecycle-timeline">
          <div className="timeline-head">
            <strong id={titleId}>{copy.visualTitle}</strong>
            <div className="timeline-tools">
              <RollingStepCount value={activeNumber} total={count} reducedMotion={reducedMotion} />
              {!reducedMotion ? (
                <button
                  type="button"
                  className="timeline-pause"
                  onClick={handleTogglePause}
                  aria-controls={stepsId}
                  aria-label={paused ? 'Play animation' : 'Pause animation'}
                  data-paused={paused ? 'true' : 'false'}
                >
                  <PauseIcon paused={paused} />
                  {paused ? 'Play' : 'Pause'}
                </button>
              ) : null}
            </div>
          </div>

          <p id={hintId} className="visually-hidden">
            Use the arrow keys to move between steps. Press Enter to show a step.
          </p>
          <ol
            ref={listRef}
            id={stepsId}
            className={`lifecycle-bullets lifecycle-bullets--${kind}`}
            aria-labelledby={titleId}
            aria-describedby={hintId}
            onKeyDown={handleListKeys}
          >
            {copy.bullets.map((step, index) => {
              const marker = cycle.markers[index];
              const stream = cycle.streams[index];
              const struck =
                kind === 'uninstall' && (marker.complete || marker.result > 0.32);
              const liClass = [
                marker.active ? 'is-active' : '',
                marker.incoming ? 'is-incoming' : '',
                marker.complete ? 'is-complete' : '',
                struck ? 'is-struck' : '',
              ].filter(Boolean).join(' ');
              const showStream = index < count - 1 && stream.head > stream.tail + 0.004;

              return (
                <li key={step.title} className={liClass || undefined}>
                  <button
                    ref={(el) => {
                      triggerRefs.current[index] = el;
                    }}
                    type="button"
                    className="bullet-trigger"
                    tabIndex={rovingIndex === index ? 0 : -1}
                    aria-current={marker.active ? 'step' : undefined}
                    onClick={() => handleSelectStep(index)}
                    onFocus={() => setRovingIndex(index)}
                  >
                    <span className="visually-hidden">Step {index + 1} of {count}. </span>
                    <span className="bullet-marker">
                      <VaseMarker kind={kind} index={index} marker={marker} />
                    </span>
                    <span className="bullet-copy">
                      <strong>{step.title}</strong>
                      <span>{step.detail}</span>
                    </span>
                  </button>
                  {index < count - 1 ? (
                    <span className="bullet-stream" aria-hidden="true">
                      <span className="bullet-stream-track" />
                      {showStream ? (
                        <span
                          className="bullet-stream-liquid"
                          style={{
                            top: `${stream.tail * 100}%`,
                            height: `${(stream.head - stream.tail) * 100}%`,
                          }}
                        />
                      ) : null}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ol>
          <span className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
            {announcement}
          </span>
        </div>
      </div>
    </PixelCard>
  );
}

function PinStep({ step }: { step: StepCopy }) {
  const [pinned, setPinned] = useState<boolean | null>();

  useEffect(() => {
    const extensionId = EXTENSION_INSTALL_URL.split('/').pop()!;
    let version = 0;
    let timeout: number;
    const check = () => {
      if (document.hidden) return;
      if (!window.chrome?.runtime?.sendMessage) {
        setPinned(null);
        return;
      }
      const request = ++version;
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => setPinned(null), 1500);
      try {
        chrome.runtime.sendMessage(extensionId, 'betterquest:toolbar', response => {
          const failed = chrome.runtime.lastError;
          if (version !== request) return;
          window.clearTimeout(timeout);
          setPinned(!failed && typeof response?.pinned === 'boolean' ? response.pinned : null);
        });
      } catch {
        setPinned(null);
      }
    };
    check();
    const timer = window.setInterval(check, 2000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      version++;
      window.clearTimeout(timeout);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, []);

  return (
    <li className="setup-pin" data-pin={pinned == null ? 'unknown' : String(pinned)} aria-live="polite">
      <span className="setup-number" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          {pinned ? <path d="m5 12 5 5 10-10" /> : <path d="M8 3h8l-1 7 3 3v2H6v-2l3-3zM12 15v6" />}
        </svg>
      </span>
      <span className="setup-copy" aria-hidden={pinned === true}>
        <strong>{pinned == null ? (pinned === undefined ? 'Checking Chrome…' : 'Pin status unavailable') : step.title}</strong>
        <span>{pinned === false ? 'Select the pin in Chrome’s puzzle-piece menu.' : step.detail}</span>
      </span>
      <span className="setup-copy" aria-hidden={!pinned}>
        <strong>BetterQuest is pinned</strong>
        <span>Open Quest from your toolbar anytime.</span>
      </span>
    </li>
  );
}

export function LifecyclePage({ kind }: { kind: LifecycleKind }) {
  const copy = COPY[kind];
  const reducedMotion = useReducedMotion();

  const skipToContent = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    const heading = document.querySelector<HTMLElement>('.lifecycle-title');
    if (!heading) return;
    event.preventDefault();
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'start', behavior: reducedMotion ? 'auto' : 'smooth' });
  };

  return (
    <>
      <a className="skip-link" href="#main" onClick={skipToContent}>Skip to content</a>
      <header className="lifecycle-topbar">
        <Brand subtitle={null} />
        <ThemeToggle />
      </header>
      <main className="lifecycle-main" id="main">
        {kind === 'uninstall' ? <SadFaceWall /> : null}
        <section className={`lifecycle-grid lifecycle-grid--${kind}`}>
          <AnimatedContent distance={14} duration={0.42} threshold={0.05} className="lifecycle-copy">
            <p className={`lifecycle-status lifecycle-status--${kind}`}>
              <StatusMark kind={kind} />
              {copy.status}
            </p>
            <BlurText
              tag="h1"
              text={copy.title}
              className="lifecycle-title"
              animateBy="words"
              direction="top"
              delay={40}
              stepDuration={0.26}
              easing={(t) => 1 - Math.pow(1 - t, 3)}
              animationFrom={{ opacity: 0, y: 12, filter: 'blur(3px)' }}
              animationTo={[
                { opacity: 0.9, y: 3, filter: 'blur(.75px)' },
                { opacity: 1, y: 0, filter: 'blur(0px)' },
              ]}
            />
            <p className="lifecycle-lede">{copy.lede}</p>

            {copy.setup ? (
              <ol className="lifecycle-setup">
                {copy.setup.map((step, index) => index === 0 ? <PinStep key={step.title} step={step} /> : (
                  <li key={step.title}>
                    <span className="setup-number" aria-hidden="true">{index + 1}</span>
                    <span className="setup-copy">
                      <strong>{step.title}</strong>
                      <span>{step.detail}</span>
                    </span>
                  </li>
                ))}
              </ol>
            ) : null}

            {copy.reasons ? (
              <ul className="lifecycle-reasons">
                {copy.reasons.map((reason) => (
                  <li key={reason}>
                    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                      <path d="M5 12.5 10 17.5 19 7" />
                    </svg>
                    <span>{reason}</span>
                  </li>
                ))}
              </ul>
            ) : null}

            <div className="lifecycle-actions">
              <PrimaryAction
                href={copy.primaryHref}
                label={copy.primaryLabel}
                attention={kind === 'uninstall'}
              />
            </div>
          </AnimatedContent>

          <AnimatedContent distance={12} duration={0.4} delay={0.08} threshold={0.05} className="lifecycle-visual-wrap">
            <LifecycleVisual kind={kind} copy={copy} reducedMotion={reducedMotion} />
          </AnimatedContent>
        </section>
      </main>
    </>
  );
}

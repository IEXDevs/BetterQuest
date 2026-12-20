import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import AnimatedContent from '../bits/AnimatedContent';
import BlurText from '../bits/BlurText';
import LiquidEther from '../bits/LiquidEther';
import PixelCard from '../bits/PixelCard';
import { Brand } from '../components/Brand';
import { ThemeToggle } from '../components/ThemeToggle';
import { EXTENSION_INSTALL_URL } from '../content/links';

const QUEST_STUDENT_URL = 'https://quest.cns.utexas.edu/student/';

const FEATURES = [
  {
    key: 'deadlines',
    title: 'Deadlines in one view',
    gainDetail: 'Every open assignment across your courses, with due dates and progress.',
    lossDetail: 'Gone: every open assignment across your courses, laid out with due dates and progress.',
    cardLabel: 'Deadlines',
    meta: '3 open',
  },
  {
    key: 'streaks',
    title: 'Streaks and freezes',
    gainDetail: 'A daily streak for showing up, with freezes for the busy days.',
    lossDetail: 'Gone: your daily streak, week history, and the freezes that protect a busy day.',
    cardLabel: 'Streaks',
    meta: '',
  },
  {
    key: 'saved',
    title: 'Saved questions and notes',
    gainDetail: 'Bookmark any question with its link and a private note.',
    lossDetail: 'Gone: bookmarked questions, their links, and your private notes.',
    cardLabel: 'Saved',
    meta: '',
  },
  {
    key: 'calendar',
    title: 'Google Calendar sync',
    gainDetail: 'Due dates update in your Google Calendar every day.',
    lossDetail: 'Gone: daily due-date updates in your Google Calendar.',
    cardLabel: 'Calendar',
    meta: 'Daily',
  },
  {
    key: 'tools',
    title: 'Dark mode and PDF tools',
    gainDetail: 'Zoom PDFs, switch to dark mode, and strip clutter from Quest.',
    lossDetail: 'Gone: dark Quest pages, smoother PDF zoom, and the cleaner layout.',
    cardLabel: 'Quest tools',
    meta: 'On',
  },
] as const;

const DUST_MOTES = Array.from({ length: 20 }, (_, index) => ({
  x: 8 + ((index * 31 + 7) % 84),
  y: 10 + ((index * 43 + 11) % 78),
  dx: ((index % 5) - 2) * 2.4 + (index % 2 ? 2 : -2),
  dy: -1.6 - (index % 4) * 1.9,
  rot: (index % 2 ? 1 : -1) * (28 + (index % 5) * 16),
}));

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

type FeatureKey = (typeof FEATURES)[number]['key'];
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
    lede: 'Thanks for adding BetterQuest. Pin it, keep it on, and Quest starts working the way you want.',
    primaryLabel: 'Open Quest',
    primaryHref: QUEST_STUDENT_URL,
    visualTitle: 'What you get',
    setup: [
      {
        title: 'Pin BetterQuest to Chrome',
        detail: "Open the puzzle-piece menu in Chrome's toolbar and pin BetterQuest so it's always one click away.",
      },
      {
        title: 'Turn it on and leave it on',
        detail: 'BetterQuest is on by default. Keep it enabled in Chrome and leave it on for every Quest page.',
      },
      {
        title: 'Use it on Quest',
        detail: 'Open Quest and sign in as usual. Deadlines, streaks, and saved questions appear as you browse.',
      },
    ],
    bullets: FEATURES.map(({ title, gainDetail }) => ({ title, detail: gainDetail })),
  },
  uninstall: {
    status: 'Removed from Chrome',
    title: 'Bring your Quest tools back.',
    lede: 'Quest is back to its default self: deadlines scattered across courses, no streak, no saved questions. Reinstall in one click and pick up where you left off.',
    primaryLabel: 'Reinstall BetterQuest',
    primaryHref: EXTENSION_INSTALL_URL,
    visualTitle: 'What you lose',
    reasons: [
      'One click to reinstall, with no setup and no new account.',
      'Works on every Quest student page as soon as it is added.',
      'Still free, still private, still never touches your answers.',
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
  beats: number[];
  done: number;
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

function readStillCycle(count: number): Cycle {
  return {
    activeIndex: -1,
    holding: true,
    markers: Array.from({ length: count }, () => ({ ...STILL_MARKER, result: 1, complete: true })),
    streams: Array.from({ length: Math.max(0, count - 1) }, () => ({ head: 0, tail: 0 })),
    beats: Array.from({ length: count }, () => 1),
    done: 1,
  };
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
      beats: Array.from({ length: count }, () => keep),
      done: keep,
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

  const beats = Array.from({ length: count }, (_, index) => {
    if (index < activeIndex) return 1;
    if (index === activeIndex) return easeInOutCubic(clamp01((t - 0.08) / 0.5));
    return 0;
  });

  return { activeIndex, holding: false, markers, streams, beats, done: 1 };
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
  const pausedRef = useRef(false);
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

    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = Math.min(64, Math.max(0, now - last));
      last = now;
      if (!pausedRef.current) {
        elapsedRef.current += delta;
        setCycle(readCycle(elapsedRef.current, count));
      }
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [count, reducedMotion, frozenAt]);

  const togglePaused = () => {
    pausedRef.current = !pausedRef.current;
    setPaused(pausedRef.current);
  };

  const selectStep = (index: number) => {
    pausedRef.current = false;
    setPaused(false);
    if (reducedMotion) {
      setCycle(readCycle(index * STEP_MS, count));
      return;
    }
    const totalMs = count * STEP_MS + HOLD_MS;
    const cycleStart = Math.floor(elapsedRef.current / totalMs) * totalMs;
    elapsedRef.current = cycleStart + index * STEP_MS;
    setCycle(readCycle(elapsedRef.current, count));
  };

  return { cycle, paused, togglePaused, selectStep };
}

function FeatureIcon({ feature }: { feature: FeatureKey }) {
  if (feature === 'deadlines') {
    return (
      <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
        <path d="M5 6.5h4M5 12h4M5 17.5h4" />
        <path d="M12 6.5h7M12 12h7M12 17.5h5" />
      </svg>
    );
  }
  if (feature === 'streaks') {
    return (
      <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
        <path d="M12 21c4 0 6-2.3 6-5.4 0-4.1-3.2-5.7-3.3-9.6-2.8 1.5-4.1 4-3.8 7-1.2-.5-2-1.5-2.2-3.2C6.6 11.1 6 13 6 15.3 6 18.6 8.4 21 12 21Z" />
      </svg>
    );
  }
  if (feature === 'saved') {
    return (
      <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
        <path d="M7 4h10v16l-5-3.3L7 20Z" />
      </svg>
    );
  }
  if (feature === 'calendar') {
    return (
      <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
        <rect x="4" y="5.5" width="16" height="14" rx="2.5" />
        <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
      <path d="M4 8h9M17 8h3M4 16h3M11 16h9" />
      <circle cx="14" cy="8" r="2" />
      <circle cx="8" cy="16" r="2" />
    </svg>
  );
}

function CardBody({ feature }: { feature: FeatureKey }) {
  if (feature === 'deadlines') {
    return (
      <div className="card-deadlines">
        <div className="deadline-row">
          <span className="deadline-code">M 408D</span>
          <span className="deadline-name">Sequences &amp; series</span>
          <span className="deadline-time">Fri 10:00 PM</span>
        </div>
        <div className="deadline-row">
          <span className="deadline-code">CH 301</span>
          <span className="deadline-name">Thermochemistry</span>
          <span className="deadline-time">Mon 11:59 PM</span>
        </div>
        <div className="deadline-meter">
          <span><i /></span>
          <em>2 of 5 done</em>
        </div>
      </div>
    );
  }
  if (feature === 'streaks') {
    return (
      <div className="card-streaks">
        <div className="streak-week" aria-hidden="true">
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, index) => (
            <span key={`${day}-${index}`} className={index < 5 ? 'is-lit' : undefined}>{day}</span>
          ))}
        </div>
        <div className="streak-meta">
          <strong>12 day streak</strong>
          <span>Freeze ready</span>
        </div>
      </div>
    );
  }
  if (feature === 'saved') {
    return (
      <div className="card-saved">
        <small>M 408D · Homework 5</small>
        <strong>Question 7</strong>
        <p>Review the ratio test before office hours.</p>
        <span className="saved-tag">Saved</span>
      </div>
    );
  }
  if (feature === 'calendar') {
    return (
      <div className="card-calendar">
        <div className="calendar-event"><em>FRI 10:00 PM</em><span>Sequences &amp; series</span></div>
        <div className="calendar-event"><em>MON 11:59 PM</em><span>Thermochemistry</span></div>
        <small>Updates daily · betterquest.ics</small>
      </div>
    );
  }
  return (
    <div className="card-tools">
      <span className="tools-pdf"><i /></span>
      <div className="tools-chips">
        <span>Dark mode</span>
        <span>PDF zoom</span>
        <span>Cleaner pages</span>
      </div>
    </div>
  );
}

function FeatureCard({
  feature,
  kind,
  beat,
}: {
  feature: (typeof FEATURES)[number];
  kind: LifecycleKind;
  beat: number;
}) {
  const install = kind === 'install';
  const amount = clamp01(beat);
  const added = install ? clamp01((amount - 0.55) / 0.45) : 0;
  const xDraw = install ? 0 : clamp01((amount - 0.14) / 0.26);
  const dust = install ? 0 : clamp01((amount - 0.28) / 0.5);
  const dustOpacity = dust > 0 && dust < 1 ? Math.sin(Math.PI * dust) : 0;
  const ring = install ? 0 : clamp01((amount - 0.08) / 0.42);
  const ringOpacity = ring > 0 && ring < 1 ? Math.sin(Math.PI * ring) * 0.8 : 0;

  return (
    <article
      className={`quest-card quest-card--${feature.key}${install ? ' is-gaining' : ' is-removing'}`}
      style={{ '--beat': amount } as CSSProperties}
    >
      <div className="quest-card-content">
        <header className="quest-card-head">
          <span className="quest-card-icon"><FeatureIcon feature={feature.key} /></span>
          <strong>{feature.cardLabel}</strong>
          {feature.meta ? <span className="quest-card-meta">{feature.meta}</span> : null}
        </header>
        <CardBody feature={feature.key} />
      </div>
      {install ? (
        <span
          className="quest-card-added"
          aria-hidden="true"
          style={{ opacity: added, transform: `scale(${0.6 + added * 0.4})` }}
        >
          <svg viewBox="0 0 24 24">
            <path pathLength={1} d="M5 12.5 10 17.5 19 7" style={{ strokeDashoffset: 1 - added }} />
          </svg>
        </span>
      ) : (
        <span className="quest-card-x" aria-hidden="true" style={{ opacity: amount > 0.01 ? 1 : 0 }}>
          <span
            className="quest-card-x-ring"
            style={{ opacity: ringOpacity, transform: `scale(${0.4 + ring * 1.5})` }}
          />
          <span
            className="quest-card-x-badge"
            style={{
              opacity: clamp01(amount * 4),
              transform: `scale(${0.55 + 0.45 * clamp01(amount * 3.5)})`,
            }}
          >
            <svg viewBox="0 0 24 24">
              <path
                pathLength={1}
                d="M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5"
                style={{ strokeDashoffset: 1 - xDraw }}
              />
            </svg>
          </span>
          <span className="quest-card-x-dust">
            {DUST_MOTES.map((mote, index) => (
              <i
                key={index}
                style={{
                  left: `${mote.x}%`,
                  top: `${mote.y}%`,
                  opacity: dustOpacity,
                  transform: `translate(${mote.dx * dust}px, ${mote.dy * dust}px) scale(${1 - 0.6 * dust}) rotate(${mote.rot * dust}deg)`,
                }}
              />
            ))}
          </span>
        </span>
      )}
    </article>
  );
}

function StageCube({ className }: { className: string }) {
  return (
    <svg className={`stage-cube ${className}`} viewBox="0 0 44 50" aria-hidden="true" focusable="false">
      <path className="stage-cube-top" d="M22 2 42 13 22 24 2 13Z" />
      <path className="stage-cube-left" d="M2 13 22 24v24L2 37Z" />
      <path className="stage-cube-right" d="M42 13 22 24v24l20-11Z" />
    </svg>
  );
}

function QuestStage({ kind, cycle }: { kind: LifecycleKind; cycle: Cycle }) {
  const install = kind === 'install';
  return (
    <>
      <div className={`stage-iso stage-iso--${kind}`} aria-hidden="true">
        <span className="stage-iso-grid" />
        <StageCube className="stage-cube-a" />
        <StageCube className="stage-cube-b" />
        <StageCube className="stage-cube-c" />
      </div>
      <div className={`stage-browser stage-browser--${kind}`} aria-hidden="true">
        <div className="stage-browser-bar">
          <span className="stage-browser-dots"><i /><i /><i /></span>
          <span className="stage-browser-url">quest.cns.utexas.edu/student</span>
          <span className="stage-browser-tools">
            <svg className="stage-puzzle" viewBox="0 0 24 24">
              <path d="M10 4a2 2 0 1 1 4 0h3a1 1 0 0 1 1 1v3a2 2 0 1 1 0 4v3a1 1 0 0 1-1 1h-3a2 2 0 1 0-4 0H7a1 1 0 0 1-1-1v-3a2 2 0 1 0 0-4V5a1 1 0 0 1 1-1Z" />
            </svg>
            <span className={`stage-pin${install ? ' is-pinned' : ' is-gone'}`}>
              <img src="/brand/BetterQuestFavicon.svg" alt="" width={20} height={20} />
              {!install ? (
                <svg className="stage-pin-x" viewBox="0 0 24 24" aria-hidden="true">
                  <path pathLength={1} d="M7 7 17 17M17 7 7 17" />
                </svg>
              ) : null}
            </span>
          </span>
        </div>
        <div className="stage-quest">
          <aside className="stage-rail">
            <span className="is-current">M 408D</span>
            <span>CH 301</span>
            <span>PHY 303K</span>
          </aside>
          <div className="stage-quest-main">
            <div className="stage-quest-head">
              <strong>My Quest</strong>
              <span className="stage-quest-term">Fall 2026</span>
            </div>
            <div className="quest-card-grid">
              {FEATURES.map((feature, index) => (
                <FeatureCard key={feature.key} feature={feature} kind={kind} beat={cycle.beats[index]} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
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
        <span className="lifecycle-cta-label">{label}</span>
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

function LifecycleVisual({
  kind,
  copy,
  cycle,
  paused,
  onTogglePause,
  onSelectStep,
  reducedMotion,
}: {
  kind: LifecycleKind;
  copy: LifecycleCopy;
  cycle: Cycle;
  paused: boolean;
  onTogglePause: () => void;
  onSelectStep: (index: number) => void;
  reducedMotion: boolean;
}) {
  const count = copy.bullets.length;
  const activeNumber = cycle.activeIndex >= 0 ? cycle.activeIndex + 1 : count;
  const stageRef = useRef<HTMLDivElement>(null);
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
  const stageClass = [
    'lifecycle-stage',
    cycle.holding ? 'is-resting' : '',
    paused ? 'is-paused' : '',
  ].filter(Boolean).join(' ');
  const visualClass = [
    'lifecycle-visual',
    `lifecycle-visual--${kind}`,
    paused ? 'is-paused' : '',
  ].join(' ');
  const stepsId = `lifecycle-steps-${kind}`;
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
          <QuestStage kind={kind} cycle={cycle} />
        </div>

        <div className="lifecycle-timeline">
          <div className="timeline-head">
            <strong id={titleId}>{copy.visualTitle}</strong>
            <div className="timeline-tools">
              <span className="timeline-count" aria-label={`Step ${activeNumber} of ${count}`}>
                {activeNumber} / {count}
              </span>
              {!reducedMotion ? (
                <button
                  type="button"
                  className="timeline-pause"
                  onClick={onTogglePause}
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

          <ol id={stepsId} className={`lifecycle-bullets lifecycle-bullets--${kind}`} aria-labelledby={titleId}>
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
                    type="button"
                    className="bullet-trigger"
                    aria-current={marker.active ? 'step' : undefined}
                    aria-label={`${step.title} (step ${index + 1} of ${count})`}
                    onClick={() => onSelectStep(index)}
                  >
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
        </div>
      </div>
    </PixelCard>
  );
}

export function LifecyclePage({ kind }: { kind: LifecycleKind }) {
  const copy = COPY[kind];
  const reducedMotion = useReducedMotion();
  const { cycle, paused, togglePaused, selectStep } = useFeatureCycle(copy.bullets.length, reducedMotion);

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="lifecycle-topbar">
        <Brand subtitle={null} />
        <ThemeToggle />
      </header>
      <main className="lifecycle-main" id="main">
        {kind === 'uninstall' ? <SadFaceWall /> : null}
        <section className={`lifecycle-grid lifecycle-grid--${kind}`}>
          <AnimatedContent distance={26} duration={0.6} threshold={0.05} className="lifecycle-copy">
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
              delay={80}
              stepDuration={0.25}
            />
            <p className="lifecycle-lede">{copy.lede}</p>

            {copy.setup ? (
              <ol className="lifecycle-setup">
                {copy.setup.map((step, index) => (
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

          <AnimatedContent distance={34} duration={0.7} delay={0.06} threshold={0.05} className="lifecycle-visual-wrap">
            <LifecycleVisual
              kind={kind}
              copy={copy}
              cycle={cycle}
              paused={paused}
              onTogglePause={togglePaused}
              onSelectStep={selectStep}
              reducedMotion={reducedMotion}
            />
          </AnimatedContent>
        </section>
      </main>
    </>
  );
}

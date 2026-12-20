import { useEffect, useState, type CSSProperties } from 'react';
import AnimatedContent from '../bits/AnimatedContent';
import BlurText from '../bits/BlurText';
import LiquidEther from '../bits/LiquidEther';
import PixelCard from '../bits/PixelCard';
import { Brand } from '../components/Brand';
import { ThemeToggle } from '../components/ThemeToggle';
import { EXTENSION_INSTALL_URL } from '../content/links';

const QUEST_STUDENT_URL = 'https://quest.cns.utexas.edu/student/';

const FEATURES = [
  { key: 'assignments', title: 'Deadlines', loss: 'Assignment deadlines and progress' },
  { key: 'streaks', title: 'Streaks', loss: 'Streaks and freezes' },
  { key: 'notes', title: 'Saved work', loss: 'Saved questions and notes' },
  { key: 'tools', title: 'Quest tools', loss: 'Dark mode, PDF tools, and cleaner pages' },
] as const;

type FeatureKey = (typeof FEATURES)[number]['key'];
type LifecycleKind = 'install' | 'uninstall';

type LifecycleCopy = {
  eyebrow: string;
  title: string;
  lede: string;
  primaryLabel: string;
  primaryHref: string;
  visualTitle: string;
  visualSteps: string[];
};

const FEATURE_LABELS = FEATURES.map((feature) => feature.loss);

const COPY: Record<LifecycleKind, LifecycleCopy> = {
  install: {
    eyebrow: 'Thanks for installing',
    title: "You're ready for Quest.",
    lede: 'BetterQuest now adds deadline tracking, streaks, saved questions, and cleaner pages as you browse.',
    primaryLabel: 'Open Quest',
    primaryHref: QUEST_STUDENT_URL,
    visualTitle: 'What you get',
    visualSteps: FEATURE_LABELS,
  },
  uninstall: {
    eyebrow: 'Extension removed',
    title: 'Bring your Quest tools back.',
    lede: 'Install BetterQuest again to restore deadline tracking, streaks, saved questions, and cleaner pages.',
    primaryLabel: 'Install BetterQuest',
    primaryHref: EXTENSION_INSTALL_URL,
    visualTitle: 'What you lose',
    visualSteps: FEATURE_LABELS,
  },
};

const STEP_MS = 3200;
const HOLD_MS = 1600;

type FeatureCycle = {
  activeIndex: number;
  featureProgress: number;
  finalAmount: number;
  holding: boolean;
  ringProgress: number;
  streamProgress: number;
  vacuuming: boolean;
};

const STATIC_CYCLE: FeatureCycle = {
  activeIndex: -1,
  featureProgress: 1,
  finalAmount: 1,
  holding: true,
  ringProgress: 1,
  streamProgress: 0,
  vacuuming: false,
};

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

function easeOutCubic(value: number) {
  const t = clamp01(value);
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutCubic(value: number) {
  const t = clamp01(value);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function readCycle(elapsedMs: number, count: number): FeatureCycle {
  const sequenceMs = count * STEP_MS;
  const totalMs = sequenceMs + HOLD_MS;
  const elapsed = elapsedMs % totalMs;

  if (elapsed >= sequenceMs) {
    const holdProgress = clamp01((elapsed - sequenceMs) / HOLD_MS);
    const finalAmount = holdProgress < 0.55 ? 1 : 1 - easeInOutCubic((holdProgress - 0.55) / 0.45);
    return {
      ...STATIC_CYCLE,
      featureProgress: finalAmount,
      finalAmount,
      ringProgress: finalAmount,
    };
  }

  const activeIndex = Math.floor(elapsed / STEP_MS);
  const local = (elapsed % STEP_MS) / STEP_MS;
  const ringProgress = local < 0.5
    ? easeOutCubic(local / 0.5)
    : local < 0.75
      ? 1
      : local < 0.93
        ? 1 - easeInOutCubic((local - 0.75) / 0.18)
        : 0;
  const streamProgress = local < 0.38
    ? 0
    : local < 0.64
      ? easeOutCubic((local - 0.38) / 0.26)
      : local < 0.75
        ? 1
        : local < 0.93
          ? 1 - easeInOutCubic((local - 0.75) / 0.18)
          : 0;

  return {
    activeIndex,
    featureProgress: local < 0.14 ? 0 : local < 0.86 ? easeInOutCubic((local - 0.14) / 0.72) : 1,
    finalAmount: 1,
    holding: false,
    ringProgress,
    streamProgress,
    vacuuming: local >= 0.75 && local < 0.93,
  };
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
  const [cycle, setCycle] = useState<FeatureCycle>(() => (reducedMotion ? STATIC_CYCLE : readCycle(0, count)));

  useEffect(() => {
    if (reducedMotion) {
      setCycle(STATIC_CYCLE);
      return;
    }

    let frame = 0;
    const started = performance.now();
    const tick = (now: number) => {
      setCycle(readCycle(now - started, count));
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [count, reducedMotion]);

  return cycle;
}

function featureAmount(index: number, cycle: FeatureCycle) {
  if (cycle.holding) return cycle.finalAmount;
  if (index < cycle.activeIndex) return 1;
  if (index === cycle.activeIndex) return cycle.featureProgress;
  return 0;
}

function FeatureIcon({ feature }: { feature: FeatureKey }) {
  if (feature === 'assignments') {
    return (
      <svg viewBox="0 0 24 24" focusable="false">
        <path d="M5 6.5h4M5 12h4M5 17.5h4" />
        <path d="M12 6.5h7M12 12h7M12 17.5h5" />
      </svg>
    );
  }
  if (feature === 'streaks') {
    return (
      <svg viewBox="0 0 24 24" focusable="false">
        <path d="M12 21c4 0 6-2.3 6-5.4 0-4.1-3.2-5.7-3.3-9.6-2.8 1.5-4.1 4-3.8 7-1.2-.5-2-1.5-2.2-3.2C6.6 11.1 6 13 6 15.3 6 18.6 8.4 21 12 21Z" />
      </svg>
    );
  }
  if (feature === 'notes') {
    return (
      <svg viewBox="0 0 24 24" focusable="false">
        <path d="M7 4h10v16l-5-3.3L7 20Z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" focusable="false">
      <path d="M4 8h9M17 8h3M4 16h3M11 16h9" />
      <circle cx="14" cy="8" r="2" />
      <circle cx="8" cy="16" r="2" />
    </svg>
  );
}

function FeatureBody({ feature }: { feature: FeatureKey }) {
  if (feature === 'assignments') {
    return (
      <div className="feature-demo feature-demo--assignments">
        <span className="feature-line feature-line--wide" />
        <span className="feature-line feature-line--mid" />
        <div className="feature-meter"><span /></div>
      </div>
    );
  }
  if (feature === 'streaks') {
    return (
      <div className="feature-demo feature-demo--streaks">
        <div className="streak-pills" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
          <span />
        </div>
        <strong>6 day</strong>
      </div>
    );
  }
  if (feature === 'notes') {
    return (
      <div className="feature-demo feature-demo--notes">
        <span className="note-tab" />
        <span className="feature-line feature-line--wide" />
        <span className="feature-line feature-line--mid" />
      </div>
    );
  }
  return (
    <div className="feature-demo feature-demo--tools">
      <span className="pdf-window"><i /></span>
      <span className="tool-slider"><i /></span>
    </div>
  );
}

function QuestFeatureCard({
  feature,
  index,
  kind,
  cycle,
}: {
  feature: (typeof FEATURES)[number];
  index: number;
  kind: LifecycleKind;
  cycle: FeatureCycle;
}) {
  const amount = featureAmount(index, cycle);
  const active = !cycle.holding && cycle.activeIndex === index;
  const install = kind === 'install';
  const opacity = install ? 0.08 + amount * 0.92 : 1 - amount * 0.72;
  const translateY = install ? (1 - amount) * 30 : amount * 18;
  const scale = install ? 0.84 + amount * 0.16 : 1 - amount * 0.1;
  const filter = install
    ? `saturate(${0.45 + amount * 0.55}) brightness(${0.74 + amount * 0.26})`
    : `grayscale(${amount * 0.66}) saturate(${1 - amount * 0.54}) brightness(${1 - amount * 0.16})`;
  const xFirstProgress = install ? 0 : clamp01(amount * 2.1);
  const xSecondProgress = install ? 0 : clamp01((amount - 0.42) * 2.1);

  return (
    <article
      className={`quest-feature quest-feature--${feature.key}${active ? ' is-active' : ''}${install ? ' is-gaining' : ' is-removing'}`}
      style={{
        '--feature-content-opacity': opacity,
        '--feature-content-filter': filter,
        transform: `translateY(${translateY}px) scale(${scale})`,
      } as CSSProperties}
    >
      <div className="quest-feature-head">
        <span className="quest-feature-icon"><FeatureIcon feature={feature.key} /></span>
        <strong>{feature.title}</strong>
      </div>
      <FeatureBody feature={feature.key} />
      {!install ? (
        <svg className="quest-feature-x" viewBox="0 0 100 100" focusable="false" aria-hidden="true">
          <path
            d="M18 18 L82 82"
            pathLength={1}
            style={{ strokeDashoffset: 1 - xFirstProgress }}
          />
          <path
            d="M82 18 L18 82"
            pathLength={1}
            style={{ strokeDashoffset: 1 - xSecondProgress }}
          />
        </svg>
      ) : (
        <span className="quest-feature-gain" aria-hidden="true" />
      )}
    </article>
  );
}

function QuestPageVisual({ kind, cycle }: { kind: LifecycleKind; cycle: FeatureCycle }) {
  return (
    <div className={`quest-page-visual quest-page-visual--${kind}`} aria-hidden="true">
      <div className="quest-liquid-layer">
        <LiquidEther
          primaryColor="#6d28d9"
          secondaryColor="#a855f7"
          accentColor="#f97316"
          waveSpeed={0.72}
        />
      </div>
      <div className="quest-browser-frame">
        <div className="quest-browser-top">
          <span className="quest-address">quest.cns.utexas.edu</span>
          <span className="quest-extension-chip">BQ</span>
        </div>
        <div className="quest-workspace">
          <div className="quest-sidebar">
            <span />
            <span />
            <span />
          </div>
          <div className="quest-feature-grid">
            {FEATURES.map((feature, index) => (
              <QuestFeatureCard key={feature.key} feature={feature} index={index} kind={kind} cycle={cycle} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function StepMarker({ kind, progress, active }: { kind: LifecycleKind; progress: number; active: boolean }) {
  const radius = 15.5;
  const circumference = 2 * Math.PI * radius;
  return (
    <span className={`lifecycle-step-marker lifecycle-step-marker--${kind}${active ? ' is-active' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 40 40" focusable="false">
        <circle className="marker-track" cx="20" cy="20" r={radius} />
        <circle
          className="marker-progress"
          cx="20"
          cy="20"
          r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamp01(progress))}
          transform="rotate(-90 20 20)"
        />
      </svg>
      <span className="marker-core" />
    </span>
  );
}

function FeatureTimeline({ kind, copy, cycle }: { kind: LifecycleKind; copy: LifecycleCopy; cycle: FeatureCycle }) {
  return (
    <>
      <div className="lifecycle-loss-heading">
        <strong>{copy.visualTitle}</strong>
      </div>
      <ul className={`lifecycle-loss-list lifecycle-loss-list--${kind}`}>
        {copy.visualSteps.map((step, index) => {
          const active = !cycle.holding && cycle.activeIndex === index;
          const completed = cycle.holding || index < cycle.activeIndex;
          const markerProgress = cycle.holding
            ? cycle.finalAmount
            : completed
              ? 1
              : active
                ? cycle.ringProgress
                : 0;
          const streamProgress = active && index < copy.visualSteps.length - 1 ? cycle.streamProgress : 0;
          return (
            <li key={step} className={active ? 'is-active' : completed ? 'is-complete' : undefined}>
              <StepMarker kind={kind} progress={markerProgress} active={active} />
              <strong>{step}</strong>
              {index < copy.visualSteps.length - 1 ? (
                <span className="lifecycle-loss-stream" aria-hidden="true">
                  <span
                    className={`lifecycle-loss-stream-fill${active && cycle.vacuuming ? ' is-vacuuming' : ''}`}
                    style={{ height: `${streamProgress * 100}%`, opacity: streamProgress > 0.01 ? 1 : 0 }}
                  />
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function PrimaryAction({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="rainbow-halo-btn rainbow-halo-btn--lg lifecycle-action lifecycle-action-primary"
    >
      <span className="rainbow-halo-blur" aria-hidden="true" />
      <span className="rainbow-halo-ring" aria-hidden="true" />
      <span className="rainbow-halo-surface">
        <span className="rainbow-btn-text">{label}</span>
        <span className="rainbow-btn-arrow" aria-hidden="true">↗</span>
      </span>
    </a>
  );
}


function LifecycleVisualPanel({ kind, copy }: { kind: LifecycleKind; copy: LifecycleCopy }) {
  const reducedMotion = useReducedMotion();
  const cycle = useFeatureCycle(copy.visualSteps.length, reducedMotion);

  return (
    <PixelCard
      variant="purple"
      gap={10}
      speed={18}
      colors="#09090b,#121018,#191226,#241842,#3b2a68"
      className={`lifecycle-visual lifecycle-visual--${kind}`}
    >
      <div className="lifecycle-visual-inner">
        <QuestPageVisual kind={kind} cycle={cycle} />
        <FeatureTimeline kind={kind} copy={copy} cycle={cycle} />
      </div>
    </PixelCard>
  );
}

export function LifecyclePage({ kind }: { kind: LifecycleKind }) {
  const copy = COPY[kind];

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="lifecycle-topbar">
        <Brand subtitle={null} />
        <ThemeToggle />
      </header>
      <main className="lifecycle-main" id="main">
        <section className={`lifecycle-grid lifecycle-grid--${kind}`}>
          <AnimatedContent distance={30} duration={0.65} threshold={0.05} className="lifecycle-copy">
            <p className="lifecycle-eyebrow">{copy.eyebrow}</p>
            <BlurText
              tag="h1"
              text={copy.title}
              className="lifecycle-title"
              animateBy="words"
              direction="top"
              delay={85}
              stepDuration={0.26}
            />
            <p className="lifecycle-lede">{copy.lede}</p>
            <div className="lifecycle-actions">
              <PrimaryAction href={copy.primaryHref} label={copy.primaryLabel} />
            </div>
          </AnimatedContent>

          <AnimatedContent distance={38} duration={0.75} delay={0.08} threshold={0.05} className="lifecycle-visual-wrap">
            <LifecycleVisualPanel kind={kind} copy={copy} />
          </AnimatedContent>
        </section>
      </main>
    </>
  );
}

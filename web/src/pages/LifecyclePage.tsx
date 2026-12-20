import AnimatedContent from '../bits/AnimatedContent';
import BlurText from '../bits/BlurText';
import PixelCard from '../bits/PixelCard';
import { Brand } from '../components/Brand';
import { ThemeToggle } from '../components/ThemeToggle';
import { EXTENSION_INSTALL_URL } from '../content/links';

const QUEST_STUDENT_URL = 'https://quest.cns.utexas.edu/student/';
const CONTACT_URL = 'https://iexdevs.com/contact';

type LifecycleKind = 'install' | 'uninstall';

type LifecycleCopy = {
  eyebrow: string;
  title: string;
  lede: string;
  primaryLabel: string;
  primaryHref: string;
  secondaryLabel: string;
  secondaryHref: string;
  visualTitle: string;
  visualSteps: string[];
};

const COPY: Record<LifecycleKind, LifecycleCopy> = {
  install: {
    eyebrow: 'Thanks for installing',
    title: "You're ready for Quest.",
    lede: 'BetterQuest starts organizing assignments as you open them.',
    primaryLabel: 'Open Quest',
    primaryHref: QUEST_STUDENT_URL,
    secondaryLabel: 'See features',
    secondaryHref: '/',
    visualTitle: 'First run',
    visualSteps: [
      'Open Quest and sign in',
      'Visit a course',
      'Track the week',
    ],
  },
  uninstall: {
    eyebrow: 'Extension removed',
    title: 'Sorry to see you go.',
    lede: 'BetterQuest is off this browser.',
    primaryLabel: 'Reinstall BetterQuest',
    primaryHref: EXTENSION_INSTALL_URL,
    secondaryLabel: 'Send feedback',
    secondaryHref: CONTACT_URL,
    visualTitle: 'What you lose',
    visualSteps: [
      'Assignment deadlines and progress',
      'Streaks and freezes',
      'Saved questions and notes',
      'Dark mode, PDF tools, and cleaner pages',
    ],
  },
};

function LossIsoScene() {
  return (
    <div className="lifecycle-iso-scene" aria-hidden="true">
      <svg viewBox="0 0 320 164" focusable="false">
        <defs>
          <linearGradient id="iso-paper" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#fffdf8" />
            <stop offset="0.58" stopColor="#efe7ff" />
            <stop offset="1" stopColor="#c4b5fd" />
          </linearGradient>
          <linearGradient id="iso-paper-warm" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#fff7ed" />
            <stop offset="0.62" stopColor="#f3e8ff" />
            <stop offset="1" stopColor="#d8b4fe" />
          </linearGradient>
          <clipPath id="iso-floor-clip">
            <polygon points="160,18 292,78 160,140 28,78" />
          </clipPath>
        </defs>

        <ellipse cx="160" cy="132" rx="94" ry="18" fill="#000000" opacity=".24" />
        <polygon points="160,18 292,78 160,140 28,78" fill="#a855f7" opacity=".08" stroke="#c4b5fd" strokeOpacity=".24" />
        <g clipPath="url(#iso-floor-clip)" stroke="#c4b5fd" strokeOpacity=".16" strokeWidth="1">
          <path d="M48 70 L180 132" />
          <path d="M80 54 L212 116" />
          <path d="M112 38 L244 100" />
          <path d="M48 86 L176 24" />
          <path d="M80 102 L208 40" />
          <path d="M112 118 L240 56" />
        </g>

        <ellipse cx="109" cy="91" rx="45" ry="10" fill="#000000" opacity=".2" />
        <ellipse cx="227" cy="76" rx="42" ry="9" fill="#000000" opacity=".18" />
        <ellipse cx="161" cy="148" rx="76" ry="13" fill="#000000" opacity=".22" />

        <g className="iso-scene-float iso-scene-float-b">
          <g className="iso-scene-part iso-scene-part--tools">
            <polygon points="52,64 105,37 164,58 111,88" fill="url(#iso-paper)" stroke="#e9d5ff" strokeWidth="1" />
            <polygon points="52,64 111,88 111,96 52,72" fill="#241542" />
            <polygon points="111,88 164,58 164,66 111,96" fill="#3b2a68" />
            <path d="M73 61 L126 82" stroke="#7c3aed" strokeWidth="3" strokeLinecap="round" opacity=".72" />
            <path d="M84 54 L137 75" stroke="#c4b5fd" strokeWidth="2" strokeLinecap="round" opacity=".8" />
            <circle cx="91" cy="67" r="2.6" fill="#f97316" />
            <circle cx="105" cy="73" r="2.2" fill="#a855f7" />
          </g>
        </g>

        <g className="iso-scene-float iso-scene-float-c">
          <g className="iso-scene-part iso-scene-part--notes">
            <polygon points="177,48 223,24 276,45 230,72" fill="url(#iso-paper-warm)" stroke="#e9d5ff" strokeWidth="1" />
            <polygon points="177,48 230,72 230,80 177,56" fill="#241542" />
            <polygon points="230,72 276,45 276,53 230,80" fill="#3b2a68" />
            <path d="M198 45 L240 63" stroke="#7c3aed" strokeWidth="3" strokeLinecap="round" opacity=".72" />
            <path d="M209 38 L250 55" stroke="#fdba74" strokeWidth="2" strokeLinecap="round" opacity=".9" />
            <path d="M220 42 L231 38 L242 43 L242 54 L231 50 L220 54 Z" fill="#f97316" opacity=".92" />
          </g>
        </g>

        <g className="iso-scene-float iso-scene-float-a">
          <g className="iso-scene-part iso-scene-part--assignments">
            <polygon points="76,103 159,61 246,99 162,143" fill="url(#iso-paper)" stroke="#e9d5ff" strokeWidth="1" />
            <polygon points="76,103 162,143 162,153 76,113" fill="#211238" />
            <polygon points="162,143 246,99 246,109 162,153" fill="#3b2a68" />
            <path d="M105 96 L184 130" stroke="#4c1d95" strokeWidth="4" strokeLinecap="round" opacity=".72" />
            <path d="M121 88 L200 122" stroke="#7c3aed" strokeWidth="3" strokeLinecap="round" opacity=".66" />
            <path d="M94 108 L143 132" stroke="#c4b5fd" strokeWidth="3" strokeLinecap="round" opacity=".78" />
            <circle cx="112" cy="104" r="3.4" fill="#f97316" />
            <circle cx="128" cy="111" r="2.8" fill="#a855f7" />
          </g>
        </g>

        <g className="iso-scene-float iso-scene-float-d">
          <g className="iso-scene-part iso-scene-part--streaks">
            <polygon points="255,88 266,81 278,88 267,95" fill="#f97316" opacity=".95" />
            <polygon points="255,88 267,95 267,101 255,94" fill="#9a3412" />
            <polygon points="267,95 278,88 278,94 267,101" fill="#c2410c" />
          </g>
        </g>
      </svg>
    </div>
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

function SecondaryAction({ href, label }: { href: string; label: string }) {
  const external = href.startsWith('https://');
  return (
    <a
      href={href}
      target={external ? '_blank' : undefined}
      rel={external ? 'noopener noreferrer' : undefined}
      className="button button-quiet lifecycle-action lifecycle-action-secondary"
    >
      {label}
      {external ? <span aria-hidden="true">↗</span> : null}
    </a>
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
              <SecondaryAction href={copy.secondaryHref} label={copy.secondaryLabel} />
            </div>
          </AnimatedContent>

          <AnimatedContent distance={38} duration={0.75} delay={0.08} threshold={0.05} className="lifecycle-visual-wrap">
            <PixelCard
              variant="purple"
              gap={10}
              speed={18}
              colors="#09090b,#121018,#191226,#241842,#3b2a68"
              className={`lifecycle-visual lifecycle-visual--${kind}`}
            >
              <div className="lifecycle-visual-inner">
                {kind === 'uninstall' ? (
                  <>
                    <LossIsoScene />
                    <div className="lifecycle-loss-heading">
                      <strong>{copy.visualTitle}</strong>
                    </div>
                    <ul className="lifecycle-loss-list">
                      {copy.visualSteps.map((step, index) => (
                        <li key={step}>
                          <span className="lifecycle-loss-x" aria-hidden="true">×</span>
                          <strong>{step}</strong>
                          {index < copy.visualSteps.length - 1 ? (
                            <span className="lifecycle-loss-stream" aria-hidden="true">
                              <span className="lifecycle-loss-stream-fill" />
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <>
                    <div className="lifecycle-visual-head">
                      <img src="/brand/BetterQuestFavicon.svg" alt="" width="42" height="42" />
                      <strong>{copy.visualTitle}</strong>
                    </div>
                    <div className="lifecycle-visual-steps">
                      {copy.visualSteps.map((step, index) => (
                        <div className="lifecycle-visual-step" key={step}>
                          <span className="lifecycle-step-index" aria-hidden="true">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <div>
                            <strong>{step}</strong>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </PixelCard>
          </AnimatedContent>
        </section>
      </main>
    </>
  );
}

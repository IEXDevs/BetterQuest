import type { CSSProperties } from 'react';
import AnimatedContent from '../bits/AnimatedContent';
import BlurText from '../bits/BlurText';
import PixelCard from '../bits/PixelCard';
import { Brand } from '../components/Brand';
import { ThemeToggle } from '../components/ThemeToggle';
import { EXTENSION_INSTALL_URL } from '../content/links';

const QUEST_STUDENT_URL = 'https://quest.cns.utexas.edu/student/';
const CONTACT_URL = 'https://iexdevs.com/contact';

type LifecycleKind = 'install' | 'uninstall';

type LifecycleStep = {
  title: string;
  body: string;
};

type LifecycleCopy = {
  eyebrow: string;
  title: string;
  lede: string;
  primaryLabel: string;
  primaryHref: string;
  secondaryLabel: string;
  secondaryHref: string;
  facts: string[];
  visualTitle: string;
  visualSteps: LifecycleStep[];
  visualFooter: string;
};

const COPY: Record<LifecycleKind, LifecycleCopy> = {
  install: {
    eyebrow: 'Thanks for installing',
    title: "You're ready for Quest.",
    lede: 'Open Quest and sign in. BetterQuest starts organizing assignments as you open them.',
    primaryLabel: 'Open Quest',
    primaryHref: QUEST_STUDENT_URL,
    secondaryLabel: 'See features',
    secondaryHref: '/',
    facts: ['Runs only on Quest student pages', 'Never submits answers'],
    visualTitle: 'First run',
    visualSteps: [
      { title: 'Open Quest', body: 'Sign in as usual.' },
      { title: 'Visit a course', body: 'Assignments appear as you open pages.' },
      { title: 'Track the week', body: 'Streaks, bookmarks, and deadlines stay together.' },
    ],
    visualFooter: 'No extra account or setup needed.',
  },
  uninstall: {
    eyebrow: 'Extension removed',
    title: 'Sorry to see you go.',
    lede: 'BetterQuest is off this browser.',
    primaryLabel: 'Reinstall BetterQuest',
    primaryHref: EXTENSION_INSTALL_URL,
    secondaryLabel: 'Send feedback',
    secondaryHref: CONTACT_URL,
    facts: [],
    visualTitle: 'What you lose',
    visualSteps: [
      { title: 'Assignment tracking', body: 'Deadlines, completion progress, and course summaries disappear.' },
      { title: 'Streak progress', body: 'Your streak and freezes are deleted from this browser.' },
      { title: 'Saved questions', body: 'Bookmarks and notes are deleted from this browser.' },
      { title: 'Quest tools', body: 'Dark mode, interactive PDF tools, review progress, and cleaner course pages turn off.' },
    ],
    visualFooter: 'Reinstalling starts fresh.',
  },
};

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
            {copy.facts.length > 0 ? (
              <div className="lifecycle-facts" aria-label="Product facts">
                {copy.facts.map((fact) => (
                  <span key={fact}>{fact}</span>
                ))}
              </div>
            ) : null}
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
                <div className="lifecycle-visual-head">
                  <img src="/brand/BetterQuestFavicon.svg" alt="" width="42" height="42" />
                  <strong>{copy.visualTitle}</strong>
                  {kind === 'uninstall' ? (
                    <span className="lifecycle-iso-emblem" aria-hidden="true">
                      {[0, 1, 2, 3].map((layer) => (
                        <i
                          key={layer}
                          style={{
                            '--iso-z': `${layer * 8}px`,
                            '--iso-delay': `${layer * -0.55}s`,
                          } as CSSProperties}
                        />
                      ))}
                    </span>
                  ) : null}
                </div>
                <div className={`lifecycle-visual-steps${kind === 'uninstall' ? ' lifecycle-visual-steps--isometric' : ''}`}>
                  {copy.visualSteps.map((step, index) => (
                    <div
                      className="lifecycle-visual-step"
                      key={step.title}
                      style={{ '--step-delay': `${index * -0.7}s` } as CSSProperties}
                    >
                      <span className={`lifecycle-step-index${kind === 'uninstall' ? ' lifecycle-step-index--loss' : ''}`} aria-hidden="true">
                        {kind === 'uninstall' ? '×' : String(index + 1).padStart(2, '0')}
                      </span>
                      <div>
                        <strong>{step.title}</strong>
                        <p>{step.body}</p>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="lifecycle-visual-footer">{copy.visualFooter}</div>
              </div>
            </PixelCard>
          </AnimatedContent>
        </section>
      </main>
    </>
  );
}

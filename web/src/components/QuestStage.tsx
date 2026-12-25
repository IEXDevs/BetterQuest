import { memo } from 'react';
import { FeatureDissolve } from './FeatureDissolve';

const assignments = [
  { code: 'M 408D', due: '3:00 PM', color: '#9b64ff', day: 2 },
  { code: 'CH 301', due: '10:00 PM', color: '#f77c34', day: 5 },
  { code: 'PHY 303K', due: '11:59 PM', color: '#16c4b5', day: 9 },
];

function Calendar() {
  return (
    <g transform="translate(336 126) skewY(-16)">
      <g className="quest-book">
        {[-19, -11, -6, 0].map((x, i) => (
          <rect key={x} x={x} y={x * .69} width="268" height="203" rx="21"
            fill={['#5a27af', '#9474dc', '#c8b1ef', 'url(#quest-paper)'][i]} stroke="#e0cbff" strokeWidth="1.3" />
        ))}
        <path fill="url(#quest-purple)" d="M0 22Q0 0 21 0h226q21 0 21 22v32H0Z" />
        <rect className="quest-dark-paper" y="54" width="268" height="149" rx="18" fill="#1b1038" opacity="0" />
        <text x="19" y="39" fontSize="21" fill="white" fontWeight="800">This week</text>
        {[35, 80, 185, 230].map(x => (
          <g key={x} transform={`translate(${x} 0)`}>
            <circle cy="10" r="8" fill="#431a86" />
            <path d="M-14-8q0-23 8-23T2-19V9" stroke="#4e277c" strokeWidth="11" strokeLinecap="round" fill="none" />
            <path d="M-14-8q0-23 8-23T2-19V9" stroke="url(#quest-metal)" strokeWidth="8" strokeLinecap="round" fill="none" />
          </g>
        ))}
        {Array.from({ length: 12 }, (_, i) => {
          const event = assignments.find(a => a.day === i);
          return (
            <g key={i} transform={`translate(${18 + (i % 4) * 60} ${68 + Math.floor(i / 4) * 42})`}>
              <rect className="quest-day" width="52" height="35" rx="8" fill="#dacbf2" />
              {event && <g className="quest-date">
                <rect y="-3" width="52" height="35" rx="8" fill={event.color} />
                <path d="m17 14 7 7 12-14" fill="none" stroke="white" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
              </g>}
            </g>
          );
        })}
        <g transform="translate(196 0)">
          <path className="quest-bookmark" d="M0 0h26v82l-13-11L0 82Z" fill="url(#quest-gold)" stroke="#ffce7e" strokeWidth="1.5" />
        </g>
      </g>
    </g>
  );
}

function Streak() {
  return (
    <g className="quest-streak" transform="translate(55 67) skewY(16)">
      <text x="5" y="20" fontWeight="800" fontSize="21" fill="var(--quest-text, #f6edff)">5-day streak</text>
      <path d="M14 54H195" stroke="#ae89fa" strokeWidth="5" />
      {[0, 1, 2, 3, 4].map(i => (
        <g key={i} transform={`translate(${20 + i * 44} 52)`}>
          <g className="quest-link" style={{ animationDelay: `${1400 + i * 85}ms` }}>
            <circle cy="5" r="18" fill="#532896" />
            <circle r="18" fill="url(#quest-purple)" stroke="#e2c9fc" strokeWidth="2" />
            <path d="m-8 0 6 6 10-12" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </g>
      ))}
    </g>
  );
}

function Assignments() {
  return (
    <g transform="translate(65 158) skewY(16)">
      {assignments.map(({ code, color, due }, i) => (
        <g key={code} className="quest-assignment" transform={`translate(${i * 11} ${i * 47})`}>
          <g className="quest-slip">
            <rect y="6" width="220" height="39" rx="10" fill="#532896" />
            <rect width="220" height="39" rx="10" fill="url(#quest-slip)" stroke="#ae89fa" strokeWidth="1.5" />
            <rect x="12" y="11" width="16" height="17" rx="4" fill={color} />
            <text x="38" y="26" fill="var(--quest-text, white)" fontSize="17" fontWeight="750">{code}</text>
            <text x="207" y="25" fill="var(--quest-detail, #e6d9ff)" fontSize="15" textAnchor="end" fontWeight="600">{due}</text>
          </g>
        </g>
      ))}
    </g>
  );
}

function NightSwitch() {
  return (
    <g transform="translate(562 272) skewY(-16)">
      <g className="quest-night">
        <rect x="-36" y="-6" width="121" height="61" rx="30" fill="#6f3cac" />
        <rect x="-28" width="121" height="61" rx="30" fill="url(#quest-slip)" stroke="#c1a3fc" strokeWidth="2" />
        <g className="quest-knob">
          <circle cx="62" cy="30" r="24" fill="url(#quest-purple)" stroke="#f3e4ff" strokeWidth="2" />
          <path d="M62 15a15 15 0 1 0 15 20Q57 38 62 15" fill="#fff5d8" />
        </g>
      </g>
    </g>
  );
}

const features: Record<string, {
  center: readonly [number, number];
  patches: readonly (readonly [number, number, number, number])[];
}> = {
  deadlines: { center: [180, 249], patches: [[175, 211, 217, 42], [186, 261, 217, 42], [197, 311, 217, 42]] },
  streaks: { center: [163, 132], patches: [[162, 132, 207, 66]] },
  saved: { center: [545, 104], patches: [[545, 104, 27, 80]] },
  calendar: { center: [457, 213], patches: [[500, 161, 50, 34], [440, 220, 50, 34], [440, 262, 50, 34]] },
  tools: { center: [591, 292], patches: [[591, 292, 115, 53]] },
};

// Only change the scene at feature boundaries. The timeline updates on every frame.
export const QuestStage = memo(function QuestStage({ feature, removed }: {
  feature: string;
  removed: boolean;
}) {
  return (
    <svg className="quest-model" data-feature={feature} data-removed={removed} viewBox="0 0 720 380" aria-hidden="true">
      <defs>
        <linearGradient id="quest-paper" x2=".8" y2="1">
          <stop stopColor="white" /><stop offset="1" stopColor="#e6dcff" />
        </linearGradient>
        <linearGradient id="quest-purple" x2=".9" y2=".7">
          <stop stopColor="#bd7fff" /><stop offset="1" stopColor="#6525d9" />
        </linearGradient>
        <linearGradient id="quest-gold" x2=".18" y2="1">
          <stop stopColor="#fff3b8" /><stop offset=".47" stopColor="#ffb52b" /><stop offset="1" stopColor="#f86616" />
        </linearGradient>
        <linearGradient id="quest-metal">
          <stop stopColor="#7751b5" /><stop offset=".55" stopColor="white" /><stop offset="1" stopColor="#c596ff" />
        </linearGradient>
        <linearGradient id="quest-slip" x2=".95" y2=".7">
          <stop stopColor="var(--quest-front, #5b358a)" /><stop offset="1" stopColor="var(--quest-back, #241540)" />
        </linearGradient>
        <radialGradient id="quest-glow">
          <stop stopColor="#944aff" stopOpacity=".68" /><stop offset="1" stopColor="#7021ff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse className="quest-aura" cx="373" cy="222" rx="350" ry="160" fill="url(#quest-glow)" />
      <g transform="translate(381 287) skewY(-15)">
        <rect x="-60" y="-24" width="319" height="83" rx="26" fill="#120b24" stroke="#5e399e" strokeWidth="3" />
        <rect x="-64" y="-34" width="319" height="83" rx="26" fill="url(#quest-slip)" stroke="#ac76ff" strokeWidth="2" />
      </g>
      <Calendar />
      <Streak />
      <Assignments />
      <NightSwitch />
      {features[feature] && (
        <FeatureDissolve key={feature} removed={removed} id="quest-loss" {...features[feature]} />
      )}
      <g className="quest-stars" fill="var(--quest-spark, #ffe197)">
        {[ [54, 45], [221, 53], [281, 102], [637, 117], [453, 325] ].map(([x, y], i) =>
          <path key={x} transform={`translate(${x} ${y}) scale(${i % 2 ? 1 : .6})`} d="M0-15Q1-1 12 0 1 1 0 15-1 1-12 0-1-1 0-15" />
        )}
      </g>
    </svg>
  );
});

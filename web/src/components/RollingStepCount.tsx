import { useLayoutEffect, useRef } from 'react';

const ROLL_EASING = 'cubic-bezier(.65,0,.25,1)';
const ROLL_DURATION = 600;

// Text-motion rule: only the changed digit moves, inside a fixed-width tabular slot, while a
// visually hidden copy carries the value for assistive tech. Reduced motion swaps in place.
function paintCells(host: HTMLElement, value: number, total: number) {
  host.textContent = '';
  const slot = document.createElement('span');
  slot.className = 'roll-slot';
  const cell = document.createElement('span');
  cell.className = 'roll-cell';
  cell.textContent = String(value);
  slot.append(cell);
  host.append(slot, document.createTextNode(` / ${total}`));
  return { slot, cell };
}

export function RollingStepCount({
  value,
  total,
  reducedMotion,
}: {
  value: number;
  total: number;
  reducedMotion: boolean;
}) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const currentRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const previous = currentRef.current;
    currentRef.current = value;
    const { slot, cell: incoming } = paintCells(host, value, total);

    if (previous === null || previous === value || reducedMotion) return;
    if (typeof incoming.animate !== 'function') return;

    const dir = value > previous ? 1 : -1;
    const outgoing = document.createElement('span');
    outgoing.className = 'roll-cell is-outgoing';
    outgoing.textContent = String(previous);
    outgoing.setAttribute('aria-hidden', 'true');
    slot.append(outgoing);

    incoming.animate(
      [
        { transform: `translateY(${dir * 105}%)`, opacity: 0 },
        { transform: 'translateY(0)', opacity: 1 },
      ],
      { duration: ROLL_DURATION, easing: ROLL_EASING, fill: 'both' },
    );
    const exit = outgoing.animate(
      [
        { transform: 'translateY(0)', opacity: 1 },
        { transform: `translateY(${-dir * 105}%)`, opacity: 0 },
      ],
      { duration: ROLL_DURATION, easing: ROLL_EASING, fill: 'both' },
    );
    exit.finished.then(
      () => outgoing.remove(),
      () => {},
    );
  }, [value, total, reducedMotion]);

  return (
    <span className="timeline-count">
      <span className="visually-hidden">Step {value} of {total}</span>
      <span ref={hostRef} className="timeline-count-visual" aria-hidden="true" />
    </span>
  );
}

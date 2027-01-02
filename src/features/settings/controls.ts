/** Shared control styling for BetterQuest surfaces (settings menu, setup modal).
 *  Apple-style switches and pressable buttons, drawn from state attributes so
 *  styles and assistive tech always agree. */
export const APPLE_SWITCH_CSS = `
  .apple-switch {
    appearance: none;
    -webkit-appearance: none;
    width: 52px;
    height: 32px;
    border-radius: 999px;
    background: var(--bq-switch-off, #e9e9ee);
    position: relative;
    flex: none;
    margin: 0;
    border: none;
    cursor: pointer;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
    transition: background-color 0.22s cubic-bezier(.2, 0, 0, 1);
  }
  .apple-switch::after {
    content: '';
    position: absolute;
    top: 2px;
    left: 2px;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 3px 8px rgba(15, 23, 42, 0.18), 0 0 1px rgba(15, 23, 42, 0.12);
    transition: transform 0.28s cubic-bezier(.34, 1.25, .4, 1);
  }
  .apple-switch:checked { background: #34c759; }
  .apple-switch:checked::after { transform: translateX(20px); }
  .apple-switch:focus-visible { outline: 2px solid #818cf8; outline-offset: 2px; }
  .apple-switch:disabled { opacity: 0.45; cursor: default; }
  @media (hover: hover) {
    .apple-switch:hover:not(:disabled) { filter: brightness(0.97); }
  }
  @media (prefers-reduced-motion: reduce) {
    .apple-switch, .apple-switch::after { transition: none; }
  }
`;

export const PRESSABLE_CSS = `
  .pressable {
    touch-action: manipulation;
    cursor: pointer;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
    transition: transform 0.1s cubic-bezier(.3, .6, .3, 1), background-color 0.16s ease, filter 0.16s ease, opacity 0.16s ease;
  }
  .pressable:active { transform: scale(0.97); }
  .pressable:focus-visible { outline: 2px solid #818cf8; outline-offset: 2px; }
  @media (hover: hover) {
    .pressable:hover { filter: brightness(1.07); }
  }
  @media (prefers-reduced-motion: reduce) {
    .pressable:active { transform: none; }
  }
`;

export function createAppleSwitch(document: Document, label: string): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.className = 'apple-switch';
  input.setAttribute('role', 'switch');
  input.setAttribute('aria-label', label);
  return input;
}

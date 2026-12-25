import type { CSSProperties } from "react";

// Use the same stable pattern for server rendering, replay and keyboard jumps.
// Adjacent cells disappear in different phases, with a drift from right to left.
const phases = Array.from({ length: 12 }, () => "");
for (let row = 0; row < 12; row++) {
  for (let col = 0; col < 20; col++) {
    const phase = Math.floor((19 - col) / 3) + ((row * 7 + col * 5 + row * col) % 6);
    phases[phase] += `M${col / 20} ${row / 12}h.052v.086h-.052Z`;
  }
}

type Patch = readonly [x: number, y: number, width: number, height: number];

export function FeatureDissolve({ patches, center, id, removed }: {
  patches: readonly Patch[];
  center: readonly [number, number];
  id: string;
  removed: boolean;
}) {
  const count = Math.ceil(78 / patches.length);
  return (
    <g className="feature-dissolve" data-assemble={!removed} aria-hidden="true">
      <defs>
        <mask id={id} maskContentUnits="objectBoundingBox" maskUnits="objectBoundingBox" x="0" y="0" width="1" height="1">
          {phases.map((d, i) => (
            <path key={i} fill="white" d={d} className="dissolve-cell" style={{ "--phase": i } as CSSProperties} />
          ))}
        </mask>
      </defs>
      {patches.map(([x, y, width, height], patch) => (
        <g key={patch} transform={`translate(${x} ${y})`}>
          {Array.from({ length: count }, (_, i) => {
            const seed = i + patch * count;
            const u = ((i * 37 + patch * 17) % 83) / 83;
            const v = ((i * 53 + patch * 13) % 79) / 79;
            const size = 3 + seed % 7;
            return (
              <g key={i} transform={`translate(${(u - .5) * width} ${(v - .5) * height})`}>
                <rect className="dissolve-bit" width={size} height={size * .83} rx="1"
                  style={{
                    "--phase": Math.floor((1 - u) * 6) + seed % 6,
                    "--drift": `${34 + (seed * 53) % 108}px`,
                    "--lift": `${-18 - (seed * 29) % 104}px`,
                    "--turn": `${(seed % 2 ? -1 : 1) * (50 + seed * 13 % 174)}deg`,
                  } as CSSProperties} />
              </g>
            );
          })}
        </g>
      ))}
      {removed && (
        <g transform={`translate(${center[0]} ${center[1]})`}>
          <g className="dissolve-cross">
            <circle r="22" fill="var(--loss-color)" stroke="white" strokeWidth="2.5" />
            <path d="m-8-8 16 16m-16 0 16-16" stroke="white" strokeWidth="4.5" strokeLinecap="round" />
          </g>
        </g>
      )}
    </g>
  );
}

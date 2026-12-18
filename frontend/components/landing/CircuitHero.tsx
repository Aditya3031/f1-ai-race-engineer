/**
 * The hero graphic: a circuit outline that draws itself in, then a solid
 * signal-red car and a hollow cyan ghost lap it indefinitely at slightly
 * different pace — the whole product in one picture. Pure SVG/SMIL, no JS.
 */
const CIRCUIT =
  "M 120 420 L 520 420 " +
  "C 560 420 590 400 600 370 C 615 325 585 300 545 300 " +
  "C 505 300 490 275 505 245 C 520 215 560 215 585 190 " +
  "C 610 165 600 130 565 115 C 530 100 460 105 430 130 " +
  "C 400 155 360 150 330 130 C 295 108 240 110 215 140 " +
  "C 190 170 200 210 230 235 C 260 260 250 300 215 315 " +
  "C 180 330 150 355 150 385 C 150 405 138 420 120 420 Z";

export default function CircuitHero({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 720 520" className={className} aria-hidden>
      <defs>
        <filter id="glow" x="-80%" y="-80%" width="260%" height="260%">
          <feGaussianBlur stdDeviation="5" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* tarmac: wide dark stroke under the drawn line */}
      <path d={CIRCUIT} fill="none" stroke="#1a1a24" strokeWidth={16} strokeLinejoin="round" />

      {/* the racing line draws itself in */}
      <path
        id="circuit-line"
        d={CIRCUIT}
        fill="none"
        stroke="#4a4a5c"
        strokeWidth={1.6}
        strokeLinejoin="round"
        className="draw-path"
        style={{ ["--len" as string]: 3200 }}
      />

      {/* start/finish gate */}
      <g stroke="#e8e8e8" strokeWidth={2}>
        <line x1={168} y1={410} x2={168} y2={430} />
        <line x1={174} y1={410} x2={174} y2={430} opacity={0.45} />
      </g>

      {/* ghost lap — hollow cyan, slightly slower */}
      <circle r={5.5} fill="#0a0a0f" stroke="#2ee6d6" strokeWidth={2} opacity={0}>
        <animate attributeName="opacity" to="0.9" dur="0.2s" begin="2.9s" fill="freeze" />
        <animateMotion dur="13.4s" begin="2.9s" repeatCount="indefinite">
          <mpath href="#circuit-line" />
        </animateMotion>
      </circle>

      {/* the car — solid signal red with glow */}
      <circle r={6.5} fill="#e10600" stroke="#fff" strokeWidth={1.5} filter="url(#glow)" opacity={0}>
        <animate attributeName="opacity" to="1" dur="0.2s" begin="2.7s" fill="freeze" />
        <animateMotion dur="12.5s" begin="2.7s" repeatCount="indefinite">
          <mpath href="#circuit-line" />
        </animateMotion>
      </circle>
    </svg>
  );
}

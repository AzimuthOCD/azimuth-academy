// Geometric compass mark: a ring, four cardinal ticks and a north needle.
// Inline SVG so it inherits color and needs no request.
export default function Logo({ size = 32, color = "currentColor", accent = "#567E81" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <circle cx="16" cy="16" r="13" fill="none" stroke={color} strokeWidth="1.6" />
      <path d="M16 1.5v4M16 26.5v4M1.5 16h4M26.5 16h4" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
      <path d="M16 7.5 19.2 16H12.8Z" fill={accent} />
      <path d="M16 24.5 12.8 16h6.4Z" fill={color} opacity="0.55" />
      <circle cx="16" cy="16" r="1.6" fill={color} />
    </svg>
  );
}

export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs><linearGradient id="avlogo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FF9A3D" /><stop offset="1" stopColor="#E8590C" /></linearGradient></defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill="url(#avlogo)" />
      <path d="M20 32 C30 32 30 20 42 20 M20 32 C30 32 30 44 42 44" stroke="#fff" strokeWidth="3.2" fill="none" strokeLinecap="round" />
      <circle cx="20" cy="32" r="6.5" fill="#fff" /><circle cx="44" cy="20" r="5" fill="#fff" /><circle cx="44" cy="44" r="5" fill="#2A1206" />
    </svg>
  );
}

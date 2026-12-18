export function Logo({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold tracking-tight text-ink ${className}`}>
      <svg aria-hidden="true" width="26" height="26" viewBox="0 0 32 32">
        <defs>
          <linearGradient id="sbg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#2563EB" />
            <stop offset="1" stopColor="#7C3AED" />
          </linearGradient>
        </defs>
        <rect width="32" height="32" rx="9" fill="url(#sbg)" />
        <path
          d="M9 11.5a3.5 3.5 0 0 1 3.5-3.5h7a3.5 3.5 0 0 1 3.5 3.5v5a3.5 3.5 0 0 1-3.5 3.5H15l-4 3.5V20a3.5 3.5 0 0 1-2-3.2z"
          fill="#fff"
        />
        <circle cx="13.5" cy="14" r="1.3" fill="#2563EB" />
        <circle cx="18.5" cy="14" r="1.3" fill="#7C3AED" />
      </svg>
      <span>
        SocialBot <span className="text-blue">AI</span>
      </span>
    </span>
  );
}

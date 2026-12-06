export function BrandMark({ tone = "light" }: { tone?: "light" | "dark" }) {
  const text = tone === "light" ? "text-white" : "text-ink";
  return (
    <div className={`flex items-center gap-2.5 font-display text-xl font-semibold tracking-tight ${text}`}>
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="7" fill={tone === "light" ? "#F3F6F5" : "#12303A"} />
        <path
          d="M8 11.5c0-1.1.9-2 2-2h12c1.1 0 2 .9 2 2v7c0 1.1-.9 2-2 2h-6l-4 3.5V20.5h-2c-1.1 0-2-.9-2-2z"
          fill={tone === "light" ? "#12303A" : "#F3F6F5"}
        />
        <circle cx="12.5" cy="15" r="1.3" fill="#0B6E7F" />
        <circle cx="16" cy="15" r="1.3" fill="#0B6E7F" />
        <circle cx="19.5" cy="15" r="1.3" fill="#0B6E7F" />
      </svg>
      Support AI
    </div>
  );
}

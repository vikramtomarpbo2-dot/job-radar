import { useId } from "react";

/** The Seeker's Rest mark: a radar with a sweep and one bright blip, in the violet → cyan accent. */
export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={`g${id}`} x1="8" y1="6" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop stopColor="#e4dcff" /><stop offset=".45" stopColor="#8b5cf6" /><stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
        <radialGradient id={`s${id}`} cx="32" cy="32" r="26" gradientUnits="userSpaceOnUse">
          <stop stopColor="#a78bfa" stopOpacity=".9" /><stop offset="1" stopColor="#a78bfa" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="25" stroke={`url(#g${id})`} strokeWidth="3.2" opacity=".38" />
      <circle cx="32" cy="32" r="15.5" stroke={`url(#g${id})`} strokeWidth="3.2" opacity=".75" />
      <path d="M32 32 L32 7 A25 25 0 0 1 55.5 23.5 Z" fill={`url(#s${id})`} opacity=".55" />
      <circle cx="32" cy="32" r="5" fill="#fff" />
      <circle cx="47.5" cy="17" r="3.6" fill="#22d3ee" />
    </svg>
  );
}

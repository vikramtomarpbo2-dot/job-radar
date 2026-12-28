import { useId } from "react";

/** The app icon: a lens that has found the job (a briefcase with a star). The same drawing as public/icon.svg and the icon files. */
export function LogoMark({ size = 36, className }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, "");
  const u = (k: string) => `url(#${k}${id})`;
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={`bg${id}`} x1="60" y1="0" x2="452" y2="512" gradientUnits="userSpaceOnUse"><stop stopColor="#7c4df3" /><stop offset=".5" stopColor="#4a25cf" /><stop offset="1" stopColor="#1b1170" /></linearGradient>
        <radialGradient id={`lt${id}`} cx="120" cy="40" r="400" gradientUnits="userSpaceOnUse"><stop stopColor="#b79bff" stopOpacity=".6" /><stop offset="1" stopColor="#b79bff" stopOpacity="0" /></radialGradient>
        <radialGradient id={`cy${id}`} cx="440" cy="490" r="300" gradientUnits="userSpaceOnUse"><stop stopColor="#22d3ee" stopOpacity=".5" /><stop offset="1" stopColor="#22d3ee" stopOpacity="0" /></radialGradient>
        <linearGradient id={`rg${id}`} x1="110" y1="100" x2="420" y2="430" gradientUnits="userSpaceOnUse"><stop stopColor="#fff" /><stop offset="1" stopColor="#cfc2ff" /></linearGradient>
        <linearGradient id={`bf${id}`} x1="160" y1="165" x2="300" y2="300" gradientUnits="userSpaceOnUse"><stop stopColor="#ffe08a" /><stop offset="1" stopColor="#ffb52e" /></linearGradient>
      </defs>
      {["bg", "lt", "cy"].map((k) => <rect key={k} width="512" height="512" rx="116" fill={u(k)} />)}
      <circle cx="230" cy="230" r="125" fill="#150c57" fillOpacity=".38" />
      <path d="M326 326 405 405" stroke={u("rg")} strokeWidth="58" strokeLinecap="round" />
      <circle cx="230" cy="230" r="125" stroke={u("rg")} strokeWidth="40" />
      <path d="M200 195v-9a18 18 0 0 1 18-18h24a18 18 0 0 1 18 18v9" stroke={u("bf")} strokeWidth="15" strokeLinecap="round" />
      <rect x="157" y="190" width="146" height="102" rx="20" fill={u("bf")} />
      <path d="M230 205Q235.7 235.3 266 241Q235.7 246.7 230 277Q224.3 246.7 194 241Q224.3 235.3 230 205Z" fill="#3a1cae" />
    </svg>
  );
}

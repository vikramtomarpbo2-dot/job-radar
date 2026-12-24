import { cn } from "@/lib/format";

/** Sky, the AI assistant: a glowing orb with a swirling core and two orbit rings. Spins faster while it thinks. */
export function SkyOrb({ size = 56, busy, className }: { size?: number; busy?: boolean; className?: string }) {
  return (
    <span className={cn("orb3d", busy && "orb3d-busy", className)} style={{ "--s": `${size}px` } as React.CSSProperties} aria-hidden="true">
      <span className="orb3d-core" />
      <span className="orb3d-ring" />
      <span className="orb3d-ring r2" />
    </span>
  );
}

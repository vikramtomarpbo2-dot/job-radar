/** The six looks the app can wear. Every colour, surface and font comes from CSS tokens keyed on
 *  <html data-theme="…">, so a theme switch is instant and needs no reload. */
export type ThemeId = "glass" | "midnight" | "clay" | "neo" | "editorial" | "synth";

export type ThemeDef = {
  id: ThemeId;
  name: string;
  hint: string;
  dark: boolean;
  /** preview swatch: background, surface, accent 1, accent 2 */
  swatch: [string, string, string, string];
  /** browser chrome colour */
  chrome: string;
};

export const THEMES: ThemeDef[] = [
  { id: "glass", name: "Aurora Glass", hint: "Frosted glass over moving light", dark: false, swatch: ["#e9ecff", "rgba(255,255,255,.7)", "#6d5dfc", "#ff5fa2"], chrome: "#eef0ff" },
  { id: "midnight", name: "Midnight Glass", hint: "Dark glass, neon glow", dark: true, swatch: ["#070a17", "rgba(255,255,255,.08)", "#22d3ee", "#a78bfa"], chrome: "#070a17" },
  { id: "clay", name: "Soft Clay", hint: "Squishy soft-UI depth", dark: false, swatch: ["#e7ecf3", "#e7ecf3", "#ff7a59", "#ffb36b"], chrome: "#e7ecf3" },
  { id: "neo", name: "Neo Brutal", hint: "Bold ink, loud colour", dark: false, swatch: ["#fff4d6", "#ffffff", "#b8f02f", "#ff6bd6"], chrome: "#fff4d6" },
  { id: "editorial", name: "Editorial", hint: "Paper, serif, quiet luxury", dark: false, swatch: ["#f3eee4", "#fbf8f1", "#1b1a17", "#c2410c"], chrome: "#f3eee4" },
  { id: "synth", name: "Retro Synth", hint: "80s neon horizon", dark: true, swatch: ["#13041f", "#24083a", "#ff2bd6", "#00e5ff"], chrome: "#13041f" },
];

export const DEFAULT_THEME: ThemeId = "glass";
export const THEME_KEY = "jf-theme";

/** Old saved values ("light" / "dark") map onto the new looks. */
export function normalizeTheme(v: string | null | undefined): ThemeId {
  if (v === "dark") return "midnight";
  return THEMES.some((t) => t.id === v) ? (v as ThemeId) : DEFAULT_THEME;
}

/** Inline script for <head>: applies the saved theme before first paint, so there is no flash. */
export const THEME_BOOT = `try{var t=localStorage.getItem('${THEME_KEY}');if(t==='dark')t='midnight';if(t==='light'||!t)t='glass';var d={midnight:1,synth:1};var r=document.documentElement;r.dataset.theme=t;r.dataset.mode=d[t]?'dark':'light'}catch(e){}`;

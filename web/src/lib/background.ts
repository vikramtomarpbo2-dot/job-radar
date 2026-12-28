/** The backgrounds you can pick (Settings, or the round button next to the bell). The colours of each one are the
 *  variables in app/globals.css under <html data-bg="…">; the choice is a cookie, so the server draws the page in it. */
export const BACKGROUNDS = [
  { id: "black", name: "Black", hint: "Dark and calm", chrome: "#05060a" },
  { id: "white", name: "White", hint: "Bright, for daylight", chrome: "#ffffff" },
  { id: "clear", name: "Transparent", hint: "Clear glass over colour", chrome: "#1b1347" },
] as const;
export type Background = (typeof BACKGROUNDS)[number]["id"];

export const BG_COOKIE = "sr-bg";
export const BG_COOKIE_AGE = 400 * 86400; // the longest a browser keeps one; src/proxy.ts renews it whenever the app opens

export const isBackground = (v: string | null | undefined): v is Background => BACKGROUNDS.some((b) => b.id === v);
export const backgroundOf = (v: string | null | undefined): Background => (isBackground(v) ? v : "black");
export const chromeOf = (bg: Background): string => BACKGROUNDS.find((b) => b.id === bg)!.chrome;

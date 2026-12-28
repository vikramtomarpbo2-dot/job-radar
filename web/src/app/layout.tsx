import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";
import { APP_NAME, APP_SHORT } from "@/lib/brand";
import { BG_COOKIE, backgroundOf, chromeOf } from "@/lib/background";

const background = async () => backgroundOf((await cookies()).get(BG_COOKIE)?.value);

export const generateMetadata = async (): Promise<Metadata> => ({
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: "Your AI-powered job search companion: every new opening, scored against your CV.",
  manifest: "/manifest.webmanifest",
  icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/favicon-64.png?v=2", sizes: "64x64" }, { url: "/icon-192.png?v=2", sizes: "192x192" }], apple: "/apple-touch-icon.png?v=2" },
  appleWebApp: { capable: true, title: APP_SHORT, statusBarStyle: (await background()) === "white" ? "default" : "black-translucent" },
});

export const generateViewport = async (): Promise<Viewport> => ({
  themeColor: chromeOf(await background()),
  colorScheme: (await background()) === "white" ? "light" : "dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
});

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`} data-bg={await background()} suppressHydrationWarning>
      <body>
        <div className="aurora" aria-hidden="true">
          <span className="a" />
          <span className="b" />
          <span className="c" />
        </div>
        {children}
      </body>
    </html>
  );
}

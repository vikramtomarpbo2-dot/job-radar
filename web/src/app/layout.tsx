import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import "./globals.css";
import { APP_NAME, APP_SHORT } from "@/lib/brand";

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: "Your calm, AI-powered job search companion: every new opening, scored against your CV.",
  manifest: "/manifest.webmanifest",
  icons: { icon: [{ url: "/favicon-64.png", sizes: "64x64" }, { url: "/icon-192.png", sizes: "192x192" }], apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: APP_SHORT, statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#f4f8ff",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

const themeScript = `try{var t=localStorage.getItem('jf-theme');if(t)document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={GeistSans.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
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

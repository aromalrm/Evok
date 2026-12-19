import type { Metadata, Viewport } from "next";
import { Figtree, Geist_Mono, Montserrat } from "next/font/google";
import "./globals.css";
import { RegisterServiceWorker } from "./register-sw";
import { ThemeSync } from "./theme-switch";
import { THEME_SCRIPT } from "@/lib/theme";

const figtree = Figtree({
  variable: "--font-figtree",
  subsets: ["latin"],
});

const montserrat = Montserrat({
  variable: "--font-montserrat",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Evok",
  description: "AI-ranked email triage for Gmail",
  applicationName: "Evok",
  // Added to the home screen on iPhone, Evok opens full screen like a native app (D41).
  appleWebApp: { title: "Evok", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
  ],
  // Draw under the notch and home bar; the app pads itself with env(safe-area-inset-*).
  viewportFit: "cover",
  // Android: the keyboard shrinks the page, so the reply box stays above it (M11).
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${figtree.variable} ${montserrat.variable} ${geistMono.variable} h-full antialiased`}
      // The theme script sets data-theme before React loads, so the server HTML lacks it.
      suppressHydrationWarning
    >
      <head>
        {/* Applies the saved light/dark choice before the first paint (no flash). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">
        {children}
        <RegisterServiceWorker />
        <ThemeSync />
      </body>
    </html>
  );
}

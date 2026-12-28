import type { Metadata, Viewport } from "next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import localFont from "next/font/local";
import { cookies } from "next/headers";
import { Toaster } from "sonner";
import { LOCALE_COOKIE, THEME_COOKIE, toLocale, toTheme } from "@/i18n";
import "./globals.css";

/** Loaded by the browser only when Hindi text is on the page. */
const devanagari = localFont({
  src: [
    { path: "./fonts/NotoSansDevanagari-Regular.woff2", weight: "400" },
    { path: "./fonts/NotoSansDevanagari-SemiBold.woff2", weight: "600" },
  ],
  variable: "--font-devanagari",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0900-097F, U+200C-200D, U+25CC, U+A8E0-A8FF" }],
});

export const metadata: Metadata = {
  title: { default: "Mitra", template: "%s · Mitra" },
  description: "Your personal AI operator. It plans, uses tools and hands you finished work, on free AI allowances only.",
  applicationName: "Mitra",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Mitra", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#171513" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const locale = toLocale(jar.get(LOCALE_COOKIE)?.value);
  const theme = toTheme(jar.get(THEME_COOKIE)?.value);
  return (
    <html lang={locale === "hi" ? "hi" : "en-IN"} data-theme={theme === "system" ? undefined : theme} className={`${GeistSans.variable} ${GeistMono.variable} ${devanagari.variable}`}>
      <body className="font-sans antialiased">
        {children}
        <Toaster position="top-center" toastOptions={{ style: { background: "var(--canvas)", color: "var(--ink)", border: "1px solid var(--line-strong)", fontFamily: "inherit" } }} />
      </body>
    </html>
  );
}

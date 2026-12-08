import { Sora, Inter } from "next/font/google";
import "./globals.css";
import Link from "next/link";
import Logo from "./Logo.js";
import { currentUser } from "../lib/auth.js";

// Downloaded at build time and served from our own origin.
const sora = Sora({ subsets: ["latin"], weight: ["600", "700"], variable: "--font-sora", display: "swap" });
const inter = Inter({ subsets: ["latin"], weight: ["400", "600"], variable: "--font-inter", display: "swap" });

export const metadata = {
  title: "Azimuth ERP Academy",
  description: "ERP clinician training for Azimuth Behavioral Health interns.",
  robots: { index: false, follow: false },
};

export const viewport = { width: "device-width", initialScale: 1, themeColor: "#092039" };

export default async function RootLayout({ children }) {
  const user = await currentUser();
  return (
    <html lang="en" className={`${sora.variable} ${inter.variable}`}>
      <body>
        <header className="topbar">
          <Link className="brand" href="/">
            <Logo size={30} color="#FFFFFF" />
            <span className="brand-name">
              ERP Academy
              <span className="brand-sub">Azimuth Behavioral Health</span>
            </span>
          </Link>
          {user && (
            <form action="/api/auth/logout" method="post">
              <button className="btn-link" type="submit">Sign out</button>
            </form>
          )}
        </header>
        {children}
      </body>
    </html>
  );
}

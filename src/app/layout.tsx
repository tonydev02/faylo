import type { Metadata } from "next";
import { Host_Grotesk } from "next/font/google";
import "./globals.css";

// Self-hosted at build time by next/font: no request reaches Google's servers at runtime.
const hostGrotesk = Host_Grotesk({
  subsets: ["latin"],
  variable: "--font-host-grotesk",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Faylo — private finance workspace",
  description: "A private personal-finance workspace protected by Google sign-in.",
};

export default function RootLayout({ children, modal }: Readonly<{ children: React.ReactNode; modal: React.ReactNode }>) {
  return (
    <html lang="en" className={hostGrotesk.variable} data-scroll-behavior="smooth">
      <body className="font-sans antialiased">{children}{modal}</body>
    </html>
  );
}

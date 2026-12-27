import type { Metadata } from "next";
import { Host_Grotesk } from "next/font/google";
import { cookies } from "next/headers";
import { BackGuardLoader } from "@/components/back-guard";
import { SettingsBackGuard } from "@/components/settings/settings-draft-guard";
import { SidebarStateProvider } from "@/components/shell/sidebar-state";
import { SIDEBAR_COOKIE, sidebarExpandedFromCookie } from "@/components/shell/sidebar-preference";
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

// Reads the saved sidebar choice here so the server renders the right rail width on the first paint (#162).
export default async function RootLayout({ children, modal }: Readonly<{ children: React.ReactNode; modal: React.ReactNode }>) {
  const cookieStore = await cookies();
  const initialExpanded = sidebarExpandedFromCookie(cookieStore.get(SIDEBAR_COOKIE)?.value);
  return (
    <html lang="en" className={hostGrotesk.variable} data-scroll-behavior="smooth">
      <body className="font-sans antialiased">
        <SettingsBackGuard />
        <BackGuardLoader />
        <SidebarStateProvider initialExpanded={initialExpanded}>{children}{modal}</SidebarStateProvider>
      </body>
    </html>
  );
}

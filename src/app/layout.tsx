import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Faylo — private finance workspace",
  description: "A private personal-finance workspace protected by Google sign-in.",
};

export default function RootLayout({ children, modal }: Readonly<{ children: React.ReactNode; modal: React.ReactNode }>) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body className="font-sans antialiased">{children}{modal}</body>
    </html>
  );
}

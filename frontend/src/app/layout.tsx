import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Suspense } from "react";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "Supportly: AI customer support for online stores", template: "%s · Supportly" },
  description: "An AI support agent for your store: answers questions, tracks orders, starts returns and hands over to your team.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full bg-slate-50 text-slate-900">
        {/* Pages read URL params (useParams) on the client; they stream in after the static shell. */}
        <Suspense>{children}</Suspense>
      </body>
    </html>
  );
}

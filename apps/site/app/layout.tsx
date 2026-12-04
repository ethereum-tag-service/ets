import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { analyticsEnv, analyticsMeasurementId } from "../lib/analytics";
import "./globals.css";

const title = "ETS — Ethereum Tag Service";
const description =
  "An open protocol for tagging records with provenance, used by apps, agents and people. Live on Base Sepolia testnet.";

export const metadata: Metadata = {
  title,
  description,
  // staging.ets.xyz must never be indexed; production keeps the default.
  ...(process.env.NEXT_PUBLIC_SITE_ENV === "staging" && {
    robots: { index: false, follow: false },
  }),
  openGraph: {
    title,
    description,
    url: "https://ets.xyz",
    siteName: "ETS",
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary",
    title,
    description,
    creator: "@etsxyz",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Light or dark follows the reader's setting, as on Tagscan; the colours in globals.css resolve against it.
  colorScheme: "light dark",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        {children}
        <Analytics />
      </body>
    </html>
  );
}

/** GA4, production only (lib/analytics.ts). `surface` and `env` are the custom dimensions Tagscan sends. */
function Analytics() {
  const env = analyticsEnv();
  const id = analyticsMeasurementId(env);
  if (!id) return null;
  const params = JSON.stringify({ surface: "hub", env: env.vercelEnv });
  return (
    <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${id}`} strategy="afterInteractive" />
      <Script id="ga4" strategy="afterInteractive">
        {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', '${id}', ${params});`}
      </Script>
    </>
  );
}

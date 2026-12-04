"use client";

import { type FormEvent, useState } from "react";

/**
 * ets.xyz — the ETS hub.
 * One calm screen: what ETS is, three doors to the live surfaces, email signup.
 * Staging (NEXT_PUBLIC_SITE_ENV=staging) shows a note instead of the signup form.
 */

const isStaging = process.env.NEXT_PUBLIC_SITE_ENV === "staging";

const doors = [
  {
    label: "Explore",
    line: "Tags, targets and tagging records with their provenance.",
    name: "Tagscan",
    href: "https://sepolia.scan.ets.xyz",
    host: "sepolia.scan.ets.xyz",
  },
  {
    label: "Mint",
    line: "Mint a coin for any hashtag.",
    name: "t4.ag",
    href: "https://sepolia.t4.ag",
    host: "sepolia.t4.ag",
  },
  {
    label: "Build",
    line: "CLI, contracts and agents. Open source.",
    name: "GitHub",
    href: "https://github.com/ethereum-tag-service/ets",
    host: "ethereum-tag-service/ets",
  },
];

/**
 * The shared look (docs/design/studies/ets-zpdc.3, chosen-b-serif/site.html):
 * serif ink on the page ground, underlined links in the link colour, square
 * hairline boxes. Colours are the tokens in globals.css; sizes and spacing
 * follow the mockup, with phone values below `sm` (40em, Tagscan's breakpoint).
 */
export default function ETSHub() {
  return (
    // 59rem is the mockup's 56rem content width plus the 1.5rem side padding (preflight sizes border-box).
    <div className="mx-auto max-w-[59rem] px-4 pb-8 pt-10 text-center sm:px-6 sm:pb-12 sm:pt-20">
      <Hero />
      <Footer />
    </div>
  );
}

function Hero() {
  return (
    <main>
      <h1 className="text-[2.75rem] font-bold leading-[1.2] [overflow-wrap:anywhere]">Ethereum Tag Service</h1>

      <p className="mx-auto mt-5 max-w-[36rem] text-[1.25rem] text-muted">
        An open protocol for tagging records with provenance, used by apps, agents and people.
      </p>

      <p className="mt-5">Live on Base Sepolia.</p>
      {/* The testnet notice, verbatim on every ETS surface (owner, 2026-12-02; ets-zpdc.27). */}
      <p className="mt-1">
        <strong>Testnet.</strong> Data may be reset at any time and has no financial value.
      </p>

      <ul className="mt-10 grid gap-3 text-start sm:grid-cols-3">
        {doors.map((door) => (
          <li key={door.label} className="border border-rule p-5">
            <a href={door.href} target="_blank" rel="noopener noreferrer" className="text-[1.125rem] font-bold">
              {door.label}
            </a>
            <p className="mb-4 mt-[0.4rem]">{door.line}</p>
            <small className="text-[length:smaller] text-muted [overflow-wrap:anywhere]">
              {door.name}
              <span aria-hidden="true"> · </span>
              <code>{door.host}</code>
            </small>
          </li>
        ))}
      </ul>

      <div className="mt-10">{isStaging ? <StagingSignupNote /> : <SignupForm />}</div>
    </main>
  );
}

function StagingSignupNote() {
  return (
    <>
      <p>Email updates</p>
      <p className="mx-auto mt-2 max-w-md border border-dashed border-rule px-4 py-3 text-muted">
        Signups are off on staging.
      </p>
    </>
  );
}

function SignupForm() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [message, setMessage] = useState("");

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setStatus("loading");
    setMessage("");

    try {
      const response = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });

      const data = await response.json();

      if (response.ok) {
        setStatus("success");
        setMessage(data.message || "Subscribed.");
        setEmail("");

        setTimeout(() => {
          setStatus("idle");
          setMessage("");
        }, 3000);
      } else {
        setStatus("error");
        setMessage(data.error || "Something went wrong");
      }
    } catch (_error) {
      setStatus("error");
      setMessage("Connection failed");
    }
  };

  return (
    <form onSubmit={handleSubmit} className="relative">
      {/* Phone: the label sits above. The input and button stay on one line; the input shrinks to fit. */}
      <label htmlFor="email" className="mb-2 block sm:mb-0 sm:inline">
        Email updates
      </label>{" "}
      <span className="inline-flex max-w-full gap-1 align-middle">
        <input
          id="email"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          disabled={status === "loading"}
          className="min-w-0 border border-muted bg-ground px-[0.6rem] py-[0.4rem] text-ink placeholder:text-muted disabled:opacity-50"
        />
        <button
          type="submit"
          aria-label="Subscribe"
          disabled={status === "loading"}
          className="bg-ink px-4 py-[0.4rem] font-bold text-ground enabled:hover:opacity-90 disabled:cursor-not-allowed"
        >
          #
        </button>
      </span>
      {/* Always mounted so screen readers announce the text when it changes. */}
      <p
        role="status"
        className={`absolute -bottom-8 left-0 right-0 text-sm ${
          message ? "opacity-100" : "opacity-0"
        } ${status === "success" ? "text-muted" : "text-ink"}`}
      >
        {message}
      </p>
    </form>
  );
}

function Footer() {
  return (
    <footer className="mt-16 border-t border-rule text-sm text-muted">
      <p className="my-3.5">
        <a href="https://farcaster.xyz/ets" target="_blank" rel="noopener noreferrer">
          Farcaster
        </a>
        <span aria-hidden="true"> · </span>
        <a href="https://x.com/etsxyz" target="_blank" rel="noopener noreferrer">
          X / Twitter
        </a>
        <span aria-hidden="true"> · </span>
        <a href="https://github.com/ethereum-tag-service/ets/issues" target="_blank" rel="noopener noreferrer">
          Feedback
        </a>
      </p>
      <p className="my-3.5">© Ethereum Tag Service {new Date().getFullYear()}</p>
    </footer>
  );
}

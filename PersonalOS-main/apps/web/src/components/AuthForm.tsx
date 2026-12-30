"use client";

import { useState } from "react";
import Link from "next/link";

interface Props {
  mode: "login" | "register";
}

export function AuthForm({ mode }: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "register" ? { email, password, name: name || undefined } : { email, password },
        ),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "Something went wrong");
        return;
      }

      // Confirm the browser stored and sends the session cookie. Some embedded
      // preview frames block cookies; catch that here and say so plainly
      // instead of bouncing the user back to this form.
      const me = await fetch("/api/auth/me", { cache: "no-store" });
      if (!me.ok) {
        const inFrame =
          typeof window !== "undefined" && window.self !== window.top;
        setError(
          inFrame
            ? "Signed in, but your browser blocked the session cookie inside this preview frame. Open the preview in its own tab and sign in there."
            : "Signed in, but the session cookie could not be saved. Enable cookies for this site and try again.",
        );
        return;
      }

      const next = new URLSearchParams(window.location.search).get("next");
      // Only allow same-origin paths (reject //host and /\host open redirects).
      const safeNext = next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\");
      // Full page load so the app starts with a clean client router cache.
      window.location.assign(safeNext ? next! : "/dashboard");
    } catch {
      setError("Network error — please try again");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="card space-y-4 p-6">
      <div className="space-y-1">
        <label htmlFor="email" className="text-xs font-medium text-muted">
          Email
        </label>
        <input
          id="email"
          type="email"
          required
          autoComplete="email"
          className="input"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
        />
      </div>

      {mode === "register" && (
        <div className="space-y-1">
          <label htmlFor="name" className="text-xs font-medium text-muted">
            Name <span className="text-dim">(optional)</span>
          </label>
          <input
            id="name"
            type="text"
            autoComplete="name"
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="How should we greet you?"
            maxLength={80}
          />
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor="password" className="text-xs font-medium text-muted">
          Password
        </label>
        <input
          id="password"
          type="password"
          required
          minLength={mode === "register" ? 8 : 1}
          autoComplete={mode === "register" ? "new-password" : "current-password"}
          className="input"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={mode === "register" ? "At least 8 characters" : "••••••••"}
        />
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}

      <button type="submit" className="btn btn-primary w-full" disabled={loading}>
        {loading ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
      </button>

      <p className="text-center text-sm text-muted">
        {mode === "login" ? (
          <>
            No account?{" "}
            <Link href="/register" className="text-accent hover:underline">
              Create one
            </Link>
          </>
        ) : (
          <>
            Already registered?{" "}
            <Link href="/login" className="text-accent hover:underline">
              Sign in
            </Link>
          </>
        )}
      </p>
    </form>
  );
}

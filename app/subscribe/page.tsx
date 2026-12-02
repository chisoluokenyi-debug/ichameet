"use client";

import Link from "next/link";
import { useState } from "react";

export default function SubscribePage() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function checkout() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/paystack/initialize", { method: "POST" });
      const result = await response.json();
      if (!response.ok || !result.authorization_url) throw new Error(result.error || "Checkout could not start.");
      window.location.assign(result.authorization_url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to start payment.");
      setBusy(false);
    }
  }

  return <main className="auth-page"><section className="auth-card">
    <Link className="brand auth-brand" href="/">icha<span>meet</span></Link>
    <span className="eyebrow">IchaMeet membership</span>
    <h1>Continue connecting</h1>
    <p className="auth-intro">Your two-minute free preview is for trying IchaMeet. A monthly subscription is required to continue using member messaging and calls after the preview ends.</p>
    <p className="auth-notice">Payments are processed securely by Paystack. Your access is activated only after the server verifies the payment.</p>
    {error && <p className="auth-error" role="alert">{error}</p>}
    <button className="btn btn-primary auth-submit" onClick={checkout} disabled={busy}>{busy ? "Connecting to Paystack…" : "Pay monthly with Paystack"}</button>
    <Link className="auth-home" href="/account">Back to account</Link>
  </section></main>;
}

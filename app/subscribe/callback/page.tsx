"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export default function SubscribeCallbackPage() {
  const [reference, setReference] = useState("");
  const [status, setStatus] = useState("checking");
  const [message, setMessage] = useState("Confirming your Paystack payment securely…");

  useEffect(() => {
    setReference(new URLSearchParams(window.location.search).get("reference") || "");
  }, []);

  useEffect(() => {
    if (!reference) {
      if (typeof window !== "undefined" && window.location.search) {
        setStatus("failed");
        setMessage("No payment reference was returned.");
      }
      return;
    }
    let active = true;
    fetch("/api/paystack/verify?reference=" + encodeURIComponent(reference), { cache: "no-store" })
      .then(async response => {
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.error || "Payment could not be confirmed.");
        if (active) { setStatus("success"); setMessage(result.message); }
      })
      .catch(error => {
        if (active) {
          setStatus("failed");
          setMessage(error instanceof Error ? error.message : "Payment verification failed.");
        }
      });
    return () => { active = false; };
  }, [reference]);

  return <main className="auth-page"><section className="auth-card">
    <Link className="brand auth-brand" href="/">icha<span>meet</span></Link>
    <h1>{status === "success" ? "Subscription active" : status === "failed" ? "Payment not confirmed" : "Verifying payment"}</h1>
    <p className={status === "failed" ? "auth-error" : "auth-notice"} role="status">{message}</p>
    <Link className="btn btn-primary auth-submit" href={status === "success" ? "/chat" : "/subscribe"}>{status === "success" ? "Continue to messages" : "Return to subscription"}</Link>
  </section></main>;
}

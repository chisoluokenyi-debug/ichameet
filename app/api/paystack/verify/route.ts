import { NextRequest, NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const reference = request.nextUrl.searchParams.get("reference") || "";
  if (!/^ichameet-[0-9a-f-]{36}$/i.test(reference)) return NextResponse.json({ error: "Invalid payment reference." }, { status: 400 });

  const secret = process.env.PAYSTACK_SECRET_KEY;
  const amount = Number(process.env.ICHAMEET_MONTHLY_AMOUNT_KOBO);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret || !Number.isSafeInteger(amount) || !url || !serviceKey) {
    return NextResponse.json({ error: "Payment verification is not configured. Contact the site administrator." }, { status: 503 });
  }

  try {
    const admin = createSupabaseClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: pending, error: pendingError } = await admin.from("icha_subscriptions")
      .select("id,user_id,status,provider_reference,starts_at,ends_at")
      .eq("provider_reference", reference).eq("payment_provider", "paystack").maybeSingle();
    if (pendingError || !pending) return NextResponse.json({ error: "Payment reference was not found." }, { status: 404 });
    if (pending.status === "active" && pending.ends_at && new Date(pending.ends_at).getTime() > Date.now()) {
      return NextResponse.json({ success: true, message: "Your subscription is already active." });
    }

    const response = await fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(reference), {
      headers: { Authorization: "Bearer " + secret },
      cache: "no-store"
    });
    const result = await response.json();
    const payment = result.data;
    if (!response.ok || !result.status || payment?.status !== "success" ||
        payment.reference !== reference || Number(payment.amount) !== amount ||
        payment.currency !== "NGN" || payment.metadata?.user_id !== pending.user_id) {
      return NextResponse.json({ error: "Payment has not been confirmed. Your subscription remains inactive." }, { status: 402 });
    }

    const now = new Date();
    const end = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const { error: updateError } = await admin.from("icha_subscriptions").update({
      status: "active",
      starts_at: now.toISOString(),
      ends_at: end.toISOString(),
      updated_at: now.toISOString()
    }).eq("id", pending.id).eq("provider_reference", reference);
    if (updateError) return NextResponse.json({ error: "Payment was verified but subscription activation failed. Contact support with reference " + reference }, { status: 500 });
    return NextResponse.json({ success: true, message: "Your 30-day IchaMeet subscription is active." });
  } catch {
    return NextResponse.json({ error: "Could not verify the payment right now. Please try again." }, { status: 500 });
  }
}

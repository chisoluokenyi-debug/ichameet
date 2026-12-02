import { NextRequest, NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "crypto";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

function equalHex(a: string, b: string) {
  if (!/^[a-f0-9]{128}$/i.test(a) || !/^[a-f0-9]{128}$/i.test(b)) return false;
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

function validSignature(raw: string, request: NextRequest) {
  const modern = request.headers.get("paystack-signature");
  const webhookSecret = process.env.PAYSTACK_WEBHOOK_SECRET;
  if (modern && webhookSecret) {
    const fields = modern.split(",");
    const timestamp = fields.find(v => v.trim().startsWith("t="))?.trim().slice(2);
    if (!timestamp || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
    const expected = createHmac("sha512", webhookSecret).update(timestamp + "." + raw).digest("hex");
    return fields.filter(v => v.trim().startsWith("v1=")).some(v => {
      const value = v.trim().slice(3);
      const signature = value.includes(":") ? value.split(":").slice(1).join(":") : value;
      return equalHex(expected, signature);
    });
  }
  const legacy = request.headers.get("x-paystack-signature");
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!legacy || !secret) return false;
  const expected = createHmac("sha512", secret).update(raw).digest("hex");
  return equalHex(expected, legacy);
}

export async function POST(request: NextRequest) {
  const raw = await request.text();
  if (!validSignature(raw, request)) return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  let event: any;
  try { event = JSON.parse(raw); } catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }
  if (event.event !== "charge.success") return NextResponse.json({ received: true });

  const reference = String(event.data?.reference || "");
  const secret = process.env.PAYSTACK_SECRET_KEY;
  const amount = Number(process.env.ICHAMEET_MONTHLY_AMOUNT_KOBO);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret || !Number.isSafeInteger(amount) || !url || !serviceKey) {
    return NextResponse.json({ error: "Webhook processing is not configured." }, { status: 503 });
  }

  try {
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: pending } = await admin.from("icha_subscriptions").select("id,user_id,status,ends_at")
      .eq("provider_reference", reference).eq("payment_provider", "paystack").maybeSingle();
    if (!pending) return NextResponse.json({ received: true, ignored: true });

    const verifyResponse = await fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(reference), {
      headers: { Authorization: "Bearer " + secret }, cache: "no-store"
    });
    const verified = await verifyResponse.json();
    const payment = verified.data;
    if (!verifyResponse.ok || !verified.status || payment?.status !== "success" ||
        payment.reference !== reference || Number(payment.amount) !== amount ||
        payment.currency !== "NGN" || payment.metadata?.user_id !== pending.user_id) {
      return NextResponse.json({ error: "Payment verification failed." }, { status: 400 });
    }

    if (pending.status !== "active" || !pending.ends_at || new Date(pending.ends_at).getTime() <= Date.now()) {
      const now = new Date();
      const ends = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      const { error } = await admin.from("icha_subscriptions").update({
        status: "active", starts_at: now.toISOString(), ends_at: ends.toISOString(), updated_at: now.toISOString()
      }).eq("id", pending.id).eq("provider_reference", reference);
      if (error) return NextResponse.json({ error: "Could not activate subscription." }, { status: 500 });
    }
    return NextResponse.json({ received: true });
  } catch {
    return NextResponse.json({ error: "Webhook processing failed." }, { status: 500 });
  }
}

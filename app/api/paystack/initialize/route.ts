import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "crypto";

export const runtime = "nodejs";

export async function POST() {
  try {
    const auth = await createClient();
    const { data: { user }, error: authError } = await auth.auth.getUser();
    if (authError || !user?.email) return NextResponse.json({ error: "Please sign in before subscribing." }, { status: 401 });

    const secret = process.env.PAYSTACK_SECRET_KEY;
    const amount = Number(process.env.ICHAMEET_MONTHLY_AMOUNT_KOBO);
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!secret || !Number.isSafeInteger(amount) || amount < 100 || !supabaseUrl || !serviceKey) {
      return NextResponse.json({ error: "Subscription payments are not configured yet. The site owner must add the Paystack secret, monthly price and Supabase service-role key in Render." }, { status: 503 });
    }

    const reference = "ichameet-" + randomUUID();
    const origin = process.env.NEXT_PUBLIC_SITE_URL || "https://ichameet.onrender.com";
    const response = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: user.email,
        amount,
        currency: "NGN",
        reference,
        callback_url: origin + "/subscribe/callback",
        metadata: { user_id: user.id, plan: "monthly", product: "ichameet" }
      }),
      cache: "no-store"
    });
    const result = await response.json();
    if (!response.ok || !result.status || !result.data?.authorization_url) {
      return NextResponse.json({ error: result.message || "Paystack could not start checkout." }, { status: 502 });
    }

    const admin = createSupabaseClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error: saveError } = await admin.from("icha_subscriptions").insert({
      user_id: user.id,
      status: "inactive",
      plan_name: "monthly",
      payment_provider: "paystack",
      provider_reference: reference
    });
    if (saveError) return NextResponse.json({ error: "Could not save the pending payment. Please retry." }, { status: 500 });

    return NextResponse.json({ authorization_url: result.data.authorization_url });
  } catch {
    return NextResponse.json({ error: "Unable to start checkout. Please try again." }, { status: 500 });
  }
}

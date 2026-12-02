import { createBrowserClient } from "@supabase/ssr";

export function createClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error("IchaMeet authentication is not configured yet. Add the Supabase URL and anon key in Render environment variables.");
  }

  return createBrowserClient(url, key, {
    cookieOptions: {
      // Keep the login across browser restarts; Supabase still rotates tokens and
      // enforces the project's refresh-token/session limits.
      maxAge: 60 * 60 * 24 * 365,
      path: "/",
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    },
  });
}

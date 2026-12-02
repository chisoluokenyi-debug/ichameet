"use client";

import { ChangeEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function AdminCallVideoPage() {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [allowed, setAllowed] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.replace("/signup"); return; }
      const { data: admin, error: adminError } = await supabase.from("admin_users").select("role").eq("user_id", user.id).maybeSingle();
      if (!active) return;
      if (adminError) setError(adminError.message);
      if (!admin) { setChecking(false); return; }
      setAllowed(true);
      const { data, error: settingsError } = await supabase.from("admin_call_settings").select("video_path").eq("id", true).maybeSingle();
      if (settingsError) setError(settingsError.message);
      if (data?.video_path) {
        const { data: publicData } = supabase.storage.from("admin-call-videos").getPublicUrl(data.video_path);
        setVideoUrl(publicData.publicUrl);
      }
      setChecking(false);
    }
    load();
    return () => { active = false; };
  }, [router, supabase]);

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    setError(""); setNotice("");
    if (selected && !["video/mp4", "video/webm", "video/quicktime"].includes(selected.type)) {
      setError("Choose an MP4, WebM or MOV video."); event.target.value = ""; return;
    }
    if (selected && selected.size > 100 * 1024 * 1024) {
      setError("The video must be 100 MB or smaller."); event.target.value = ""; return;
    }
    setFile(selected);
  }

  async function upload() {
    if (!file || saving) return;
    setSaving(true); setError(""); setNotice("");
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setError("Please sign in again."); setSaving(false); return; }
    const ext = file.name.split(".").pop()?.toLowerCase() || "mp4";
    const path = user.id + "/admin-promo-" + Date.now() + "." + ext;
    const { error: uploadError } = await supabase.storage.from("admin-call-videos").upload(path, file, { upsert: true, contentType: file.type });
    if (uploadError) { setError(uploadError.message); setSaving(false); return; }
    const { error: saveError } = await supabase.from("admin_call_settings").upsert({ id: true, video_path: path, updated_at: new Date().toISOString() });
    if (saveError) { setError(saveError.message); setSaving(false); return; }
    const { data } = supabase.storage.from("admin-call-videos").getPublicUrl(path);
    setVideoUrl(data.publicUrl); setFile(null); setNotice("Your promotional video has been saved.");
    setSaving(false);
  }

  if (checking) return <main className="auth-page"><section className="auth-card">Checking administrator access…</section></main>;
  if (!allowed) return <main className="auth-page"><section className="auth-card"><h1>Admin access required</h1><Link href="/account">Return to account</Link></section></main>;

  return <main className="auth-page"><section className="auth-card" style={{ width: "min(720px,95vw)" }}>
    <Link className="brand auth-brand" href="/">icha<span>meet</span></Link>
    <span className="eyebrow">Administrator tools</span>
    <h1>Admin promotional video</h1>
    <p className="auth-intro">Upload and preview the prerecorded promotional clip associated with the administrator account. It must be presented to viewers as prerecorded content, not as a live caller.</p>
    {videoUrl ? <video src={videoUrl} controls playsInline style={{ width: "100%", borderRadius: 14, background: "#111", margin: "12px 0" }} /> : <p className="auth-notice">No promotional video has been uploaded yet.</p>}
    <label htmlFor="admin-video">Choose a video (MP4, WebM or MOV; max 100 MB)</label>
    <input id="admin-video" type="file" accept="video/mp4,video/webm,video/quicktime" onChange={choose} />
    {file && <p>{file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB</p>}
    {error && <p className="auth-error" role="alert">{error}</p>}
    {notice && <p className="auth-notice" role="status">{notice}</p>}
    <button className="btn btn-primary auth-submit" disabled={!file || saving} onClick={upload}>{saving ? "Uploading…" : "Save promotional video"}</button>
    <Link className="auth-home" href="/admin">← Back to admin dashboard</Link>
  </section></main>;
}

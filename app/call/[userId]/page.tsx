"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Signal = { id: string; sender_id: string; signal_type: "offer" | "answer" | "ice" | "end"; payload: any };

export default function CallPage() {
  const params = useParams<{ userId: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const callId = search.get("callId") || "";
  const otherUserId = params.userId;
  const [userId, setUserId] = useState("");
  const [callType, setCallType] = useState<"voice" | "video">("video");
  const [status, setStatus] = useState("Connecting securely…");
  const [error, setError] = useState("");
  const [allowed, setAllowed] = useState(true);
  const [promoUrl, setPromoUrl] = useState("");
  const localVideo = useRef<HTMLVideoElement>(null);
  const remoteVideo = useRef<HTMLVideoElement>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processed = useRef(new Set<string>());
  const queuedIce = useRef<RTCIceCandidateInit[]>([]);
  const userIdRef = useRef("");

  const sendSignal = useCallback(async (uid: string, type: Signal["signal_type"], payload: any) => {
    const { error: signalError } = await supabase.from("icha_call_signals").insert({
      call_id: callId, sender_id: uid, signal_type: type, payload
    });
    if (signalError) setError(signalError.message);
  }, [callId, supabase]);

  useEffect(() => {
    let alive = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    async function start() {
      if (!callId || !otherUserId) { setError("This call link is incomplete."); return; }
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) { router.replace("/signup"); return; }
      if (!alive) return;
      setUserId(user.id); userIdRef.current = user.id;

      const { data: invite, error: inviteError } = await supabase.from("icha_call_invites")
        .select("id,caller_id,callee_id,call_type,status,expires_at")
        .eq("id", callId).maybeSingle();
      if (inviteError || !invite || ![invite.caller_id, invite.callee_id].includes(user.id)) {
        setError("This call invitation is not available to your account."); return;
      }
      if (invite.status === "declined" || invite.status === "ended" || new Date(invite.expires_at).getTime() < Date.now()) {
        setError("This call invitation has ended."); return;
      }
      setCallType(invite.call_type);

      const now = new Date().toISOString();
      const { data: subscription } = await supabase.from("icha_subscriptions").select("id")
        .eq("user_id", user.id).eq("status", "active").gt("ends_at", now).limit(1).maybeSingle();
      if (!subscription) {
        const { data: previewData, error: previewError } = await supabase.rpc("start_icha_preview");
        const preview = Array.isArray(previewData) ? previewData[0] : previewData;
        if (previewError || !preview?.expires_at || new Date(preview.expires_at).getTime() <= Date.now()) {
          setAllowed(false); setStatus("Your two-minute free preview has ended."); return;
        }
        const remaining = new Date(preview.expires_at).getTime() - Date.now();
        window.setTimeout(() => { setAllowed(false); setStatus("Your two-minute free preview has ended."); }, remaining);
      }

      if (user.id === invite.callee_id) {
        await supabase.from("icha_call_invites").update({ status: "accepted" }).eq("id", callId);
      }
      const media = await navigator.mediaDevices.getUserMedia({
        audio: true, video: invite.call_type === "video" ? { facingMode: "user" } : false
      });
      if (!alive) { media.getTracks().forEach(t => t.stop()); return; }
      streamRef.current = media;
      if (localVideo.current) localVideo.current.srcObject = media;

      const peer = new RTCPeerConnection({
        iceServers: [
          { urls: "stun:stun.l.google.com:19302" },
          { urls: "stun:stun1.l.google.com:19302" }
        ]
      });
      peerRef.current = peer;
      media.getTracks().forEach(track => peer.addTrack(track, media));
      peer.ontrack = event => {
        if (remoteVideo.current) remoteVideo.current.srcObject = event.streams[0];
        setStatus("Connected");
      };
      peer.onicecandidate = event => {
        if (event.candidate && userIdRef.current) void sendSignal(userIdRef.current, "ice", event.candidate.toJSON());
      };
      peer.onconnectionstatechange = () => {
        if (peer.connectionState === "connected") setStatus("Connected");
        else if (peer.connectionState === "failed") setStatus("Connection failed. Your network may require a TURN relay.");
        else if (peer.connectionState === "disconnected") setStatus("Connection interrupted…");
      };

      const handleSignal = async (signal: Signal) => {
        if (!alive || signal.sender_id === user.id || processed.current.has(signal.id)) return;
        processed.current.add(signal.id);
        try {
          if (signal.signal_type === "offer" && !peer.remoteDescription) {
            await peer.setRemoteDescription(new RTCSessionDescription(signal.payload));
            const answer = await peer.createAnswer();
            await peer.setLocalDescription(answer);
            await sendSignal(user.id, "answer", answer);
            for (const candidate of queuedIce.current) await peer.addIceCandidate(new RTCIceCandidate(candidate));
            queuedIce.current = [];
            setStatus("Answering call…");
          } else if (signal.signal_type === "answer" && !peer.remoteDescription) {
            await peer.setRemoteDescription(new RTCSessionDescription(signal.payload));
            for (const candidate of queuedIce.current) await peer.addIceCandidate(new RTCIceCandidate(candidate));
            queuedIce.current = [];
            setStatus("Connecting call…");
          } else if (signal.signal_type === "ice") {
            if (peer.remoteDescription) await peer.addIceCandidate(new RTCIceCandidate(signal.payload));
            else queuedIce.current.push(signal.payload as RTCIceCandidateInit);
          } else if (signal.signal_type === "end") {
            setStatus("The other person ended the call.");
            peer.close();
          }
        } catch (e) {
          setError(e instanceof Error ? e.message : "Call signalling failed.");
        }
      };

      channel = supabase.channel("icha-call-signals-" + callId)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "icha_call_signals", filter: "call_id=eq." + callId },
          payload => { void handleSignal(payload.new as Signal); })
        .subscribe(async state => {
          if (state !== "SUBSCRIBED" || !alive) return;
          const { data: existing } = await supabase.from("icha_call_signals")
            .select("id,sender_id,signal_type,payload").eq("call_id", callId).order("created_at", { ascending: true });
          for (const signal of (existing ?? []) as Signal[]) await handleSignal(signal);
          if (invite.caller_id === user.id && !existing?.some(s => s.signal_type === "offer")) {
            const offer = await peer.createOffer();
            await peer.setLocalDescription(offer);
            await sendSignal(user.id, "offer", offer);
            setStatus("Calling… waiting for the other person.");
          }
        });
      if (user.id === invite.caller_id) {
        const { data: admin } = await supabase.from("admin_users").select("user_id").eq("user_id", user.id).maybeSingle();
        if (admin) {
          const { data: settings } = await supabase.from("admin_call_settings").select("video_path").eq("id", true).maybeSingle();
          if (settings?.video_path) {
            const { data } = supabase.storage.from("admin-call-videos").getPublicUrl(settings.video_path);
            setPromoUrl(data.publicUrl);
          }
        }
      }
    }

    start().catch(e => setError(e instanceof Error ? e.message : "Unable to start the call."));
    return () => {
      alive = false;
      if (channel) void supabase.removeChannel(channel);
      peerRef.current?.close();
      streamRef.current?.getTracks().forEach(track => track.stop());
    };
  }, [callId, otherUserId, router, sendSignal, supabase]);

  async function hangUp() {
    if (userId && callId) {
      await sendSignal(userId, "end", {});
      await supabase.from("icha_call_invites").update({ status: "ended" }).eq("id", callId);
    }
    peerRef.current?.close();
    streamRef.current?.getTracks().forEach(track => track.stop());
    router.push("/chat");
  }

  return <main className="auth-page"><section className="auth-card" style={{ width: "min(900px,95vw)" }}>
    <Link className="brand auth-brand" href="/">icha<span>meet</span></Link>
    <span className="eyebrow">{callType === "video" ? "Video call" : "Voice call"}</span>
    <h1>{status}</h1>
    {!allowed ? <><p>Your free preview has ended. Subscribe to continue calls.</p><Link className="btn btn-primary" href="/subscribe">Subscribe monthly</Link></> : <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 12 }}>
        <div><p>You</p><video ref={localVideo} autoPlay muted playsInline style={{ width: "100%", background: "#111", borderRadius: 12 }} /></div>
        <div><p>Other member</p><video ref={remoteVideo} autoPlay playsInline style={{ width: "100%", background: "#111", borderRadius: 12 }} /></div>
      </div>
      {promoUrl && <section><p className="auth-notice">Administrator promotional video — prerecorded content, not a live caller.</p><video src={promoUrl} controls playsInline style={{ width: "100%", borderRadius: 12 }} /></section>}
      <p className="auth-intro">Direct peer-to-peer calling is active. Some mobile networks require a TURN relay, which has not been configured.</p>
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button className="btn btn-primary auth-submit" onClick={hangUp}>End call</button>
    </>}
  </section></main>;
}

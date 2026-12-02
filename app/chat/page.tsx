"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type Person = { id: string; name: string; avatar: string | null; bio?: string };
type Conversation = { id: string; member_one: string; member_two: string; created_at: string };
type Message = { id: string; conversation_id: string; sender_id: string; body: string; created_at: string };
type AccessState = "checking" | "active" | "preview" | "expired" | "blocked";
type IncomingCall = { id: string; caller_id: string; call_type: "voice" | "video"; callerName: string };

export default function ChatPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [userId, setUserId] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState<Person | null>(null);
  const [conversationId, setConversationId] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [access, setAccess] = useState<AccessState>("checking");
  const [previewExpiresAt, setPreviewExpiresAt] = useState("");
  const [previewSeconds, setPreviewSeconds] = useState(120);
  const [incomingCall, setIncomingCall] = useState<IncomingCall | null>(null);

  const loadMessages = useCallback(async (id: string) => {
    const { data, error: queryError } = await supabase.from("icha_messages")
      .select("id,conversation_id,sender_id,body,created_at")
      .eq("conversation_id", id).order("created_at", { ascending: true }).limit(300);
    if (queryError) setError(queryError.message);
    else setMessages((data ?? []) as Message[]);
  }, [supabase]);

  useEffect(() => {
    let alive = true;
    async function init() {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) { router.replace("/signup"); return; }
      if (!alive) return;
      setUserId(user.id);
      const now = new Date().toISOString();
      const { data: activeSubscription } = await supabase.from("icha_subscriptions")
        .select("id").eq("user_id", user.id).eq("status", "active")
        .gt("ends_at", now).order("ends_at", { ascending: false }).limit(1).maybeSingle();
      if (activeSubscription) setAccess("active");
      else {
        const { data: previewData, error: previewError } = await supabase.rpc("start_icha_preview");
        const preview = Array.isArray(previewData) ? previewData[0] : previewData;
        if (previewError || !preview?.expires_at) {
          setError(previewError?.message || "Could not start your free preview.");
          setAccess("blocked");
        } else {
          setPreviewExpiresAt(preview.expires_at);
          setAccess(new Date(preview.expires_at).getTime() > Date.now() ? "preview" : "expired");
        }
      }
      const [profileResult, conversationResult] = await Promise.all([
        supabase.from("profiles").select("id,display_name,avatar_url,bio").neq("id", user.id).limit(100),
        supabase.from("icha_conversations").select("id,member_one,member_two,created_at")
          .or("member_one.eq." + user.id + ",member_two.eq." + user.id).order("created_at", { ascending: false })
      ]);
      if (!alive) return;
      if (profileResult.error) setError(profileResult.error.message);
      if (conversationResult.error) setError(conversationResult.error.message);
      const mapped = (profileResult.data ?? []).map((p: any) => ({
        id: p.id, name: p.display_name || "IchaMeet member", avatar: p.avatar_url ?? null, bio: p.bio || ""
      })) as Person[];
      const convs = (conversationResult.data ?? []) as Conversation[];
      const participantIds = Array.from(new Set(convs.map(c => c.member_one === user.id ? c.member_two : c.member_one)));
      const { data: participantProfiles } = participantIds.length ? await supabase.from("profiles").select("id,display_name,avatar_url,bio").in("id", participantIds) : { data: [] as any[] };
      const participantMap = new Map((participantProfiles ?? []).map((p: any) => [p.id, p]));
      const chatPeople = participantIds.map(id => {
        const p = participantMap.get(id);
        const dating = mapped.find(x => x.id === id);
        return { id, name: p?.display_name || dating?.name || "IchaMeet member", avatar: p?.avatar_url ?? null, bio: p?.bio ?? "" };
      });
      setPeople([...chatPeople, ...mapped.filter(p => !participantIds.includes(p.id))]);
      setConversations(convs);
      setLoading(false);
    }
    init();
    return () => { alive = false; };
  }, [router, supabase]);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    async function loadIncoming() {
      const { data } = await supabase.from("icha_call_invites")
        .select("id,caller_id,call_type").eq("callee_id", userId).eq("status", "ringing")
        .gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (!alive || !data) return;
      const { data: profile } = await supabase.from("profiles").select("display_name").eq("id", data.caller_id).maybeSingle();
      if (alive) setIncomingCall({ ...data, callerName: profile?.display_name || "IchaMeet member" } as IncomingCall);
    }
    loadIncoming();
    const channel = supabase.channel("icha-incoming-calls-" + userId)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "icha_call_invites", filter: "callee_id=eq." + userId }, async payload => {
        const invite = payload.new as { id: string; caller_id: string; call_type: "voice" | "video"; status: string; expires_at: string };
        if (!alive || invite.status !== "ringing" || new Date(invite.expires_at).getTime() <= Date.now()) return;
        const { data: profile } = await supabase.from("profiles").select("display_name").eq("id", invite.caller_id).maybeSingle();
        if (alive) setIncomingCall({ id: invite.id, caller_id: invite.caller_id, call_type: invite.call_type, callerName: profile?.display_name || "IchaMeet member" });
      }).subscribe();
    return () => { alive = false; void supabase.removeChannel(channel); };
  }, [supabase, userId]);

  useEffect(() => {
    if (access !== "preview" || !previewExpiresAt) return;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((new Date(previewExpiresAt).getTime() - Date.now()) / 1000));
      setPreviewSeconds(remaining);
      if (remaining === 0) setAccess("expired");
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [access, previewExpiresAt]);

  useEffect(() => {
    if (!conversationId) return;
    loadMessages(conversationId);
    const channel = supabase.channel("icha-chat-" + conversationId)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "icha_messages", filter: "conversation_id=eq." + conversationId },
        (payload) => {
          const incoming = payload.new as Message;
          setMessages(current => current.some(m => m.id === incoming.id) ? current : [...current, incoming]);
        }).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [conversationId, loadMessages, supabase]);

  async function openChat(person: Person) {
    setError("");
    setSelected(person);
    setMessages([]);
    const existing = conversations.find(c => (c.member_one === userId && c.member_two === person.id) || (c.member_two === userId && c.member_one === person.id));
    if (existing) { setConversationId(existing.id); return; }
    const { data, error: insertError } = await supabase.from("icha_conversations")
      .insert({ member_one: userId, member_two: person.id }).select("id,member_one,member_two,created_at").single();
    if (insertError) { setError(insertError.message); setConversationId(""); return; }
    const conversation = data as Conversation;
    setConversations(current => [conversation, ...current]);
    setConversationId(conversation.id);
  }

  async function startCall(type: "voice" | "video") {
    if (!selected || !userId) return;
    if (access !== "active" && access !== "preview") { router.push("/subscribe"); return; }
    setError("");
    const { data: callId, error: inviteError } = await supabase.rpc("start_icha_call_invite", { p_callee_id: selected.id, p_call_type: type });
    if (inviteError || !callId) { setError(inviteError?.message || "Could not start the call."); return; }
    router.push("/call/" + selected.id + "?callId=" + callId);
  }

  async function acceptIncomingCall() {
    if (!incomingCall) return;
    const { error: acceptError } = await supabase.from("icha_call_invites").update({ status: "accepted" }).eq("id", incomingCall.id);
    if (acceptError) { setError(acceptError.message); return; }
    router.push("/call/" + incomingCall.caller_id + "?callId=" + incomingCall.id);
  }

  async function declineIncomingCall() {
    if (!incomingCall) return;
    const { error: declineError } = await supabase.from("icha_call_invites").update({ status: "declined" }).eq("id", incomingCall.id);
    if (declineError) setError(declineError.message);
    setIncomingCall(null);
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.trim() || !conversationId || !userId || sending || access === "expired" || access === "blocked" || access === "checking") return;
    setSending(true); setError("");
    const body = draft.trim();
    const { data, error: sendError } = await supabase.from("icha_messages")
      .insert({ conversation_id: conversationId, sender_id: userId, body })
      .select("id,conversation_id,sender_id,body,created_at").single();
    if (sendError) setError(sendError.message);
    else {
      const sent = data as Message;
      setMessages(current => current.some(m => m.id === sent.id) ? current : [...current, sent]);
      setDraft("");
    }
    setSending(false);
  }

  const filteredPeople = people.filter(p => p.name.toLowerCase().includes(search.toLowerCase()));
  if (loading) return <main className="auth-page"><section className="auth-card">Loading your messages…</section></main>;

  return <main className="chat-page">
    <header className="site-header">
      <Link className="brand" href="/">icha<span>meet</span></Link>
      <nav className="nav"><Link href="/account">Account</Link><Link href="/profile">My profile</Link><Link href="/feed">Community</Link></nav>
      <Link className="chat-preview-label" href="/account">My account</Link>
    </header>
    <section className="chat-shell">
      {incomingCall && <div className="auth-notice" style={{ gridColumn: "1 / -1", marginBottom: 12 }}><strong>Incoming {incomingCall.call_type} call from {incomingCall.callerName}</strong><div style={{ display: "flex", gap: 8, marginTop: 10 }}><button className="btn btn-primary" onClick={acceptIncomingCall}>Accept call</button><button className="btn btn-light" onClick={declineIncomingCall}>Decline</button></div></div>}
      <aside className="chat-contacts">
        <h1>Messages</h1>
        <input aria-label="Search members" placeholder="Search members" value={search} onChange={e => setSearch(e.target.value)} />
        {filteredPeople.map(person => <button key={person.id} className={selected?.id === person.id ? "chat-contact selected" : "chat-contact"} onClick={() => openChat(person)}>
          <span className="chat-avatar">{person.avatar ? <img src={person.avatar} alt="" /> : person.name.slice(0,1).toUpperCase()}</span>
          <span><strong>{person.name}</strong><small>{person.bio || "Start a conversation"}</small></span>
        </button>)}
        {!filteredPeople.length && <p className="chat-preview-note">No visible member profiles found yet. Complete your profile and check back.</p>}
      </aside>
      <section className="chat-conversation">
        <header className="chat-person">
          <div className="chat-person-info"><span className="chat-avatar large">{selected?.avatar ? <img src={selected.avatar} alt="" /> : selected?.name.slice(0,1).toUpperCase() || "?"}</span><div><strong>{selected?.name || "Choose a member"}</strong><small>{selected ? "IchaMeet member" : "Select someone to message"}</small></div></div>
          <div className="call-actions">
            <button className="call-button" onClick={() => startCall("voice")} disabled={!selected || (access !== "active" && access !== "preview")}><span>☎</span><small>Voice call</small></button>
            <button className="call-button" onClick={() => startCall("video")} disabled={!selected || (access !== "active" && access !== "preview")}><span>▣</span><small>Video call</small></button>
          </div>
        </header>
        <div className="chat-messages">
          {!selected && <p className="chat-preview-note">Choose a member on the left to start a private conversation.</p>}
          {selected && !messages.length && <p className="chat-preview-note">This is the beginning of your conversation with {selected.name}.</p>}
          {messages.map(message => <div key={message.id} className={message.sender_id === userId ? "message-row mine" : "message-row"}><div className="message-bubble"><p>{message.body}</p><small>{new Date(message.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small></div></div>)}
        </div>
        {access === "preview" && <p className="auth-notice" role="status">Free preview: {previewSeconds} seconds remaining.</p>}
        {access === "expired" && <div className="auth-notice"><strong>Your two-minute preview has ended.</strong><p>Subscribe to continue messaging and calling.</p><Link className="btn btn-primary" href="/subscribe">Subscribe monthly</Link></div>}
        {access === "blocked" && <p className="auth-error">Your free preview could not be started. Please refresh or contact support.</p>}
        <form className="chat-compose" onSubmit={sendMessage}>
          <input value={draft} onChange={e => setDraft(e.target.value)} placeholder={selected ? "Write a message..." : "Select a member first"} aria-label="Write a message" disabled={!selected || !conversationId || access === "expired" || access === "blocked" || access === "checking"} />
          <button className="btn btn-primary" disabled={!draft.trim() || !conversationId || sending || access === "expired" || access === "blocked" || access === "checking"}>{sending ? "Sending…" : "Send"}</button>
        </form>
        {error && <p className="auth-error" role="alert">{error}</p>}
      </section>
    </section>
  </main>;
}

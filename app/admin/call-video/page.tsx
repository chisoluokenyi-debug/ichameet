"use client";

import { ChangeEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function AdminCallVideoPage() {
 const router=useRouter();
 const [loading,setLoading]=useState(true),[allowed,setAllowed]=useState(false),[userId,setUserId]=useState("");
 const [videoUrl,setVideoUrl]=useState(""),[videoPath,setVideoPath]=useState(""),[uploading,setUploading]=useState(false);
 const [notice,setNotice]=useState(""),[error,setError]=useState("");
 useEffect(()=>{let alive=true;(async()=>{try{
  const supabase=createClient();const {data:{user},error:authError}=await supabase.auth.getUser();
  if(authError||!user){router.replace("/signup");return;}if(!alive)return;setUserId(user.id);
  const {data:admin,error:adminError}=await supabase.from("admin_users").select("role").eq("user_id",user.id).maybeSingle();
  if(adminError)throw adminError;if(!admin){setLoading(false);return;}setAllowed(true);
  const {data,error:settingsError}=await supabase.from("admin_call_settings").select("video_path").eq("id",true).maybeSingle();
  if(settingsError)throw settingsError;if(data?.video_path){const {data:pub}=supabase.storage.from("admin-call-videos").getPublicUrl(data.video_path);setVideoPath(data.video_path);setVideoUrl(pub.publicUrl);}
 }catch(e){if(alive)setError(e instanceof Error?e.message:"Unable to load administrator video settings.");}finally{if(alive)setLoading(false);}})();return()=>{alive=false;};},[router]);
 async function upload(event:ChangeEvent<HTMLInputElement>){
  const file=event.target.files?.[0];if(!file)return;setError("");setNotice("");
  if(!["video/mp4","video/webm","video/quicktime"].includes(file.type)){setError("Choose MP4, WebM or MOV video.");event.target.value="";return;}
  if(file.size>100*1024*1024){setError("Video must be 100 MB or smaller.");event.target.value="";return;}
  setUploading(true);try{const supabase=createClient();const path=userId+"/admin-promo-"+Date.now()+"-"+file.name.replace(/[^a-zA-Z0-9._-]/g,"_");
   const {error:uploadError}=await supabase.storage.from("admin-call-videos").upload(path,file,{upsert:true,contentType:file.type});if(uploadError)throw uploadError;
   const {error:saveError}=await supabase.from("admin_call_settings").upsert({id:true,video_path:path,updated_at:new Date().toISOString()},{onConflict:"id"});if(saveError)throw saveError;
   const {data}=supabase.storage.from("admin-call-videos").getPublicUrl(path);setVideoPath(path);setVideoUrl(data.publicUrl);setNotice("Video saved. Members will see a clear prerecorded-content label.");
  }catch(e){setError(e instanceof Error?e.message:"Video upload failed. Check Supabase configuration.");}finally{setUploading(false);event.target.value="";}
 }
 async function removeVideo(){if(!videoPath||!confirm("Remove the current administrator video?"))return;const supabase=createClient();setError("");setNotice("");
  const {error:storageError}=await supabase.storage.from("admin-call-videos").remove([videoPath]);if(storageError){setError(storageError.message);return;}
  const {error:rowError}=await supabase.from("admin_call_settings").upsert({id:true,video_path:null,updated_at:new Date().toISOString()},{onConflict:"id"});if(rowError){setError(rowError.message);return;}
  setVideoPath("");setVideoUrl("");setNotice("Administrator video removed.");
 }
 if(loading)return <main className="auth-page"><section className="auth-card">Checking administrator access…</section></main>;
 if(!allowed)return <main className="auth-page"><section className="auth-card"><h1>Admin access required</h1><p>This page is restricted to approved administrator accounts.</p><Link href="/account">Return to account</Link></section></main>;
 return <main className="auth-page"><section className="auth-card" style={{width:"min(700px,95vw)"}}>
  <Link className="brand auth-brand" href="/">icha<span>meet</span></Link><span className="eyebrow">Administrator tools</span><h1>Admin call video</h1>
  <p className="auth-intro">Upload the video shown on the administrator profile. It will be identified as prerecorded promotional content, not a live caller.</p>
  {error&&<p className="auth-error" role="alert">{error}</p>}{notice&&<p className="auth-notice" role="status">{notice}</p>}
  {videoUrl?<video src={videoUrl} controls playsInline style={{width:"100%",maxHeight:360,borderRadius:16,background:"#17121a"}}/>:<div style={{padding:32,background:"#fff1f5",borderRadius:16,textAlign:"center"}}>No administrator video uploaded yet.</div>}
  <label htmlFor="admin-call-video">Choose MP4, WebM or MOV (maximum 100 MB)</label><input id="admin-call-video" type="file" accept="video/mp4,video/webm,video/quicktime" onChange={upload} disabled={uploading}/>
  <button className="btn btn-primary auth-submit" type="button" disabled={uploading}>{uploading?"Uploading…":"Select a video above to upload"}</button>
  {videoUrl&&<button className="btn btn-light auth-submit" type="button" onClick={removeVideo}>Remove current video</button>}
  <p className="auth-terms">Actual member-to-member live video calling still requires WebRTC signalling and TURN configuration.</p><Link className="auth-home" href="/admin">← Back to admin dashboard</Link>
 </section></main>;
}

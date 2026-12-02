-- IchaMeet messaging, subscriptions and administrator call-video settings.
-- Apply this file in Supabase Dashboard > SQL Editor.
-- Uses the existing admin_users allow-list.

create extension if not exists pgcrypto;

create table if not exists public.icha_conversations (
 id uuid primary key default gen_random_uuid(),
 member_one uuid not null references auth.users(id) on delete cascade,
 member_two uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 check(member_one <> member_two),
 check(member_one < member_two),
 unique(member_one,member_two)
);
create table if not exists public.icha_messages (
 id uuid primary key default gen_random_uuid(),
 conversation_id uuid not null references public.icha_conversations(id) on delete cascade,
 sender_id uuid not null references auth.users(id) on delete cascade,
 body text not null check(char_length(body) between 1 and 5000),
 created_at timestamptz not null default now(),
 read_at timestamptz
);
create index if not exists icha_messages_conversation_created_idx on public.icha_messages(conversation_id,created_at);

create table if not exists public.icha_subscriptions (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 status text not null default 'inactive' check(status in ('inactive','active','cancelled','expired')),
 plan_name text not null default 'monthly',
 starts_at timestamptz,
 ends_at timestamptz,
 payment_provider text,
 provider_reference text unique,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists icha_subscriptions_user_status_idx on public.icha_subscriptions(user_id,status,ends_at desc);

create table if not exists public.icha_free_previews (
 user_id uuid primary key references auth.users(id) on delete cascade,
 started_at timestamptz not null default now(),
 expires_at timestamptz not null default (now()+interval '2 minutes'),
 consumed_at timestamptz
);
create table if not exists public.admin_call_settings (
 id boolean primary key default true check(id=true),
 video_path text,
 updated_at timestamptz not null default now()
);

alter table public.icha_conversations enable row level security;
alter table public.icha_messages enable row level security;
alter table public.icha_subscriptions enable row level security;
alter table public.icha_free_previews enable row level security;
alter table public.admin_call_settings enable row level security;

drop policy if exists "Conversation participants can read" on public.icha_conversations;
create policy "Conversation participants can read" on public.icha_conversations for select to authenticated using(auth.uid() in(member_one,member_two));
drop policy if exists "Members can create their own conversations" on public.icha_conversations;
create policy "Members can create their own conversations" on public.icha_conversations for insert to authenticated with check(auth.uid() in(member_one,member_two));

drop policy if exists "Conversation participants read messages" on public.icha_messages;
create policy "Conversation participants read messages" on public.icha_messages for select to authenticated using(exists(select 1 from public.icha_conversations c where c.id=conversation_id and auth.uid() in(c.member_one,c.member_two)));
drop policy if exists "Participants send messages as themselves" on public.icha_messages;
create policy "Participants send messages as themselves" on public.icha_messages for insert to authenticated with check(sender_id=auth.uid() and exists(select 1 from public.icha_conversations c where c.id=conversation_id and auth.uid() in(c.member_one,c.member_two)));
drop policy if exists "Participants mark messages read" on public.icha_messages;
create policy "Participants mark messages read" on public.icha_messages for update to authenticated using(exists(select 1 from public.icha_conversations c where c.id=conversation_id and auth.uid() in(c.member_one,c.member_two))) with check(exists(select 1 from public.icha_conversations c where c.id=conversation_id and auth.uid() in(c.member_one,c.member_two)));

drop policy if exists "Members read own subscription" on public.icha_subscriptions;
create policy "Members read own subscription" on public.icha_subscriptions for select to authenticated using(user_id=auth.uid());
drop policy if exists "Members read own preview" on public.icha_free_previews;
create policy "Members read own preview" on public.icha_free_previews for select to authenticated using(user_id=auth.uid());
-- Clients may read their preview but cannot create, extend, or alter it.
drop policy if exists "Members create own preview" on public.icha_free_previews;
drop policy if exists "Members update own preview" on public.icha_free_previews;

create or replace function public.start_icha_preview()
returns table(started_at timestamptz, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $
declare
  v_user uuid := auth.uid();
  v_started timestamptz;
  v_expires timestamptz;
begin
  if v_user is null then
    raise exception 'Authentication required';
  end if;

  insert into public.icha_free_previews(user_id)
  values (v_user)
  on conflict (user_id) do nothing;

  select p.started_at, p.expires_at
    into v_started, v_expires
    from public.icha_free_previews p
   where p.user_id = v_user;

  return query select v_started, v_expires;
end;
$;

revoke all on function public.start_icha_preview() from public, anon;
grant execute on function public.start_icha_preview() to authenticated;

drop policy if exists "Anyone can read admin call video settings" on public.admin_call_settings;
create policy "Anyone can read admin call video settings" on public.admin_call_settings for select to anon,authenticated using(true);
drop policy if exists "Admins manage admin call video settings" on public.admin_call_settings;
create policy "Admins manage admin call video settings" on public.admin_call_settings for all to authenticated using(exists(select 1 from public.admin_users a where a.user_id=auth.uid())) with check(exists(select 1 from public.admin_users a where a.user_id=auth.uid()));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('admin-call-videos','admin-call-videos',true,104857600,array['video/mp4','video/webm','video/quicktime'])
on conflict(id) do update set public=true,file_size_limit=104857600,allowed_mime_types=array['video/mp4','video/webm','video/quicktime'];

drop policy if exists "Public can view admin call videos" on storage.objects;
create policy "Public can view admin call videos" on storage.objects for select to anon,authenticated using(bucket_id='admin-call-videos');
drop policy if exists "Admins upload admin call videos" on storage.objects;
create policy "Admins upload admin call videos" on storage.objects for insert to authenticated with check(bucket_id='admin-call-videos' and exists(select 1 from public.admin_users a where a.user_id=auth.uid()));
drop policy if exists "Admins update admin call videos" on storage.objects;
create policy "Admins update admin call videos" on storage.objects for update to authenticated using(bucket_id='admin-call-videos' and exists(select 1 from public.admin_users a where a.user_id=auth.uid())) with check(bucket_id='admin-call-videos' and exists(select 1 from public.admin_users a where a.user_id=auth.uid()));
drop policy if exists "Admins delete admin call videos" on storage.objects;
create policy "Admins delete admin call videos" on storage.objects for delete to authenticated using(bucket_id='admin-call-videos' and exists(select 1 from public.admin_users a where a.user_id=auth.uid()));

grant select,insert,update on public.icha_conversations to authenticated;
grant select,insert,update on public.icha_messages to authenticated;
grant select on public.icha_subscriptions to authenticated;
grant select on public.icha_free_previews to authenticated;
grant select on public.admin_call_settings to anon,authenticated;
grant insert,update,delete on public.admin_call_settings to authenticated;

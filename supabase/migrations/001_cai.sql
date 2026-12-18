-- CAI Smart: archivio delle pratiche e codici di firma.
-- Le tabelle non sono leggibili dall'app: solo la funzione server (service role) le usa.
create sequence if not exists public.cai_seq;

create table if not exists public.cai_pratiche (
  id          text primary key,
  created_at  timestamptz not null default now(),
  status      text not null default 'draft',      -- draft | sent
  email_a     text,
  email_b     text,
  data        jsonb,
  pdf_path    text,
  pdf_sha256  text,
  sent_at     timestamptz
);

create table if not exists public.cai_otp (
  id          bigserial primary key,
  email       text not null,
  code_hash   text not null,
  expires_at  timestamptz not null,
  tries       int not null default 0,
  used        boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists cai_otp_email_idx on public.cai_otp (email, created_at desc);

alter table public.cai_pratiche enable row level security;
alter table public.cai_otp enable row level security;

create or replace function public.cai_new_id() returns text
language sql security definer set search_path = public as $$
  select 'CAI-' || to_char(now() at time zone 'Europe/Rome', 'YYYY') || '-' || lpad(nextval('public.cai_seq')::text, 6, '0')
$$;
revoke execute on function public.cai_new_id() from public, anon, authenticated;

insert into storage.buckets (id, name, public) values ('cai', 'cai', false) on conflict (id) do nothing;

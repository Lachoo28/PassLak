-- Enable needed extensions
create extension if not exists pgcrypto;

-- Users are managed by Supabase Auth (auth.users). This table extends it.
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null,
  encrypted_recovery_key text not null, -- wraps the vault master key, decrypted client-side via recovery phrase
  created_at timestamptz default now()
);

create table public.vaults (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  vault_name text not null,
  pattern_hash text not null,          -- never exposed via default SELECT policy
  encrypted_secret text not null,      -- AES-GCM ciphertext, decrypted client-side
  failed_attempts int not null default 0,
  lockout_until timestamptz,
  created_at timestamptz default now()
);

create table public.security_questions (
  id uuid primary key default gen_random_uuid(),
  vault_id uuid not null references public.vaults(id) on delete cascade,
  question_text text not null,
  options text[] not null,              -- array of 5 strings (decoys + correct answer)
  correct_option_hash text not null,    -- never exposed via default SELECT policy
  order_index int not null
);

-- Row Level Security
alter table public.profiles enable row level security;
alter table public.vaults enable row level security;
alter table public.security_questions enable row level security;

create policy "Users manage their own profile"
  on public.profiles for all
  using (auth.uid() = id);

create policy "Users manage their own vaults"
  on public.vaults for all
  using (auth.uid() = user_id);

create policy "Users read questions for their own vaults"
  on public.security_questions for select
  using (
    exists (
      select 1 from public.vaults v
      where v.id = security_questions.vault_id
        and v.user_id = auth.uid()
    )
  );
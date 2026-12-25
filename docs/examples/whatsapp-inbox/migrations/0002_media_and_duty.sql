-- The picture, video, recording or file of a message: one at most, as on WhatsApp.
create table media (
  message bigint primary key references messages,
  -- What it is shown as, and what an answer's goes out as.
  kind text not null check (kind in ('image', 'video', 'audio', 'document', 'sticker')),
  -- What it is called here.
  name text not null,
  -- Of one that came in: Meta's id of it, good for seven days.
  meta_id text,
  -- Where it is among the app's files. Null: it isn't here yet, or never will be, and then `problem` says why.
  path text,
  problem text,
  -- How often a person asked for it once more.
  asked_again int not null default 0
);
create index on media (path);
create index on media (message) where path is null and problem is null;

-- Who has a conversation, for the others to see. Whoever answers one that nobody has gets it.
alter table conversations add column has_person text, add column has_name text;

-- Who is notified of each conversation that waits.
create table duty (
  person text primary key,
  name text not null,
  since timestamptz not null default now()
);
-- Which notifications may stand: each of a conversation, for a person on duty.
create table told (
  conversation bigint not null references conversations,
  person text not null,
  -- When it was last raised. Null: it is about to be.
  at timestamptz,
  primary key (conversation, person)
);

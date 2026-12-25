-- A number may connect in a second way: by a code, as one more device of the phone that has it.
create type way as enum ('meta', 'phone');

-- The way its newest message went, which is the way an answer goes too.
alter table conversations add column way way not null default 'meta';
-- WhatsApp's other name for a person, which says nothing of their number: some messages bring only this one.
alter table conversations add column lid text;
-- Where the phone's connection writes to them.
alter table conversations add column jid text;
-- The number of the paired phone that they wrote to last: no other one answers them.
alter table conversations add column phone text;
create index on conversations (lid);
create index on conversations (number);

alter table messages add column way way not null default 'meta';
-- From before the number was paired: it waits for nobody.
alter table messages add column old boolean not null default false;

-- What WhatsApp said of a file as it came by the phone's connection: where it is, and the key that opens it.
alter table media add column source text;

create table phones (
  id bigint generated always as identity primary key,
  number text not null,
  -- asked: somebody wants it paired. over: nobody typed the code, or the phone let this app go. leaving: it is being signed out.
  state text not null default 'asked' check (state in ('asked', 'paired', 'over', 'leaving')),
  code text,
  code_until timestamptz,
  -- Why it is over.
  problem text,
  name text,
  paired_at timestamptz,
  -- Whether the platform was told that this app is signed in.
  told boolean not null default false,
  -- Since when WhatsApp can't be reached.
  down_since timestamptz
);
-- One at a time.
create unique index on phones ((true));

-- The keys of the paired device. Each changes in the transaction that keeps what it changed for, and a row of a phone that
-- is gone can't be written.
create table phone_keys (
  phone bigint not null references phones on delete cascade,
  kind text not null,
  id text not null,
  value text not null,
  primary key (phone, kind, id)
);

-- What WhatsApp gives of the time before, in pieces: where each is, until it is among the messages.
create table phone_history (
  phone bigint not null references phones on delete cascade,
  id text not null,
  notice text not null,
  came_at timestamptz not null default now(),
  tries int not null default 0,
  done_at timestamptz,
  problem text,
  primary key (phone, id)
);

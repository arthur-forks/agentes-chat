-- How far an answer came. The order counts: Meta's words arrive late and in any order, and an earlier one never takes
-- the place of a later one.
create type standing as enum ('sending', 'unsure', 'sent', 'failed', 'delivered', 'read');

-- One for each person, as on WhatsApp.
create table conversations (
  id bigint generated always as identity primary key,
  -- What Meta calls them in every message: some have no number to show.
  person text not null unique,
  number text,
  name text,
  -- When they last wrote, by Meta's clock: a business may write freely for 24 hours from then.
  wrote_at timestamptz,
  last_at timestamptz not null,
  -- The newest message that asks for an answer, and the newest somebody answered or let be. Ids and no times: a message may
  -- come long after it was written.
  asked bigint not null default 0,
  answered bigint not null default 0
);
create index on conversations (last_at desc, id desc);

create table messages (
  -- In the order they came to the app. `at` is when they were written.
  id bigint generated always as identity primary key,
  conversation bigint not null references conversations,
  incoming boolean not null,
  body text not null,
  at timestamptz not null,
  came_at timestamptz not null default now(),
  -- Meta's id of it. Of an answer, once Meta took it.
  wamid text unique,
  -- Of an answer alone, from here on. Meta gives `tag` back with each word on it.
  tag text not null unique default gen_random_uuid()::text,
  state standing,
  problem text,
  tries int not null default 0,
  by_person text,
  by_name text,
  sent_again boolean not null default false,
  -- Somebody saw that it didn't arrive, and left it at that or wrote another.
  let_be boolean not null default false,
  -- What its writer was notified of last.
  told standing
);
create index on messages (conversation, at desc, id desc);
create index on messages (conversation) where state in ('unsure', 'failed') and not sent_again and not let_be;
create index on messages (came_at) where state = 'sending';

-- What Meta said of the number, the last time somebody turned it on.
create table setup (
  phone_number_id text primary key,
  number text not null,
  name text not null,
  on_since timestamptz not null default now()
);

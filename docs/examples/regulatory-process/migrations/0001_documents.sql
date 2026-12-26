create table clients (
  -- What the accounts at the portals are kept under too.
  id text primary key,
  name text not null, email text not null,
  -- Who looks after them, by the person's id: the draft is made in this person's mailbox.
  keeper text,
  papers text[] not null,
  is_active boolean not null default true
);

create table months (month text primary key, due timestamptz not null);

-- One client's documents of one month.
create table cases (
  client text not null references clients on delete cascade,
  month text not null references months,
  -- Whether an execution works on it, and which one: `turn` is in its key.
  is_running boolean not null default true,
  turn integer not null default 1,
  zip text, zip_size bigint,
  -- The draft's id in the mailbox of `drafted_by`, or why there is none.
  draft text, drafted_by text, mail_why text,
  is_attached boolean not null default false,
  -- Who is making the draft just now: "app", or one press of somebody's. Two at once would make two.
  drafting text, drafting_at timestamptz,
  primary key (client, month)
);
create index cases_month on cases (month);

create table papers (
  client text not null, month text not null, paper text not null,
  -- open: the app is at it. got: it is here. hand: it waits for a person, `why` says for what. left: left out by one.
  state text not null default 'open',
  -- itself, person (who came to the page), agent (which found the link) or hand (somebody added the file).
  how text, path text, size bigint,
  why text,
  tries integer not null default 0,
  -- Counts up each time it is tried anew from the start.
  turn integer not null default 1,
  changed_at timestamptz,
  primary key (client, month, paper),
  foreign key (client, month) references cases on delete cascade
);
create index papers_month on papers (month, state);

-- What the agent found a portal's link to be called, in a month whose page had changed.
create table found (portal text not null, month text not null, link text not null, primary key (portal, month));

-- Who was told that a month is at risk. An empty keeper is the clients nobody looks after.
create table warned (month text not null, keeper text not null, primary key (month, keeper));

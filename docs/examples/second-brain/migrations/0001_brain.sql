-- What was said in the channels the app was given, as it stands there now.
create table messages (
  need text not null, id text not null,
  thread text,
  who text not null, body text not null, at timestamptz not null,
  -- Counts up with each edit. What was made of an older one is let go of.
  version integer not null default 1,
  -- Whether a night has read these words. A note needn't have come of them.
  is_read boolean not null default false,
  kept_at timestamptz not null default now(),
  primary key (need, id)
);
create index messages_unread on messages (need, at) where not is_read;
create index messages_words on messages using gin (to_tsvector('simple', body));

-- Each of one channel alone: whoever may read that channel may read the note.
create table notes (
  id bigint generated always as identity primary key,
  need text not null,
  title text not null, body text not null,
  -- When the last thing it rests on was said.
  at timestamptz not null
);
create index notes_newest on notes (at desc, id desc);
create index notes_words on notes using gin (to_tsvector('simple', title || ' ' || body));
create table note_sources (
  note bigint not null references notes on delete cascade,
  need text not null, message text not null,
  version integer not null,
  primary key (note, message),
  -- No cascade: a message can't go and leave a note that was made of it.
  foreign key (need, message) references messages
);
create index note_sources_message on note_sources (need, message);

create table questions (
  id bigint generated always as identity primary key,
  -- Whoever asked. Nobody else reads the question or its answer.
  person text not null,
  body text not null,
  -- asked, answered, nothing (nothing found answers it), failed, or changed: something its answer was made of is gone.
  state text not null default 'asked',
  answer text, problem text,
  at timestamptz not null default now()
);
create index questions_of on questions (person, id desc);
-- Everything the agent was handed for an answer, used or not: when one of these goes, the answer goes.
create table passages (
  question bigint not null references questions on delete cascade,
  nth integer not null,
  need text not null,
  note bigint references notes,
  message text, version integer,
  page text, file text,
  title text not null, body text not null,
  is_used boolean not null default false,
  primary key (question, nth),
  foreign key (need, message) references messages,
  check (num_nonnulls(note, message, page, file) = 1)
);
create index passages_note on passages (note);
create index passages_message on passages (need, message);

-- How far each place was read. `is_whole`: its list was read to the end once.
create table read_until (need text primary key, since text not null, is_whole boolean not null default false);
-- What became of the last night's work on each channel.
create table nights (need text primary key, at timestamptz not null, notes integer not null, problem text);

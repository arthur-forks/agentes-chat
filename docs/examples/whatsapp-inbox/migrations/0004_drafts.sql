-- An answer an agent drafted for whoever asked: one for each person and conversation, until they send it or let it go.
create table drafts (
  id bigint generated always as identity primary key,
  conversation bigint not null references conversations,
  person text not null,
  -- asked, ready, or failed, and then `note` says why.
  state text not null default 'asked',
  body text not null default '',
  -- What the agent wants looked at before it goes.
  note text,
  -- The newest message there was when it was asked for.
  seen bigint not null,
  unique (conversation, person)
);

create table restaurants (
  id text primary key check (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  position integer not null,
  name text not null,
  category text not null,
  neighborhood text not null,
  status text not null check (status in ('visited', 'wishlist')),
  rating numeric(2, 1) check (rating between 0 and 5),
  description text not null,
  review text,
  image_url text not null,
  map_logo_url text,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  google_maps_url text not null,
  waze_url text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint visited_has_rating check (status <> 'visited' or rating is not null),
  constraint wishlist_has_no_review check (status <> 'wishlist' or (rating is null and review is null))
);

create index restaurants_position_idx on restaurants (position, id);

create table webauthn_credentials (
  id text primary key,
  webauthn_user_id text not null,
  public_key bytea not null,
  counter bigint not null default 0,
  transports text[] not null default '{}',
  device_type text not null,
  backed_up boolean not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create table webauthn_challenges (
  id text primary key,
  challenge text not null,
  purpose text not null check (purpose in ('registration', 'authentication')),
  webauthn_user_id text,
  expires_at timestamptz not null
);

create table sessions (
  token_hash bytea primary key,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index sessions_expires_at_idx on sessions (expires_at);
create index webauthn_challenges_expires_at_idx on webauthn_challenges (expires_at);

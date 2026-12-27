-- Twiggy Genie schema (Postgres). Money is whole rupees.
-- Safe to run again: it creates only what is missing. It does NOT change existing tables.

create table if not exists restaurants (
  id          text primary key,              -- R001
  name        text not null,
  city        text not null,
  cuisine     text not null,
  description text not null,                 -- untrusted: never return it to the app or the AI
  lat         double precision not null,
  lng         double precision not null,
  rating      double precision not null check (rating between 0 and 5),
  opens_at    time not null,
  closes_at   time not null,                 -- earlier than opens_at means it closes after midnight
  is_open     boolean not null,
  price_band  int not null check (price_band between 1 and 4)
);

create table if not exists dishes (
  id            text primary key,            -- D0001
  restaurant_id text not null references restaurants(id),
  name          text not null,               -- not unique: names repeat inside a restaurant
  veg_type      text not null check (veg_type in ('veg', 'egg', 'nonveg')),
  jain_friendly boolean not null,
  spice_level   int not null check (spice_level between 0 and 5),
  allergens     text[] not null check (allergens <@ array['dairy','gluten','soy','peanut','tree_nut','egg','shellfish']),
  price         int not null check (price > 0),
  prep_minutes  int not null check (prep_minutes > 0),
  rating        double precision not null check (rating between 0 and 5),
  check (not jain_friendly or veg_type = 'veg')
);

create table if not exists users (
  id             uuid primary key default gen_random_uuid(),
  email          text not null,
  password_hash  text not null,
  name           text not null,
  city           text not null,
  address_text   text,
  lat            double precision,
  lng            double precision,
  diet           text not null check (diet in ('veg', 'nonveg', 'jain', 'eggetarian')),
  allergens      text[] not null default '{}' check (allergens <@ array['dairy','gluten','soy','peanut','tree_nut','egg','shellfish']),
  default_budget int check (default_budget > 0),
  created_at     timestamptz not null default now()
);

create table if not exists tokens (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(id),
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz
);

-- One cart per user. Clearing a cart deletes its items, not the cart row.
create table if not exists carts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null unique references users(id),
  restaurant_id text references restaurants(id),  -- null while the cart is empty
  version       int not null default 1,           -- goes up on every change
  updated_at    timestamptz not null default now(),
  extra_allergens text[] not null default '{}' check (extra_allergens <@ array['dairy','gluten','soy','peanut','tree_nut','egg','shellfish'])  -- extra allergy for this order
);

create table if not exists cart_items (
  id       uuid primary key default gen_random_uuid(),
  cart_id  uuid not null references carts(id),
  dish_id  text not null references dishes(id),
  quantity int not null check (quantity > 0),
  unique (cart_id, dish_id)
);

create table if not exists confirmations (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references users(id),
  cart_id          uuid not null references carts(id),
  cart_version     int not null,
  cart_snapshot    jsonb not null,
  total            int not null check (total > 0),
  eta_minutes      int not null,
  delivery_address text not null,
  expires_at       timestamptz not null,
  used_at          timestamptz,
  second_approval  boolean not null default false  -- second approval for a high total
);

create table if not exists orders (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references users(id),
  restaurant_id    text not null references restaurants(id),
  total            int not null check (total > 0),
  status           text not null default 'PLACED'
                   check (status in ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  delivery_address text not null,
  eta_minutes      int not null,
  placed_at        timestamptz not null default now(),
  confirmation_id  uuid not null unique references confirmations(id)  -- one confirmation, one order
);

create table if not exists order_items (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null references orders(id),
  dish_id    text not null references dishes(id),
  dish_name  text not null,                       -- copied at purchase time
  quantity   int not null check (quantity > 0),
  unit_price int not null check (unit_price > 0)  -- copied at purchase time
);

create table if not exists order_events (
  id       uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id),
  status   text not null check (status in ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  at       timestamptz not null default now()
);

create unique index if not exists users_email_key on users (lower(email));
create index if not exists restaurants_city_cuisine_idx on restaurants (city, cuisine);
create index if not exists dishes_restaurant_idx on dishes (restaurant_id);
create index if not exists orders_user_idx on orders (user_id, placed_at desc);
create index if not exists order_items_order_idx on order_items (order_id);
create index if not exists order_events_order_idx on order_events (order_id, at);

-- The Big Plate (group ordering): the people a user orders for, and who the next order is for.
create table if not exists family_members (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(id) on delete cascade,
  name       text not null,
  relation   text not null check (relation in ('parent', 'partner', 'sibling', 'child', 'friend')),
  diet       text not null check (diet in ('veg', 'nonveg', 'jain', 'eggetarian')),
  allergens  text[] not null default '{}' check (allergens <@ array['dairy','gluten','soy','peanut','tree_nut','egg','shellfish']),
  created_at timestamptz not null default now()
);

create table if not exists dawat (
  user_id uuid primary key references users(id) on delete cascade,
  eaters  text[],                          -- 'me' and member ids. null = not chosen yet
  premium boolean not null default false   -- a demo switch: no payment anywhere
);

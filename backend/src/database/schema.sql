CREATE TABLE users (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK (email = lower(btrim(email)) AND email <> ''),
  name text NOT NULL CHECK (btrim(name) <> ''),
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan','admin'))
);

CREATE TABLE matches (
  id text PRIMARY KEY,
  team_a text NOT NULL,
  team_b text NOT NULL,
  overs_limit smallint NOT NULL DEFAULT 20 CHECK (overs_limit > 0),
  game_no integer NOT NULL DEFAULT 1 CHECK (game_no > 0),
  innings smallint NOT NULL DEFAULT 1 CHECK (innings IN (1,2)),
  last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  next_ball_at timestamptz NOT NULL DEFAULT now(),
  finished boolean NOT NULL DEFAULT false,
  CHECK (team_a <> team_b)
);

CREATE TABLE innings (
  match_id text NOT NULL REFERENCES matches(id),
  game_no integer NOT NULL CHECK (game_no > 0),
  innings smallint NOT NULL CHECK (innings IN (1,2)),
  ended boolean NOT NULL DEFAULT false,
  highlights text[] CHECK (highlights IS NULL OR (ended AND cardinality(highlights) = 3)),
  PRIMARY KEY (match_id, game_no, innings)
);

CREATE TABLE balls (
  match_id text NOT NULL,
  seq bigint NOT NULL CHECK (seq > 0),
  game_no integer NOT NULL,
  innings smallint NOT NULL,
  "over" smallint NOT NULL CHECK ("over" > 0),
  striker text NOT NULL,
  non_striker text NOT NULL,
  bowler text NOT NULL,
  bat_runs smallint NOT NULL CHECK (bat_runs BETWEEN 0 AND 6),
  extra text NOT NULL DEFAULT 'none' CHECK (extra IN ('none','wide','no_ball')),
  extra_runs smallint NOT NULL DEFAULT 0 CHECK (extra_runs >= 0),
  wicket boolean NOT NULL DEFAULT false,
  commentary text,
  emitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (match_id, seq),
  FOREIGN KEY (match_id, game_no, innings)
    REFERENCES innings(match_id, game_no, innings),
  CHECK (striker <> non_striker),
  CHECK ((extra = 'none') = (extra_runs = 0)),
  CHECK (extra <> 'wide' OR bat_runs = 0),
  CHECK (NOT wicket OR (extra = 'none' AND bat_runs = 0))
);
CREATE INDEX balls_by_over ON balls (match_id, game_no, innings, "over", seq);

CREATE TABLE predictions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id text NOT NULL,
  user_id bigint NOT NULL REFERENCES users(id),
  game_no integer NOT NULL,
  innings smallint NOT NULL,
  "over" smallint NOT NULL CHECK ("over" > 0),
  bucket text NOT NULL CHECK (bucket IN ('0-5','6-10','11+')),
  points smallint CHECK (points IN (0,3,10)),
  UNIQUE (match_id, user_id, innings, "over"),
  FOREIGN KEY (match_id, game_no, innings)
    REFERENCES innings(match_id, game_no, innings)
);
CREATE INDEX pending_over ON predictions (match_id, game_no, innings, "over")
  WHERE points IS NULL;

CREATE TABLE chat (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches(id),
  user_id bigint NOT NULL REFERENCES users(id),
  body text NOT NULL CHECK (btrim(body) <> ''),
  sent_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_recent ON chat (match_id, id DESC);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '1 day'
);

INSERT INTO matches (id, team_a, team_b) VALUES ('demo', 'Hyderabad', 'Chennai');
INSERT INTO innings (match_id, game_no, innings) VALUES ('demo', 1, 1);

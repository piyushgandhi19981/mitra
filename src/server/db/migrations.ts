/**
 * Plain SQL migrations, embedded as strings so serverless deployments never have to find files on
 * disk. They run automatically, in order, once each, the first time the app starts.
 * Never edit a migration that has shipped: add a new one.
 */
export const migrations: Array<{ id: string; sql: string }> = [
  {
    id: "0001_initial",
    sql: `
CREATE TABLE users (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner','member')),
  settings jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  password_changed_at timestamptz NOT NULL DEFAULT now()
);
-- Only one owner can ever exist, even if two first-run sign-ups race each other.
CREATE UNIQUE INDEX users_single_owner_idx ON users (role) WHERE role = 'owner';

CREATE TABLE sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  user_agent text NOT NULL DEFAULT '',
  ip_hash text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE oauth_states (
  state_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verifier text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE credentials (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  service text NOT NULL,
  secret text NOT NULL,
  hint text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  meta jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX credentials_user_service_idx ON credentials (user_id, service);

CREATE TABLE provider_state (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  model text NOT NULL,
  status text NOT NULL,
  reason text NOT NULL DEFAULT '',
  until timestamptz,
  reported jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, provider, model)
);

CREATE TABLE model_calls (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  run_id text,
  provider text NOT NULL,
  model text NOT NULL,
  status text NOT NULL,
  error_code text,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  estimated boolean NOT NULL DEFAULT false,
  list_cost_usd double precision,
  duration_ms integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX model_calls_user_idx ON model_calls (user_id, created_at);
CREATE INDEX model_calls_run_idx ON model_calls (run_id);

CREATE TABLE conversations (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL,
  pinned boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversations_user_idx ON conversations (user_id, updated_at);

CREATE TABLE messages (
  id text PRIMARY KEY,
  conversation_id text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user','assistant')),
  content text NOT NULL,
  file_ids jsonb NOT NULL DEFAULT '[]',
  sources jsonb NOT NULL DEFAULT '[]',
  run_id text,
  terms text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_conversation_idx ON messages (conversation_id, created_at);
CREATE INDEX messages_terms_idx ON messages USING gin (terms);

CREATE TABLE runs (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_message_id text NOT NULL,
  goal text NOT NULL,
  mode text NOT NULL,
  status text NOT NULL,
  understanding jsonb,
  tool_groups jsonb NOT NULL DEFAULT '[]',
  sources jsonb NOT NULL DEFAULT '[]',
  model_preference text NOT NULL DEFAULT 'auto',
  provider text,
  model text,
  draft text NOT NULL DEFAULT '',
  error jsonb,
  control text,
  lease_token text,
  lease_until timestamptz,
  model_call_count integer NOT NULL DEFAULT 0,
  tool_call_count integer NOT NULL DEFAULT 0,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  list_cost_usd double precision NOT NULL DEFAULT 0,
  nudges integer NOT NULL DEFAULT 0,
  active_ms integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX runs_user_idx ON runs (user_id, created_at);
CREATE INDEX runs_conversation_idx ON runs (conversation_id, created_at);

CREATE TABLE run_steps (
  id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  position integer NOT NULL,
  title text NOT NULL,
  detail text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending',
  findings text NOT NULL DEFAULT '',
  started_at timestamptz,
  finished_at timestamptz
);
CREATE INDEX run_steps_run_idx ON run_steps (run_id, position);

CREATE TABLE run_messages (
  run_id text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  position integer NOT NULL,
  message jsonb NOT NULL,
  PRIMARY KEY (run_id, position)
);

CREATE TABLE run_events (
  id bigserial PRIMARY KEY,
  run_id text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  type text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX run_events_run_idx ON run_events (run_id, id);

CREATE TABLE tool_calls (
  id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  step_id text,
  call_id text NOT NULL,
  name text NOT NULL,
  input jsonb NOT NULL,
  input_hash text NOT NULL,
  status text NOT NULL,
  output text NOT NULL DEFAULT '',
  summary text NOT NULL DEFAULT '',
  urls jsonb NOT NULL DEFAULT '[]',
  attempts integer NOT NULL DEFAULT 0,
  duration_ms integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX tool_calls_run_idx ON tool_calls (run_id, created_at);

CREATE TABLE approvals (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  run_id text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  tool_call_id text NOT NULL REFERENCES tool_calls(id) ON DELETE CASCADE,
  tool text NOT NULL,
  title text NOT NULL,
  reason text NOT NULL,
  details jsonb NOT NULL DEFAULT '[]',
  input_hash text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  decided_at timestamptz
);
CREATE INDEX approvals_user_idx ON approvals (user_id, status);
CREATE INDEX approvals_run_idx ON approvals (run_id);

CREATE TABLE files (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id text,
  run_id text,
  origin text NOT NULL,
  name text NOT NULL,
  mime text NOT NULL,
  size integer NOT NULL,
  sha256 text NOT NULL DEFAULT '',
  status text NOT NULL,
  pages integer,
  text_chars integer NOT NULL DEFAULT 0,
  warnings jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX files_user_idx ON files (user_id, created_at);

CREATE TABLE file_parts (
  file_id text NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  position integer NOT NULL,
  data bytea NOT NULL,
  PRIMARY KEY (file_id, position)
);

CREATE TABLE file_chunks (
  id bigserial PRIMARY KEY,
  file_id text NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  position integer NOT NULL,
  location text NOT NULL DEFAULT '',
  content text NOT NULL,
  terms text[] NOT NULL DEFAULT '{}'
);
CREATE INDEX file_chunks_file_idx ON file_chunks (file_id, position);
CREATE INDEX file_chunks_terms_idx ON file_chunks USING gin (terms);

CREATE TABLE memories (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content text NOT NULL,
  category text NOT NULL DEFAULT 'general',
  status text NOT NULL,
  source text NOT NULL,
  sensitive boolean NOT NULL DEFAULT false,
  terms text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX memories_user_idx ON memories (user_id, status);

CREATE TABLE todos (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL,
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open',
  priority text NOT NULL DEFAULT 'normal',
  due_at timestamptz,
  remind_at timestamptz,
  reminded_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX todos_user_idx ON todos (user_id, status, due_at);

CREATE TABLE mcp_servers (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  url text NOT NULL,
  auth_header text,
  enabled boolean NOT NULL DEFAULT true,
  tools jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mcp_servers_user_idx ON mcp_servers (user_id);

CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY,
  user_id text,
  event text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}',
  ip_hash text NOT NULL DEFAULT '',
  user_agent text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_user_idx ON audit_logs (user_id, created_at);

CREATE TABLE rate_limits (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);
`,
  },
];

/**
 * Ordered, append-only schema migrations. Never edit a shipped migration;
 * add a new one instead.
 */
export interface Migration {
  version: number
  name: string
  sql: string
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'foundation',
    sql: `
      CREATE TABLE settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE provider_configs (
        id               TEXT PRIMARY KEY,
        kind             TEXT NOT NULL,
        name             TEXT NOT NULL,
        base_url         TEXT NOT NULL,
        enabled          INTEGER NOT NULL DEFAULT 1,
        timeout_ms       INTEGER NOT NULL,
        default_model    TEXT,
        params           TEXT NOT NULL DEFAULT '{}',
        status           TEXT NOT NULL DEFAULT 'unknown',
        status_message   TEXT,
        last_checked_at  INTEGER,
        network_locality TEXT NOT NULL DEFAULT 'unknown',
        sort_order       INTEGER NOT NULL DEFAULT 0,
        created_at       INTEGER NOT NULL,
        updated_at       INTEGER NOT NULL
      );

      -- Credentials are encrypted with the OS keystore (Electron safeStorage:
      -- DPAPI on Windows, Keychain on macOS, libsecret/kwallet on Linux).
      CREATE TABLE credentials (
        config_id  TEXT PRIMARY KEY REFERENCES provider_configs(id) ON DELETE CASCADE,
        ciphertext BLOB NOT NULL,
        backend    TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE provider_models (
        config_id  TEXT NOT NULL REFERENCES provider_configs(id) ON DELETE CASCADE,
        model_id   TEXT NOT NULL,
        data       TEXT NOT NULL,
        fetched_at INTEGER NOT NULL,
        PRIMARY KEY (config_id, model_id)
      );

      CREATE TABLE activity_log (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        ts        INTEGER NOT NULL,
        kind      TEXT NOT NULL,
        config_id TEXT,
        ok        INTEGER NOT NULL,
        message   TEXT NOT NULL
      );
      CREATE INDEX idx_activity_ts ON activity_log(ts DESC);
    `
  },
  {
    version: 2,
    name: 'phase2_models_chat_prompts_memory',
    sql: `
      CREATE TABLE prompts (
        id          TEXT PRIMARY KEY,
        title       TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        category    TEXT NOT NULL DEFAULT 'custom',
        content     TEXT NOT NULL,
        is_builtin  INTEGER NOT NULL DEFAULT 0,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
      );

      CREATE TABLE model_preferences (
        config_id               TEXT NOT NULL REFERENCES provider_configs(id) ON DELETE CASCADE,
        model_id                TEXT NOT NULL,
        favorite                INTEGER NOT NULL DEFAULT 0,
        system_prompt_id        TEXT REFERENCES prompts(id) ON DELETE SET NULL,
        capability_overrides    TEXT NOT NULL DEFAULT '{}',
        context_window_override INTEGER,
        updated_at              INTEGER NOT NULL,
        PRIMARY KEY (config_id, model_id)
      );

      -- User-controlled long-term application memory, kept strictly separate from conversation history.
      CREATE TABLE memory_items (
        id         TEXT PRIMARY KEY,
        key        TEXT NOT NULL,
        content    TEXT NOT NULL,
        enabled    INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE conversation_folders (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE conversations (
        id            TEXT PRIMARY KEY,
        title         TEXT NOT NULL,
        folder_id     TEXT REFERENCES conversation_folders(id) ON DELETE SET NULL,
        pinned        INTEGER NOT NULL DEFAULT 0,
        archived      INTEGER NOT NULL DEFAULT 0,
        config_id     TEXT REFERENCES provider_configs(id) ON DELETE SET NULL,
        model_id      TEXT,
        system_prompt TEXT NOT NULL DEFAULT '',
        params        TEXT NOT NULL DEFAULT '{}',
        created_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL
      );
      CREATE INDEX idx_conversations_updated ON conversations(pinned DESC, updated_at DESC);

      CREATE TABLE messages (
        id                 TEXT PRIMARY KEY,
        conversation_id    TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        seq                INTEGER NOT NULL,
        role               TEXT NOT NULL,
        content            TEXT NOT NULL DEFAULT '',
        config_id          TEXT,
        provider_kind      TEXT,
        provider_name      TEXT,
        locality           TEXT,
        model_id           TEXT,
        status             TEXT NOT NULL DEFAULT 'complete',
        error_message      TEXT,
        input_tokens       INTEGER,
        output_tokens      INTEGER,
        estimated_cost_usd REAL,
        latency_ms         INTEGER,
        first_token_ms     INTEGER,
        finish_reason      TEXT,
        params             TEXT NOT NULL DEFAULT '{}',
        created_at         INTEGER NOT NULL
      );
      CREATE INDEX idx_messages_conv_seq ON messages(conversation_id, seq);

      CREATE TABLE message_attachments (
        id         TEXT PRIMARY KEY,
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        name       TEXT NOT NULL,
        mime_type  TEXT NOT NULL,
        kind       TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        data       TEXT NOT NULL
      );
      CREATE INDEX idx_attachments_msg ON message_attachments(message_id);

      -- Seed built-in starter prompt templates for programming, research, writing and analysis.
      INSERT INTO prompts (id, title, description, category, content, is_builtin, created_at, updated_at) VALUES
        ('builtin-prog-architect', 'Senior Software Engineer', 'Production-grade implementation and code review in {{language}}.', 'programming',
         'You are a principal software engineer specializing in {{language}}. Write modular, strongly typed, production-ready code. Point out edge cases, security implications, and complexity trade-offs concisely.', 1, 1735689600000, 1735689600000),
        ('builtin-prog-debugger', 'Root-Cause Debugger', 'Systematic diagnosis of bugs, stack traces and regressions.', 'programming',
         'Analyze the defect systematically: 1) identify the root cause rather than symptoms, 2) explain why it happens, 3) provide a minimal, safe fix for {{component}}, and 4) suggest a regression test.', 1, 1735689600000, 1735689600000),
        ('builtin-research-synthesis', 'Evidence-Based Researcher', 'Deep synthesis of a topic with explicit uncertainty markers.', 'research',
         'Research and synthesize {{topic}} rigorously. Separate established facts from hypotheses, state uncertainties explicitly, never fabricate citations, and organize findings for {{audience}}.', 1, 1735689600000, 1735689600000),
        ('builtin-writing-editor', 'Technical & Executive Editor', 'Clear, direct prose tailored to tone and audience.', 'writing',
         'Act as a sharp editor. Refine or draft text in a {{tone}} tone for {{audience}}. Remove filler, tighten sentence structure, and preserve exact technical accuracy.', 1, 1735689600000, 1735689600000),
        ('builtin-analysis-structured', 'Structured Decision Analyst', 'Trade-off matrix, risks, assumptions and recommendation.', 'analysis',
         'Evaluate {{decision}} using a structured framework: key assumptions, option trade-offs, failure modes, security/cost considerations, and a clear recommendation.', 1, 1735689600000, 1735689600000);
    `
  },
  {
    version: 3,
    name: 'phase3_comparison_and_router',
    sql: `
      ALTER TABLE messages ADD COLUMN routing_explanation TEXT;

      CREATE TABLE routing_rules (
        id                 TEXT PRIMARY KEY,
        name               TEXT NOT NULL,
        enabled            INTEGER NOT NULL DEFAULT 1,
        priority           INTEGER NOT NULL DEFAULT 100,
        task_category      TEXT,
        keyword_pattern    TEXT,
        min_context_tokens INTEGER,
        require_vision     INTEGER NOT NULL DEFAULT 0,
        target_locality    TEXT,
        target_config_id   TEXT REFERENCES provider_configs(id) ON DELETE SET NULL,
        target_model_id    TEXT,
        created_at         INTEGER NOT NULL,
        updated_at         INTEGER NOT NULL
      );
      CREATE INDEX idx_routing_rules_prio ON routing_rules(priority ASC, created_at ASC);

      CREATE TABLE comparison_runs (
        id                  TEXT PRIMARY KEY,
        prompt              TEXT NOT NULL,
        system_prompt       TEXT NOT NULL DEFAULT '',
        attachments         TEXT NOT NULL DEFAULT '[]',
        params              TEXT NOT NULL DEFAULT '{}',
        preferred_result_id TEXT,
        created_at          INTEGER NOT NULL
      );
      CREATE INDEX idx_comparison_runs_ts ON comparison_runs(created_at DESC);

      CREATE TABLE comparison_results (
        id                 TEXT PRIMARY KEY,
        run_id             TEXT NOT NULL REFERENCES comparison_runs(id) ON DELETE CASCADE,
        config_id          TEXT NOT NULL,
        provider_kind      TEXT NOT NULL,
        provider_name      TEXT NOT NULL,
        locality           TEXT NOT NULL,
        model_id           TEXT NOT NULL,
        content            TEXT NOT NULL DEFAULT '',
        status             TEXT NOT NULL DEFAULT 'streaming',
        error_message      TEXT,
        input_tokens       INTEGER,
        output_tokens      INTEGER,
        estimated_cost_usd REAL,
        latency_ms         INTEGER,
        first_token_ms     INTEGER,
        finish_reason      TEXT,
        created_at         INTEGER NOT NULL
      );
      CREATE INDEX idx_comparison_results_run ON comparison_results(run_id);
    `
  }
]

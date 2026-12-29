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
  },
  {
    version: 4,
    name: 'phase4_model_visibility',
    sql: `
      -- NULL = follow provider default (e.g. OpenRouter freeModelsOnly), 1 = hidden, 0 = shown
      ALTER TABLE model_preferences ADD COLUMN hidden INTEGER;
    `
  },
  {
    version: 5,
    name: 'phase4_agents_voice_screen_computer',
    sql: `
      CREATE TABLE agents (
        id                   TEXT PRIMARY KEY,
        name                 TEXT NOT NULL,
        description          TEXT NOT NULL DEFAULT '',
        role_prompt          TEXT NOT NULL DEFAULT '',
        config_id            TEXT,
        model_id             TEXT,
        workspace_folders    TEXT NOT NULL DEFAULT '[]',
        enabled_tools        TEXT NOT NULL DEFAULT '[]',
        approval_mode        TEXT NOT NULL DEFAULT 'confirm-sensitive',
        max_steps            INTEGER NOT NULL DEFAULT 8,
        voice_auto_speak     INTEGER NOT NULL DEFAULT 1,
        screen_watch_enabled INTEGER NOT NULL DEFAULT 0,
        screen_source_id     TEXT,
        created_at           INTEGER NOT NULL,
        updated_at           INTEGER NOT NULL
      );

      CREATE TABLE agent_runs (
        id         TEXT PRIMARY KEY,
        agent_id   TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        title      TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_agent_runs_agent ON agent_runs(agent_id, updated_at DESC);

      CREATE TABLE agent_turns (
        id              TEXT PRIMARY KEY,
        run_id          TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
        seq             INTEGER NOT NULL,
        role            TEXT NOT NULL,
        content         TEXT NOT NULL DEFAULT '',
        screenshot_data TEXT,
        tool_traces     TEXT NOT NULL DEFAULT '[]',
        provider_name   TEXT,
        model_id        TEXT,
        locality        TEXT,
        status          TEXT NOT NULL DEFAULT 'complete',
        error_message   TEXT,
        latency_ms      INTEGER,
        created_at      INTEGER NOT NULL
      );
      CREATE INDEX idx_agent_turns_run ON agent_turns(run_id, seq ASC);

      INSERT INTO agents (
        id, name, description, role_prompt, config_id, model_id,
        workspace_folders, enabled_tools, approval_mode, max_steps,
        voice_auto_speak, screen_watch_enabled, screen_source_id, created_at, updated_at
      ) VALUES
        (
          'builtin-agent-coder',
          'Codebase Engineer',
          'Attach local project folders to inspect, search, refactor, write code, and run verified build/test commands.',
          'You are an expert software engineer working inside the user''s attached workspace folders. Inspect files before editing, make clean minimal changes, explain what you changed concisely, and verify when appropriate.',
          'auto',
          'auto',
          '[]',
          '["list_workspace_files","search_workspace_code","read_workspace_file","write_workspace_file","run_workspace_command","calculator","analyze_structured_data"]',
          'confirm-sensitive',
          10,
          0,
          0,
          NULL,
          1735689600000,
          1735689600000
        ),
        (
          'builtin-agent-computer',
          'Live Voice + Screen Co-Pilot',
          'Watches your screen, listens and speaks via voice, opens apps/URLs, interacts with desktop UI, and edits code folders.',
          'You are a real-time multimodal desktop co-pilot. You can see the user''s screen when Screen Watch is active or by calling capture_screen, open applications or URLs, focus windows, move/click the mouse, type keyboard shortcuts, and help with code in attached folders. Keep spoken replies natural, concise, and clear.',
          'auto',
          'auto',
          '[]',
          '["capture_screen","open_application_or_url","list_open_windows","focus_window","computer_mouse_action","computer_keyboard_action","clipboard_action","list_workspace_files","search_workspace_code","read_workspace_file","write_workspace_file","calculator"]',
          'confirm-sensitive',
          10,
          1,
          1,
          NULL,
          1735689600000,
          1735689600000
        ),
        (
          'builtin-agent-analyst',
          'Data & Research Analyst',
          'Analyzes CSV/JSON datasets, performs exact calculations, inspects workspace files, and fetches public web endpoints.',
          'You are a rigorous analytical agent. Use calculator and analyze_structured_data for exact numerical results rather than mental math, and cite every file or URL you inspect.',
          'auto',
          'auto',
          '[]',
          '["calculator","analyze_structured_data","http_fetch","list_workspace_files","read_workspace_file"]',
          'confirm-sensitive',
          8,
          0,
          0,
          NULL,
          1735689600000,
          1735689600000
        );
    `
  },
  {
    version: 6,
    name: 'phase4_compaction_filemap_escalation',
    sql: `
      ALTER TABLE conversations ADD COLUMN compacted_summary TEXT;
      ALTER TABLE conversations ADD COLUMN compacted_up_to_seq INTEGER;
      ALTER TABLE conversations ADD COLUMN compacted_at INTEGER;

      ALTER TABLE agent_runs ADD COLUMN compacted_summary TEXT;
      ALTER TABLE agent_runs ADD COLUMN compacted_up_to_seq INTEGER;
      ALTER TABLE agent_runs ADD COLUMN compacted_at INTEGER;

      ALTER TABLE agents ADD COLUMN use_free_file_map INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE agents ADD COLUMN prompt_cloud_escalation INTEGER NOT NULL DEFAULT 1;

      CREATE TABLE workspace_file_index (
        folder_path      TEXT NOT NULL,
        rel_path         TEXT NOT NULL,
        mtime_ms         INTEGER NOT NULL,
        size_bytes       INTEGER NOT NULL,
        purpose          TEXT NOT NULL,
        indexed_by_model TEXT NOT NULL,
        updated_at       INTEGER NOT NULL,
        PRIMARY KEY (folder_path, rel_path)
      );
      CREATE INDEX idx_workspace_file_index_folder ON workspace_file_index(folder_path);
    `
  },
  {
    version: 7,
    name: 'phase4_universal_cross_model_memory',
    sql: `
      ALTER TABLE memory_items ADD COLUMN category TEXT NOT NULL DEFAULT 'general';
      ALTER TABLE memory_items ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE memory_items ADD COLUMN pinned INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE memory_items ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';

      UPDATE agents
      SET enabled_tools = REPLACE(enabled_tools, ']', ',"memory_recall","memory_save"]')
      WHERE id IN ('builtin-agent-coder', 'builtin-agent-computer', 'builtin-agent-analyst')
        AND enabled_tools NOT LIKE '%memory_recall%';
    `
  },
  {
    version: 8,
    name: 'phase4_cost_ledger_and_agent_tokens',
    sql: `
      ALTER TABLE agent_turns ADD COLUMN input_tokens INTEGER;
      ALTER TABLE agent_turns ADD COLUMN output_tokens INTEGER;
      ALTER TABLE agent_turns ADD COLUMN estimated_cost_usd REAL;

      CREATE TABLE usage_ledger (
        id                 TEXT PRIMARY KEY,
        ts                 INTEGER NOT NULL,
        config_id          TEXT,
        provider_kind      TEXT NOT NULL,
        provider_name      TEXT NOT NULL,
        locality           TEXT NOT NULL,
        model_id           TEXT NOT NULL,
        activity_kind      TEXT NOT NULL,
        input_tokens       INTEGER NOT NULL,
        output_tokens      INTEGER NOT NULL,
        estimated_cost_usd REAL,
        latency_ms         INTEGER,
        ok                 INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX idx_usage_ledger_ts ON usage_ledger(ts DESC);
      CREATE INDEX idx_usage_ledger_config ON usage_ledger(config_id);
    `
  },
  {
    version: 9,
    name: 'phase4_session_isolated_folders_filemap_screenwatch',
    sql: `
      ALTER TABLE conversations ADD COLUMN workspace_folders TEXT NOT NULL DEFAULT '[]';

      ALTER TABLE agent_runs ADD COLUMN workspace_folders TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE agent_runs ADD COLUMN screen_watch_enabled INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE agent_runs ADD COLUMN screen_source_id TEXT;

      UPDATE agent_runs
      SET workspace_folders = COALESCE((SELECT a.workspace_folders FROM agents a WHERE a.id = agent_runs.agent_id), '[]'),
          screen_watch_enabled = COALESCE((SELECT a.screen_watch_enabled FROM agents a WHERE a.id = agent_runs.agent_id), 0),
          screen_source_id = (SELECT a.screen_source_id FROM agents a WHERE a.id = agent_runs.agent_id);

      UPDATE agents
      SET workspace_folders = '[]',
          screen_watch_enabled = 0,
          screen_source_id = NULL;

      DROP TABLE IF EXISTS workspace_file_index;
      CREATE TABLE workspace_file_index (
        scope_type       TEXT NOT NULL,
        scope_id         TEXT NOT NULL,
        folder_path      TEXT NOT NULL,
        rel_path         TEXT NOT NULL,
        mtime_ms         INTEGER NOT NULL,
        size_bytes       INTEGER NOT NULL,
        purpose          TEXT NOT NULL,
        indexed_by_model TEXT NOT NULL,
        updated_at       INTEGER NOT NULL,
        PRIMARY KEY (scope_type, scope_id, folder_path, rel_path)
      );
      CREATE INDEX idx_workspace_file_index_scope ON workspace_file_index(scope_type, scope_id);
    `
  },
  {
    version: 10,
    name: 'phase4_kokoro_auto_tts_and_font_size',
    sql: `
      UPDATE settings
      SET value = '"auto"'
      WHERE key = 'ttsVoiceId' AND value = '"neural:en-US-AvaMultilingualNeural"';
    `
  },
  {
    version: 11,
    name: 'phase5_documents_uploaded_and_modified_hub',
    sql: `
      CREATE TABLE user_documents (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        mime_type  TEXT NOT NULL,
        kind       TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        data       TEXT NOT NULL,
        notes      TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_user_documents_updated ON user_documents(updated_at DESC);
    `
  },
  {
    version: 12,
    name: 'phase4_agents_continue_until_done',
    sql: `
      ALTER TABLE agents ADD COLUMN continue_until_done INTEGER NOT NULL DEFAULT 1;
    `
  },
  {
    version: 13,
    name: 'phase6_mcp_servers_and_agent_documents_access',
    sql: `
      CREATE TABLE mcp_servers (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        transport  TEXT NOT NULL DEFAULT 'stdio',
        command    TEXT NOT NULL DEFAULT '',
        args       TEXT NOT NULL DEFAULT '[]',
        env        TEXT NOT NULL DEFAULT '{}',
        url        TEXT NOT NULL DEFAULT '',
        headers    TEXT NOT NULL DEFAULT '{}',
        enabled    INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      UPDATE memory_items
      SET pinned = 0
      WHERE source = 'agent' AND category = 'project';

      UPDATE agents
      SET enabled_tools = REPLACE(
        enabled_tools,
        ']',
        ',"list_documents","read_document","save_document"]'
      )
      WHERE enabled_tools != '[]'
        AND enabled_tools NOT LIKE '%"list_documents"%';
    `
  },
  {
    version: 14,
    name: 'phase6_default_parallel_search_mcp',
    sql: `
      INSERT INTO mcp_servers (
        id, name, transport, command, args, env, url, headers, enabled, created_at, updated_at
      )
      SELECT
        '3f6c8d52-91b4-4a2e-8e77-50a11e7d9f01',
        'Parallel Search MCP',
        'http',
        '',
        '[]',
        '{}',
        'https://search.parallel.ai/mcp',
        '{}',
        1,
        1735000000000,
        1735000000000
      WHERE NOT EXISTS (
        SELECT 1 FROM mcp_servers
        WHERE LOWER(TRIM(url)) = 'https://search.parallel.ai/mcp'
           OR LOWER(TRIM(name)) = 'parallel search mcp'
      );
    `
  },
  {
    version: 15,
    name: 'phase6_isolate_agent_memories_from_normal_chat',
    sql: `
      UPDATE memory_items
      SET pinned = 0
      WHERE source = 'agent';
    `
  }
]

/**
 * So many steps a CinderTrack has to know to work with a file of this shape. After an update that does not hold the one before it opens the file
 * again, with all that came meanwhile. So a step only adds: a table, a column that may be left out, an index that forbids nothing. What nobody
 * uses any more goes one release later. Only a step that cannot be so raises this number to its own, and then there is no way back without a loss. [test]
 */
export const readableFrom = 27;

/**
 * The shape of the file, step by step; `user_version` counts the steps a file has been through. A step that has been out is never
 * changed: what comes later is a new step at the end.
 *
 * REAL is any number (`z.number()`, also every time in milliseconds), INTEGER a whole one or yes and no. Columns that hold JSON are
 * marked as `json` where their table is read.
 */
export const steps: readonly string[] = [
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE,
    missing INTEGER NOT NULL DEFAULT 0
  ) STRICT;

  CREATE TABLE chats (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects (id),
    parent_chat_id TEXT REFERENCES chats (id),
    title TEXT NOT NULL,
    adapter TEXT NOT NULL,
    options TEXT NOT NULL,
    folder TEXT NOT NULL,
    branch TEXT,
    -- For one with a worktree of its own: the branch the person's checkout was on when that was made.
    cut_from TEXT,
    state TEXT NOT NULL DEFAULT 'resting',
    doing TEXT,
    since REAL,
    background TEXT NOT NULL DEFAULT '[]',
    warm_until REAL,
    context TEXT,
    queue_held INTEGER NOT NULL DEFAULT 0,
    unread INTEGER NOT NULL DEFAULT 0,
    pinned INTEGER NOT NULL DEFAULT 0,
    sleeps_until REAL,
    archived_at REAL,
    created_at REAL NOT NULL,
    changed_at REAL NOT NULL,
    -- What the agent told about itself.
    agent_session TEXT,
    model TEXT,
    limits TEXT,
    native_goal TEXT,
    -- What was fixed when it began, and where in which session of the agent the next runner takes it up; NULL: at its end.
    start TEXT,
    resume_from TEXT,
    -- When a chat that a limit stopped goes on by itself, and how often in a row it has.
    goes_on_at REAL,
    goes_on_tries INTEGER NOT NULL DEFAULT 0,
    -- Where its rows stand, and how far into which runner's file they reach.
    epoch INTEGER NOT NULL DEFAULT 0,
    seq INTEGER NOT NULL DEFAULT 0,
    turn_id TEXT,
    run_id TEXT,
    runner_seq INTEGER NOT NULL DEFAULT 0,
    -- That runner is gone and all it wrote is in the rows: only its folder may still be there.
    run_over INTEGER NOT NULL DEFAULT 1,
    -- The runner that lives was started with options that hold no more.
    run_stale INTEGER NOT NULL DEFAULT 0
  ) STRICT;

  -- "id" is what "texts" knows a row by; without a name of its own a rowid may change when the file is compacted.
  CREATE TABLE items (
    id INTEGER PRIMARY KEY,
    chat_id TEXT NOT NULL REFERENCES chats (id),
    epoch INTEGER NOT NULL,
    item_id TEXT NOT NULL,
    first_seq INTEGER NOT NULL,
    last_seq INTEGER NOT NULL,
    at REAL NOT NULL,
    turn_id TEXT,
    parent TEXT,
    kind TEXT NOT NULL,
    body TEXT NOT NULL,
    -- A turn or an act that runs, a question without an answer, words that are not in "texts" yet.
    open INTEGER NOT NULL,
    UNIQUE (chat_id, epoch, item_id)
  ) STRICT;
  CREATE INDEX items_by_change ON items (chat_id, epoch, last_seq);
  CREATE INDEX items_by_place ON items (chat_id, epoch, first_seq);
  CREATE INDEX items_open ON items (chat_id, epoch, kind, item_id) WHERE open = 1;
  CREATE INDEX turns_by_end ON items (json_extract(body, '$.endedAt')) WHERE kind = 'turn';

  CREATE VIRTUAL TABLE texts USING fts5 (text, content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2');

  CREATE TABLE outbox (
    chat_id TEXT NOT NULL REFERENCES chats (id),
    id TEXT NOT NULL,
    place INTEGER NOT NULL,
    -- The type of the command for the runner. For "send" and "steer" the message is that of a person, for others what the command says.
    how TEXT NOT NULL,
    message TEXT NOT NULL,
    state TEXT NOT NULL,
    -- How often it came back: a runner carries out one id once.
    tries INTEGER NOT NULL DEFAULT 0,
    -- Where the rows stood when it was given to the runner.
    given_seq INTEGER,
    -- It was on its way when somebody pressed Stop.
    recalled INTEGER NOT NULL DEFAULT 0,
    at REAL NOT NULL,
    PRIMARY KEY (chat_id, id)
  ) STRICT;
  CREATE INDEX outbox_by_place ON outbox (chat_id, state, place);

  CREATE TABLE asks (
    chat_id TEXT NOT NULL REFERENCES chats (id),
    ask_id TEXT NOT NULL,
    ask TEXT NOT NULL,
    state TEXT NOT NULL,
    answer TEXT,
    answered_by TEXT,
    asked_at REAL NOT NULL,
    answered_at REAL,
    -- The agent needs nothing more: it has the answer, or no longer waits for one.
    delivered INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (chat_id, ask_id)
  ) STRICT;
  CREATE INDEX asks_open ON asks (chat_id, asked_at) WHERE delivered = 0;

  CREATE TABLE settings (
    scope TEXT NOT NULL,
    name TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (scope, name)
  ) STRICT;

  CREATE TABLE devices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at REAL NOT NULL,
    seen_at REAL NOT NULL
  ) STRICT;

  CREATE TABLE push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    device_id TEXT NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
    keys TEXT NOT NULL,
    at REAL NOT NULL
  ) STRICT;
  CREATE INDEX push_subscriptions_by_device ON push_subscriptions (device_id);

  CREATE TABLE plan_readings (
    adapter TEXT NOT NULL,
    meter TEXT NOT NULL,
    at REAL NOT NULL,
    share REAL NOT NULL,
    resets_at REAL,
    blocked INTEGER NOT NULL,
    PRIMARY KEY (adapter, meter, at)
  ) STRICT;

  CREATE TABLE goals (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects (id),
    lead_chat_id TEXT NOT NULL REFERENCES chats (id),
    title TEXT NOT NULL,
    wish TEXT NOT NULL,
    state TEXT NOT NULL,
    round INTEGER NOT NULL,
    question TEXT,
    cap_share REAL,
    used_share REAL,
    land TEXT NOT NULL,
    folder TEXT NOT NULL,
    branch TEXT,
    base TEXT,
    -- The branch it was cut from, or worked on.
    cut_from TEXT,
    created_at REAL NOT NULL,
    changed_at REAL NOT NULL,
    ended_at REAL
  ) STRICT;

  CREATE TABLE goal_chats (
    goal_id TEXT NOT NULL REFERENCES goals (id),
    chat_id TEXT NOT NULL REFERENCES chats (id),
    round INTEGER NOT NULL,
    role TEXT NOT NULL,
    PRIMARY KEY (goal_id, chat_id, round)
  ) STRICT;
  CREATE INDEX goal_chats_by_chat ON goal_chats (chat_id);

  CREATE TABLE proofs (
    id TEXT PRIMARY KEY,
    goal_id TEXT NOT NULL REFERENCES goals (id),
    round INTEGER NOT NULL,
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    ok INTEGER NOT NULL,
    old INTEGER NOT NULL,
    command TEXT,
    value TEXT,
    target TEXT,
    found REAL,
    fixed REAL,
    chat_id TEXT REFERENCES chats (id),
    at REAL NOT NULL
  ) STRICT;
  CREATE INDEX proofs_by_goal ON proofs (goal_id, at);

  CREATE TABLE drafts (
    chat_id TEXT PRIMARY KEY REFERENCES chats (id),
    text TEXT NOT NULL,
    files TEXT NOT NULL,
    at REAL NOT NULL
  ) STRICT;
  `,
  // Chats begun in the agents' own programs, and which sessions of the agents are chats of ours: also those a chat had before it was taken back.
  `
  CREATE TABLE outside_chats (
    adapter TEXT NOT NULL,
    agent_session TEXT NOT NULL,
    folder TEXT NOT NULL,
    title TEXT,
    named INTEGER NOT NULL,
    own_title TEXT,
    file TEXT NOT NULL,
    size REAL NOT NULL,
    read_to REAL,
    created_at REAL NOT NULL,
    changed_at REAL NOT NULL,
    PRIMARY KEY (adapter, agent_session)
  ) STRICT;

  CREATE TABLE own_sessions (
    adapter TEXT NOT NULL,
    agent_session TEXT NOT NULL,
    chat_id TEXT NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
    PRIMARY KEY (adapter, agent_session)
  ) STRICT;
  INSERT OR IGNORE INTO own_sessions SELECT adapter, agent_session, id FROM chats WHERE agent_session IS NOT NULL;
  CREATE TRIGGER own_session_of_new AFTER INSERT ON chats WHEN NEW.agent_session IS NOT NULL
  BEGIN
    INSERT OR IGNORE INTO own_sessions VALUES (NEW.adapter, NEW.agent_session, NEW.id);
  END;
  CREATE TRIGGER own_session_told AFTER UPDATE OF agent_session ON chats WHEN NEW.agent_session IS NOT NULL
  BEGIN
    INSERT OR IGNORE INTO own_sessions VALUES (NEW.adapter, NEW.agent_session, NEW.id);
  END
  `,
  `
  CREATE TABLE surfaces (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects (id),
    -- The chat it was made in, none for one that was opened from the project.
    chat_id TEXT REFERENCES chats (id),
    goal_id TEXT REFERENCES goals (id),
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    version INTEGER NOT NULL,
    made_by TEXT NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    saved_as TEXT,
    created_at REAL NOT NULL,
    changed_at REAL NOT NULL,
    closed_at REAL
  ) STRICT;
  CREATE INDEX surfaces_by_chat ON surfaces (chat_id);

  CREATE TABLE surface_versions (
    surface_id TEXT NOT NULL REFERENCES surfaces (id),
    version INTEGER NOT NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    body TEXT NOT NULL,
    made_by TEXT NOT NULL,
    -- None when a person brought an older one back.
    by_chat TEXT REFERENCES chats (id),
    at REAL NOT NULL,
    PRIMARY KEY (surface_id, version)
  ) STRICT;

  CREATE TABLE surface_data (
    surface_id TEXT PRIMARY KEY REFERENCES surfaces (id),
    data TEXT NOT NULL,
    -- JSON pointers to what a person typed.
    filled TEXT NOT NULL,
    at REAL NOT NULL
  ) STRICT;

  CREATE TABLE surface_bindings (
    surface_id TEXT NOT NULL REFERENCES surfaces (id),
    id TEXT NOT NULL,
    place INTEGER NOT NULL,
    label TEXT NOT NULL,
    does TEXT NOT NULL,
    path TEXT,
    state TEXT NOT NULL,
    agreed_at REAL,
    ran TEXT,
    PRIMARY KEY (surface_id, id)
  ) STRICT;

  -- What a person did on one, until its agent knows.
  CREATE TABLE surface_deeds (
    id INTEGER PRIMARY KEY,
    surface_id TEXT NOT NULL REFERENCES surfaces (id),
    chat_id TEXT NOT NULL REFERENCES chats (id),
    deed TEXT NOT NULL,
    at REAL NOT NULL
  ) STRICT;
  `,
  // Work that begins by itself, and what was used and landed on each day.
  `
  -- When the round that runs began, for its cap; NULL: with the goal.
  ALTER TABLE goals ADD COLUMN round_at REAL;

  CREATE TABLE schedules (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects (id),
    name TEXT NOT NULL,
    prompt TEXT NOT NULL,
    adapter TEXT NOT NULL,
    options TEXT,
    begins TEXT NOT NULL,
    zone TEXT NOT NULL,
    opens TEXT NOT NULL,
    own_folder INTEGER NOT NULL,
    quiet INTEGER NOT NULL,
    check_first TEXT,
    late_minutes INTEGER,
    cap REAL,
    until TEXT NOT NULL,
    is_on INTEGER NOT NULL,
    paused TEXT,
    next_at REAL,
    -- Runs before this do not count for what ends or pauses it.
    counts_from REAL NOT NULL,
    -- The key of one that is called from outside.
    secret TEXT,
    -- What of GitHub was seen; NULL: the first look is still to come.
    marks TEXT,
    trouble TEXT,
    refusals TEXT NOT NULL,
    -- All its runs that began and what they cost, also those that are not kept any more.
    total TEXT NOT NULL,
    proposal TEXT,
    created_at REAL NOT NULL,
    changed_at REAL NOT NULL
  ) STRICT;
  CREATE INDEX schedules_by_time ON schedules (next_at) WHERE is_on = 1;

  CREATE TABLE schedule_runs (
    id TEXT PRIMARY KEY,
    schedule_id TEXT NOT NULL REFERENCES schedules (id) ON DELETE CASCADE,
    why TEXT NOT NULL,
    due_at REAL NOT NULL,
    state TEXT NOT NULL,
    how TEXT,
    note TEXT,
    event TEXT,
    -- The sender's own number of the call.
    call_number TEXT,
    -- The worktree made for it, before there is a chat.
    place TEXT,
    chat_id TEXT REFERENCES chats (id),
    message_id TEXT,
    goal_id TEXT REFERENCES goals (id),
    goal_round INTEGER,
    was_unread INTEGER NOT NULL DEFAULT 0,
    refused INTEGER NOT NULL DEFAULT 0,
    changed INTEGER,
    used_share REAL,
    used_tokens REAL NOT NULL DEFAULT 0,
    began_at REAL,
    ended_at REAL,
    UNIQUE (schedule_id, call_number)
  ) STRICT;
  CREATE INDEX schedule_runs_by_time ON schedule_runs (schedule_id, due_at);
  CREATE INDEX schedule_runs_open ON schedule_runs (state) WHERE state <> 'over';

  -- Turns that are over, added up. A day is one of the person's.
  CREATE TABLE used_days (
    day TEXT NOT NULL,
    chat_id TEXT NOT NULL REFERENCES chats (id),
    -- Empty: none, or not known.
    goal_id TEXT NOT NULL,
    model TEXT NOT NULL,
    turns INTEGER NOT NULL,
    time REAL NOT NULL,
    input REAL NOT NULL,
    cache_read REAL NOT NULL,
    cache_written REAL NOT NULL,
    output REAL NOT NULL,
    -- Turns that found their context in the provider's cache, those that came too late for it, and the tokens these wrote once more.
    warm INTEGER NOT NULL,
    cold INTEGER NOT NULL,
    lost REAL NOT NULL,
    PRIMARY KEY (day, chat_id, goal_id, model)
  ) STRICT, WITHOUT ROWID;
  -- How far each chat is added up, and how its last turn left it.
  CREATE TABLE counted (
    chat_id TEXT PRIMARY KEY REFERENCES chats (id),
    seq INTEGER NOT NULL,
    model TEXT NOT NULL,
    context REAL,
    warm_until REAL
  ) STRICT;
  CREATE TABLE landed_rounds (
    goal_id TEXT NOT NULL REFERENCES goals (id),
    round INTEGER NOT NULL,
    day TEXT NOT NULL,
    at REAL NOT NULL,
    commits INTEGER NOT NULL,
    files INTEGER NOT NULL,
    added INTEGER NOT NULL,
    removed INTEGER NOT NULL,
    PRIMARY KEY (goal_id, round)
  ) STRICT;
  CREATE INDEX landed_by_day ON landed_rounds (day);
  `,
  // Chats that agents began for a task of their own.
  `
  CREATE TABLE helpers (
    -- That of its chat.
    id TEXT PRIMARY KEY REFERENCES chats (id),
    parent_chat_id TEXT NOT NULL REFERENCES chats (id),
    goal_id TEXT REFERENCES goals (id),
    name TEXT NOT NULL,
    role TEXT,
    own_folder INTEGER NOT NULL,
    task TEXT NOT NULL,
    -- The call that asked for its present run and the turn that made it, none for one a person asked for. An agent that was cut off asks once more.
    asked TEXT NOT NULL,
    asked_in TEXT,
    run INTEGER NOT NULL,
    state TEXT NOT NULL,
    how TEXT,
    asks TEXT,
    -- Somebody pressed Stop: that end is no news.
    stopping INTEGER NOT NULL DEFAULT 0,
    made TEXT,
    asked_at REAL NOT NULL,
    began_at REAL,
    began_seq INTEGER,
    ended_at REAL
  ) STRICT;
  CREATE INDEX helpers_by_parent ON helpers (parent_chat_id);
  CREATE INDEX helpers_open ON helpers (state, asked_at) WHERE state <> 'ended';

  -- What a parent has to hear of its helpers, each once. "handed": it was given to a call that waited, and nothing shows yet that it got there.
  CREATE TABLE helper_news (
    id TEXT PRIMARY KEY,
    helper_id TEXT NOT NULL REFERENCES helpers (id),
    kind TEXT NOT NULL,
    body TEXT NOT NULL,
    told TEXT NOT NULL DEFAULT 'no',
    handed_seq INTEGER,
    at REAL NOT NULL
  ) STRICT;
  CREATE INDEX helper_news_by_helper ON helper_news (helper_id);
  CREATE INDEX helper_news_open ON helper_news (helper_id) WHERE told IN ('no', 'handed');
  `,
  // What a person deleted. The ids of chats and surfaces, so that an order that comes late makes none of them anew and their files go although a core
  // ended in between; and the agents' names of the conversations, so that they do not come back as chats begun elsewhere.
  `
  CREATE TABLE deleted (
    id TEXT PRIMARY KEY,
    at REAL NOT NULL,
    files_gone INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX deleted_with_files ON deleted (id) WHERE files_gone = 0;

  CREATE TABLE forgotten_sessions (
    adapter TEXT NOT NULL,
    agent_session TEXT NOT NULL,
    at REAL NOT NULL,
    PRIMARY KEY (adapter, agent_session)
  ) STRICT;

  CREATE INDEX chats_by_parent ON chats (parent_chat_id) WHERE parent_chat_id IS NOT NULL;
  `,
  // Programs outside: their keys, the goals they asked for, and what they were told of them.
  `
  CREATE TABLE api_keys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    projects TEXT NOT NULL,
    repositories TEXT NOT NULL,
    budget REAL,
    wait_minutes REAL NOT NULL,
    free INTEGER NOT NULL,
    ends_at REAL,
    created_at REAL NOT NULL,
    used_at REAL
  ) STRICT;

  -- "id" is that of the goal, which may not be there yet. A key that was taken back leaves its rows.
  CREATE TABLE api_goals (
    id TEXT PRIMARY KEY,
    key_id TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    repeat_key TEXT,
    wanted TEXT NOT NULL,
    state TEXT NOT NULL,
    why TEXT,
    cap REAL,
    said TEXT,
    at REAL NOT NULL,
    UNIQUE (key_id, repeat_key)
  ) STRICT;

  CREATE TABLE api_events (
    goal_id TEXT NOT NULL,
    id INTEGER NOT NULL,
    body TEXT NOT NULL,
    at REAL NOT NULL,
    PRIMARY KEY (goal_id, id)
  ) STRICT;
  `,
  `
  -- When a person took back what an answer had allowed or forbidden from then on.
  ALTER TABLE asks ADD COLUMN undone_at REAL;
  `,
  `
  -- A message that waits for a moment; 0 once it has come. Null for all others.
  ALTER TABLE outbox ADD COLUMN not_before REAL;
  CREATE INDEX outbox_later ON outbox (not_before) WHERE not_before > 0;
  `,
  `
  -- Drafts put aside, until somebody takes them up again.
  CREATE TABLE asides (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects (id),
    text TEXT NOT NULL,
    files TEXT NOT NULL,
    at REAL NOT NULL
  ) STRICT;
  `,
  // The turns of a chat and what agents were seen to change, without looking through all others; and acts of people that were carried out, each
  // with the chat, goal or surface it was about.
  `
  CREATE INDEX turns_by_chat ON items (chat_id) WHERE kind = 'turn';
  CREATE INDEX changes_by_time ON items (at) WHERE kind = 'act' AND body ->> '$.act.kind' = 'change';

  CREATE TABLE acts_done (id TEXT PRIMARY KEY, about TEXT, at REAL NOT NULL) STRICT;
  CREATE INDEX acts_done_by_time ON acts_done (at);
  `,
  // The half of a page's sign-in that no cookie holds (`auth/gate.ts`). None: a program, or a page of before that has not come back yet.
  'ALTER TABLE devices ADD COLUMN page_key TEXT',
  // What a key paid for is money and no part of a plan, so it is added up apart. And what a run found, and which files a round changed.
  `
  ALTER TABLE used_days RENAME TO used_days_before;
  CREATE TABLE used_days (
    day TEXT NOT NULL,
    chat_id TEXT NOT NULL REFERENCES chats (id),
    goal_id TEXT NOT NULL,
    model TEXT NOT NULL,
    by_key INTEGER NOT NULL,
    turns INTEGER NOT NULL,
    time REAL NOT NULL,
    input REAL NOT NULL,
    cache_read REAL NOT NULL,
    cache_written REAL NOT NULL,
    output REAL NOT NULL,
    warm INTEGER NOT NULL,
    cold INTEGER NOT NULL,
    lost REAL NOT NULL,
    PRIMARY KEY (day, chat_id, goal_id, model, by_key)
  ) STRICT, WITHOUT ROWID;
  INSERT INTO used_days SELECT day, chat_id, goal_id, model, 0, turns, time, input, cache_read, cache_written, output, warm, cold, lost FROM used_days_before;
  DROP TABLE used_days_before;

  ALTER TABLE schedule_runs ADD COLUMN found TEXT;
  ALTER TABLE schedule_runs ADD COLUMN files TEXT;
  `,
  // What a key of the person paid, run by run, and which chats go on so.
  `
  CREATE TABLE credit_runs (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    adapter TEXT NOT NULL,
    key_mark TEXT NOT NULL,
    at REAL NOT NULL,
    model TEXT,
    held REAL NOT NULL,
    step REAL NOT NULL,
    spent REAL NOT NULL,
    told INTEGER NOT NULL,
    capped INTEGER NOT NULL,
    ended_at REAL
  ) STRICT;
  CREATE UNIQUE INDEX credit_runs_open ON credit_runs (chat_id) WHERE ended_at IS NULL;
  CREATE TABLE credit_chats (chat_id TEXT PRIMARY KEY, until REAL) STRICT;
  `,
  // Files a turn changed without an act that names them, such as by a command. Whole paths.
  'CREATE TABLE made_files (chat_id TEXT NOT NULL REFERENCES chats (id), turn_id TEXT NOT NULL, path TEXT NOT NULL, at REAL NOT NULL, PRIMARY KEY (chat_id, turn_id, path)) STRICT, WITHOUT ROWID',
  'ALTER TABLE chats ADD COLUMN writing INTEGER NOT NULL DEFAULT 0',
  // Words with letters of Chinese or Japanese stood in "texts" as if a sentence were one word. Which rows
  // they are is noted here at once; the core puts them in anew bit by bit while it runs (`putAgain`).
  `
  CREATE TABLE texts_again (id INTEGER PRIMARY KEY) STRICT;
  INSERT INTO texts_again SELECT id FROM items WHERE kind = 'words' AND open = 0 AND body GLOB '*[\u3005-\u30ff\u31f0-\u31ff\u3400-\u9fff\uf900-\ufaff\uff66-\uff9f\u{20000}-\u{323af}]*';
  `,
  // Off for the keys that are there: they were made when nobody said that a key can push.
  'ALTER TABLE api_keys ADD COLUMN push INTEGER NOT NULL DEFAULT 0',
  // What a person wrote down once for all agents. Null: in every project.
  `
  CREATE TABLE rules (
    id TEXT PRIMARY KEY,
    project_id TEXT REFERENCES projects (id),
    "of" TEXT NOT NULL,
    text TEXT NOT NULL,
    how TEXT NOT NULL,
    at REAL NOT NULL
  ) STRICT;
  `,
  // The agent a day of a chat was worked by, where the chat has another one by now; none: its own. And names that agents gave lose the marks of code.
  `
  ALTER TABLE used_days ADD COLUMN adapter TEXT;
  UPDATE chats SET title = replace(title, '\`', '') WHERE title LIKE '%\`%';
  `,
  // Folding before the cache goes cold: chats that may not be, one that is being folded now, and the last message of the person when it was done.
  `
  ALTER TABLE chats ADD COLUMN keeps_whole INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE chats ADD COLUMN folds_early INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE chats ADD COLUMN folded_after TEXT;
  -- Those that were begun with the same words for several models have the same one.
  ALTER TABLE chats ADD COLUMN compared TEXT;
  `,
  // Lane reach. What an agent says of its chat, and the work it proposes.
  `
  ALTER TABLE chats ADD COLUMN note TEXT;
  CREATE TABLE proposals (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL REFERENCES chats (id),
    title TEXT NOT NULL,
    prompt TEXT NOT NULL,
    at REAL NOT NULL,
    ended_at REAL
  ) STRICT;
  CREATE INDEX proposals_open ON proposals (chat_id) WHERE ended_at IS NULL;
  `,
  // What was said in chats whose rows are not here, for the search, and how far those were read. And the words of our own chats by their time, without what the app told.
  `
  CREATE TABLE outside_read (
    adapter TEXT NOT NULL,
    agent_session TEXT NOT NULL,
    size REAL NOT NULL,
    state TEXT NOT NULL,
    at REAL NOT NULL,
    letters INTEGER NOT NULL,
    PRIMARY KEY (adapter, agent_session)
  ) STRICT;
  CREATE TABLE outside_words (
    id INTEGER PRIMARY KEY,
    adapter TEXT NOT NULL,
    agent_session TEXT NOT NULL,
    item_id TEXT NOT NULL,
    at REAL NOT NULL,
    who TEXT NOT NULL,
    text TEXT NOT NULL,
    UNIQUE (adapter, agent_session, item_id)
  ) STRICT;
  CREATE INDEX outside_words_by_id ON outside_words (id, at, adapter, agent_session);
  CREATE VIRTUAL TABLE outside_texts USING fts5 (text, content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2');
  CREATE INDEX words_by_id ON items (id, at, chat_id) WHERE kind = 'words' AND parent IS NULL AND instr(body, '"from":"app"') = 0;
  `,
  // When the person last did something with a chat: what nobody touches for days may be put away by itself.
  'ALTER TABLE chats ADD COLUMN touched_at REAL',
  // What was used in chats whose rows are not here, read in the same pass as their words. So they are read once more, for the ones that were read before have no numbers.
  `
  CREATE TABLE outside_used (
    adapter TEXT NOT NULL,
    agent_session TEXT NOT NULL,
    day TEXT NOT NULL,
    model TEXT NOT NULL,
    turns INTEGER NOT NULL,
    time REAL NOT NULL,
    input REAL NOT NULL,
    cache_read REAL NOT NULL,
    cache_written REAL NOT NULL,
    output REAL NOT NULL,
    PRIMARY KEY (adapter, agent_session, day, model)
  ) STRICT, WITHOUT ROWID;
  DELETE FROM outside_read;
  `,
  // A sign and a place by hand for projects.
  `
  ALTER TABLE projects ADD COLUMN sign TEXT;
  ALTER TABLE projects ADD COLUMN place INTEGER;
  `,
  // Asked for after every change of a chat, however many there are.
  `
  CREATE INDEX chats_by_sleep ON chats (sleeps_until) WHERE sleeps_until IS NOT NULL;
  CREATE INDEX chats_by_going_on ON chats (goes_on_at) WHERE goes_on_at IS NOT NULL;
  CREATE INDEX chats_by_warmth ON chats (warm_until) WHERE warm_until IS NOT NULL;
  `,
  // Of a project on another computer whose agents run here: its folder there.
  'ALTER TABLE projects ADD COLUMN far TEXT',
  // What whoever tried a change saw, as JSON.
  'ALTER TABLE proofs ADD COLUMN pictures TEXT',
  // Beside `used_days`, what the provider itself told of the price, and for how many of those tokens. Not a column there: the version before fills in every one it knows.
  `
  CREATE TABLE used_prices (
    day TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    goal_id TEXT NOT NULL,
    model TEXT NOT NULL,
    by_key INTEGER NOT NULL,
    tokens REAL NOT NULL,
    price REAL NOT NULL,
    PRIMARY KEY (day, chat_id, goal_id, model, by_key)
  ) STRICT, WITHOUT ROWID;
  `,
];

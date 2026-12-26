/**
 * Every Guard of Workspace apps: a limit fixed in code, the same on every server (ADR 0413 §1, §11). Each is a starting
 * value of ADR 0413 §12, with the measurement it came from or that it was chosen. Changing one is an ordinary code
 * change, here and in that section's table. No limit an app can meet is anywhere else.
 */

const KiB = 1024;
const MiB = 1024 * KiB;
const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** How long a call of each kind may take, its process's start included. Null: no limit. Chosen, not yet measured. */
export const APP_CALL_MS = {
  /** The build's reading of what an app declares (ADR 0403 §4). */
  declaration: 5 * SECOND,
  /** A page's read, a Watch's re-run. */
  read: 10 * SECOND,
  /** A page's action. */
  action: 30 * SECOND,
  /** An agent's tool call. */
  tool: 60 * SECOND,
  /** A tool's approval function. */
  approval: 5 * SECOND,
  /** A schedule's handler, an App webhook's `handle`, `on.message`, `on.takenBack`, an App account's `onChange`. */
  handler: 60 * SECOND,
  /** An App account's own check, as a person connects it. */
  check: 60 * SECOND,
  /** An App webhook's `respond`. */
  respond: 5 * SECOND,
  /** A Step that asks for no time of its own (`APP_STEP_MAX_MS` is the most it may ask for). */
  step: 5 * MINUTE,
  /** One turn of a Durable function's body. */
  body: 30 * SECOND,
  listener: null,
} as const satisfies Record<string, number | null>;

/** The most time a Step may ask for. Chosen, not yet measured. */
export const APP_STEP_MAX_MS = 30 * MINUTE;

/** A call's input, as JSON. Chosen, not yet measured. */
export const APP_INPUT_BYTES = MiB;
/** An answer to a page. 100 rows of a table of 30 columns measured 77 KB. */
export const APP_PAGE_ANSWER_BYTES = 256 * KiB;
/** Any other answer: between the app's own code, a Step's result. Chosen, not yet measured. */
export const APP_ANSWER_BYTES = MiB;
/**
 * How deep an answer may nest lists and objects. Writing one nested 50,000 deep back to JSON holds Bun, and with it the
 * whole server, for 8.5 s. The 100 is chosen.
 */
export const APP_ANSWER_DEPTH = 100;
/**
 * And how deep what a page or an agent sends to a tool may, before the server looks inside: the reason is the answer's.
 * Chosen, not yet measured.
 */
export const APP_INPUT_DEPTH = 100;
/** What one call may write to the console; the rest is dropped, and a last line says so. Chosen, not yet measured. */
export const APP_LOG_BYTES = 64 * KiB;
/** What a line of the log counts for besides its text, so that empty ones end too. About what it takes as JSON. */
export const APP_LOG_LINE_BYTES = 64;
/** The headers of a request that an app's code makes. Chosen, not yet measured. */
export const APP_REQUEST_HEAD_BYTES = 256 * KiB;

/**
 * A process that has not answered by then after its start is ended. One starts in 29 to 45 ms, and the largest bundle
 * loads in under a second.
 */
export const APP_START_MS = 15 * SECOND;

/*
 * What one app may hold and compute (ADR 0402 §7 to §10). Memory is resident memory, in the units a container's limit is
 * given in: "384 MB" is 384 MiB.
 */

/** Calls in flight at once per app, a Listener's apart. 100 small ones cost no time and 10 to 20 MB. */
export const APP_CALLS_IN_FLIGHT = 100;
/**
 * Bytes in flight per app: each call's input and the largest answer it was handed whole. 100 callers with 1 MiB each lived
 * under 25 MiB, at once and without a pause; 50 MiB held only the single burst.
 */
export const APP_BYTES_IN_FLIGHT = 25 * MiB;

/** How often the supervisor reads every process. Once in 50 ms lets one pass its limit by up to 103 MB, in 250 by 259. */
export const APP_WATCH_MS = 50;
/** Under the last line (`APP_LAST_LINE_BYTES`) it looks this often whether the container filled by `APP_FILLING_BYTES`. */
export const APP_TIGHT_WATCH_MS = 10;
export const APP_FILLING_BYTES = 10 * MiB;
/** A process past it is killed. No honest app was in 25 minutes of heavy load, and 512 changed nothing people see. */
export const APP_MEMORY_BYTES = 384 * MiB;
/** V8's own limit on each isolate's heap: at 160 MB code that fills it meets V8 before the watch, at 192 it did not. */
export const APP_HEAP_MB = 160;
/** A far backstop on a process's data. It counts what is asked for and not what is used: workerd needs 576 MB to start. */
export const APP_DATA_BYTES = 2 * 1024 * MiB;
/** A process past it is replaced by a new one: some grow with the calls they answer, and there is no other way back. */
export const APP_REPLACE_BYTES = 300 * MiB;
/** And at most this often per app. A busy one was replaced 19 to 23 times in 25 minutes and lost no call. */
export const APP_REPLACE_EVERY_MS = MINUTE;
/** What a Listener's copy has after its signal to stop. Chosen, not yet measured. */
export const APP_COPY_STOP_MS = 10 * SECOND;
/** An idle process is stopped after it. Chosen, not yet measured. */
export const APP_IDLE_MS = 5 * MINUTE;
/** Once another Version is live, an old one's process ends with its last call, and after this at most. Chosen, not yet measured. */
export const APP_OLD_VERSION_MS = 30 * MINUTE;

/**
 * The most all processes together may hold, as a share of the container's limit, with at least `APP_HELD_BACK_BYTES` left:
 * one process at its limit, and what it may pass it by. With 300 MB held back the kernel ended an app in 5 of 5 runs.
 */
export const APP_CEILING_SHARE = 0.75;
export const APP_HELD_BACK_BYTES = 500 * MiB;
/**
 * With less than this free and nothing idle a process is ended, before the kernel ends one: the one that holds the most,
 * what it gained in the last second or two counted twice.
 */
export const APP_LAST_LINE_BYTES = 250 * MiB;
/** A start with no room waits this long. On an ordinary day the longest wait was 2.1 s, once, beside two builds. */
export const APP_ROOM_WAIT_MS = 15 * SECOND;
/** What an app that never ran here is taken to need for its start: a process of a small one, with its key. */
export const APP_START_BYTES = 15 * MiB;

/**
 * What a build is promised of the container's limit, however many run. All of googleapis' types took 822 MB, and 4 MiB of
 * TypeScript 1,040 MB: that one finishes only where there is more free (ADR 0402 §11).
 */
export const APP_BUILD_BYTES = 900 * MiB;
/** Builds at once per instance. Two of the largest took 1.6 GB together. */
export const APP_BUILDS = 2;
/** How long a build waits for that memory before it gives up. Chosen, not yet measured. */
export const APP_BUILD_WAIT_MS = 5 * MINUTE;

/**
 * Unbroken computing: a process whose main thread computed, or waited for a processor, for `APP_COMPUTING_SHARE` of the
 * last `APP_COMPUTING_MS` in which it was let run, and finished no call since they began, is killed. A lone loop was ended
 * 4.6 to 5.1 s after it started, and no waiting Listener ever.
 */
export const APP_COMPUTING_MS = 5 * SECOND;
export const APP_COMPUTING_SHARE = 0.9;
/** The supervisor's small call, whose answer counts as a finished one. It spared 40 of 40 Listeners with a burst. */
export const APP_SMALL_CALL_MS = SECOND;

/** The processors are shared out once apps use this much of the instance's: at 1.0 the rule never acted. */
export const APP_SHARING_FROM = 0.75;
/** An app over its share runs for one window in each period, and for none shorter than the least: signals come late. */
export const APP_PERIOD_MS = 100;
export const APP_LEAST_WINDOW_MS = 15;

/** Kills in a row, with no process lasting `APP_LASTING_MS`, that stop the app's Listeners. Chosen, not yet measured. */
export const APP_KILLS_IN_A_ROW = 5;
export const APP_LASTING_MS = 5 * MINUTE;

/*
 * What a build takes and makes (ADR 0403 §14). A limit met while building fails the build and names the limit.
 */

/** A Version's files, their bytes together and one file's. Chosen: the caps of the app host whose source shape we follow. */
export const APP_SOURCE_FILES = 4096;
export const APP_SOURCE_BYTES = 16 * MiB;
export const APP_SOURCE_FILE_BYTES = 2_000_000;
/** TypeScript among them. 16 MiB of it needs 2.4 GB to check and never passed; 4 MiB took 704 to 1,040 MB. */
export const APP_TYPESCRIPT_BYTES = 4 * MiB;
/** The npm packages an app brings, and what they unpack to. The largest tried brought 89, of 199 MB. */
export const APP_PACKAGES = 100;
export const APP_PACKAGES_BYTES = 512 * MiB;
/** The same as the registry packs them: the server holds them while it builds. Chosen, not yet measured. */
export const APP_PACKED_BYTES = 128 * MiB;
/** The server bundle, in plain ASCII. One of 12 MiB lived through 25 minutes of heavy load, five times over. */
export const APP_BUNDLE_BYTES = 12 * MiB;
/** The page's script, besides the App kit. The pages built were 1 to 12 kB. */
export const APP_PAGE_SCRIPT_BYTES = 2 * MiB;
/** A build's time once it has its memory. The heaviest took 3.4 s. */
export const APP_BUILD_MS = 120 * SECOND;
/** One of its source maps, which the server keeps: a bundle at its limit had one of 9 MiB. */
export const APP_MAP_BYTES = 32 * MiB;
/** The most a build's stage may hold, where the container has that much free, and never less than `APP_BUILD_BYTES`. */
export const APP_STAGE_BYTES = 1536 * MiB;
/** One file a stage writes, so that none fills the disk: a source map is the largest. Chosen, not yet measured. */
export const APP_STAGE_FILE_BYTES = 64 * MiB;
/** Of what a stage wrote about its errors, in characters. Chosen, not yet measured. */
export const APP_BUILD_WORDS = 50_000;
/** Builds an hour of one app, and of a workspace's together. Chosen, not yet measured. */
export const APP_BUILDS_AN_HOUR = 60;
export const APP_ORG_BUILDS_AN_HOUR = 300;
/** How many of an app's newest Versions keep what their build made, besides the live one. Chosen, not yet measured. */
export const APP_BUILDS_KEPT = 5;
/**
 * And how long one keeps it that was live a moment ago, or was built again to go live: a call that began on it may still
 * read its program, and its App migrations may still run. Chosen, not yet measured.
 */
export const APP_BUILD_NEEDED_MS = 30 * MINUTE;
/** Of one file of a source, as a person reads it: the rest is cut off, and said to be. Chosen, not yet measured. */
export const APP_FILE_SHOWN_CHARS = 400_000;
/**
 * An App package's file: a source at its limits that nothing packed smaller, with each path's two entries in the archive.
 * And of it, the one file that says what app it is, with its Declaration.
 */
export const APP_PACKAGE_BYTES = 24 * MiB;
export const APP_PACKAGE_SAYS_BYTES = 2 * MiB;
/** Of one's source, as a person reads it before it is kept. The rest is read once it is. Chosen, not yet measured. */
export const APP_PACKAGE_SHOWN_CHARS = 4_000_000;
/** One person has this many built at once by a server, which holds each one's file and source until its turn is over. */
export const APP_PACKAGES_AT_ONCE = 3;
/** An app's Versions are listed this many at a time. */
export const APP_VERSIONS_SHOWN = 30;

/** What an app may declare. A tool's name and description are a Connector's. */
export const APP_TOOLS = 200;
export const APP_NAME_CHARS = 64;
export const APP_DESCRIPTION_CHARS = 1024;
/** Outside hosts, each of which a person approves by itself. Chosen, not yet measured. */
export const APP_HOSTS = 100;
/** App accounts it names, the fields of one, and the most one field holds: a Vault value's. Chosen, not yet measured. */
export const APP_ACCOUNTS = 50;
export const APP_ACCOUNT_FIELDS = 30;
export const APP_ACCOUNT_FIELD_BYTES = 16 * KiB;
/** A certificate's file, and what an app may have signed with its key: calls a minute, and the bytes of one. Chosen, not yet measured. */
export const APP_CERTIFICATE_BYTES = 64 * KiB;
export const APP_SIGNATURES_A_MINUTE = 600;
export const APP_SIGNED_BYTES = MiB;
/** The program that opens a certificate's file: how long one may take it, and how many it opens at once. Chosen, not yet measured. */
export const APP_CERTIFICATE_OPEN_MS = 10_000;
export const APP_CERTIFICATES_AT_ONCE = 4;
/** Accounts connected for one app, everybody's own among them. Chosen, not yet measured. */
export const APP_ACCOUNTS_KEPT = 5000;
/** Accounts in one collection (`many`), and the characters of the key each goes by. Chosen, not yet measured. */
export const APP_ACCOUNTS_IN_ONE = 2000;
export const APP_ACCOUNT_KEY_CHARS = 200;
/**
 * "Add several": the CSV file, everything sent with it, the accounts tried at once and how often one is tried again that
 * nothing answered. After so many in a row without an answer the rest is left. A server goes through so many files at once,
 * one of a workspace, and whoever looks at the app hears of it no more often than this. Chosen; what 2,000 took is in ADR 0408.
 */
export const APP_ACCOUNTS_FILE_BYTES = 4 * MiB;
export const APP_ACCOUNTS_SENT_BYTES = 32 * MiB;
export const APP_ACCOUNTS_TRIED_AT_ONCE = 8;
export const APP_ACCOUNT_TRY_AGAIN_MS = [1000, 4000];
export const APP_ACCOUNTS_SILENT = 10;
export const APP_ACCOUNT_FILES_AT_ONCE = 4;
/** How long the files may take to arrive: they hold one of those places meanwhile. */
export const APP_ACCOUNTS_ARRIVE_MS = 5 * 60_000;
export const APP_ACCOUNTS_TOLD_MS = 1000;
/** Of a collection, on a page of its list. */
export const APP_ACCOUNT_KEYS_SHOWN = 50;
/** Changes of an app's accounts that its code is told of at once, one at a time for each key. Chosen, not yet measured. */
export const APP_ACCOUNT_CHANGES_AT_ONCE = 10;
/** The skills an app carries, and one's body. */
export const APP_SKILLS = 20;
export const APP_SKILL_CHARS = 50_000;
/** Of an app's description, and of one of its skills', in what an agent is always told. Chosen, not yet measured. */
export const APP_LINE_CHARS = 300;

/**
 * The protocol numbers this release works with (ADR 0403 §10): `PROTOCOL` of the Authoring package, last, and the ones
 * before it. A server keeps each for `APP_KEPT_MONTHS` from when it first had the next (`workspace-apps/upgrades/served.ts`),
 * so one leaves this list no sooner than that after the release that brought the next. An app whose live Version speaks a
 * number that isn't kept is Paused.
 */
export const APP_PROTOCOLS: readonly number[] = [1];
/** The same of the App kit's majors (ADR 0410 §9): the current one, last, and at most the one before. */
export const APP_KITS: readonly number[] = [1];
/** How long what an app was built for is kept once there is a newer one, and how long before its end its owner is told again. */
export const APP_KEPT_MONTHS = 12;
export const APP_KEPT_TOLD_MONTHS = [3, 1] as const;
/** After how long the platform tries a rebuild again that failed through no fault of the app's, and how often one that ran out of time or memory. */
export const APP_REBUILD_AGAIN_MS = 24 * 60 * 60_000;
export const APP_REBUILD_TRIES = 3;

/** Drafts one person owns at a time. Chosen, not yet measured. */
export const APP_DRAFTS = 5;
/** Of a file of an app's source, or of the types it is written against, that an agent reads at once: a skill file's. */
export const APP_READ_CHARS = 40_000;

/*
 * Trying a Version that isn't live, on data of its own (ADR 0412 §5, ADR 0413). Chosen, not yet measured.
 */

/** Test runs that are started of one app in an hour, whoever builds it. */
export const APP_TEST_RUNS_AN_HOUR = 120;
/** Versions of an app that have test data at once: the next one takes the place of the one unused for longest. */
export const APP_TESTS = 3;
/** How long the data of a test stays once nobody uses it. */
export const APP_TEST_UNUSED_MS = 7 * 24 * 60 * MINUTE;
/** The size past which a Test database takes no more writes. */
export const APP_TEST_DATABASE_BYTES = 1024 * MiB;
/** How long a Listener runs in a test from each time somebody starts it. */
export const APP_TEST_LISTENER_MS = 15 * MINUTE;
/** How long what a Test run did is kept, and a plain call's record in a test. */
export const APP_TEST_RECORD_DAYS = 7;
/** What the builder's SQL answers at once. */
export const APP_TEST_ROWS = 200;
export const APP_TEST_ROWS_CHARS = 50_000;
/** Things posted, notified and made in a test that one answer shows, the newest. */
export const APP_TEST_RECORDS_SHOWN = 50;
/** Of what a test did, the newest are kept, and of a long text its beginning. */
export const APP_TEST_RECORDS = 2000;
export const APP_TEST_RECORD_CHARS = 20_000;

/*
 * What an app's code asks of outside services (ADR 0408 §12).
 */

/** Requests of one app in a minute, whoever calls it. Chosen, not yet measured. */
export const APP_REQUESTS_A_MINUTE = 1200;
/** Those of one app open at once in a server process: from when they are sent until their answer was passed on. Chosen. */
export const APP_REQUESTS_OPEN = 100;
/** What one sends: WhatsApp's largest document of 100 MB with what a form adds. It is passed on as it comes, never held. */
export const APP_REQUEST_BYTES = 101 * MiB;
/** How soon what runs is cut once a person took back what lets it: an open request, a page's call and an agent's. */
export const APP_REACH_LOOK_MS = SECOND;
/** How often the App sandbox is told again which workspaces are suspended. Chosen, not yet measured. */
export const APP_SUSPENDED_TOLD_EVERY_MS = 10 * SECOND;
/** A body in which Stand-ins are swapped, the one kind that is held whole. In a larger one they go out as they are. */
export const APP_SWAPPED_BYTES = MiB;
/** The shortest secret that is masked where a service echoes it: a shorter one is in too much that isn't it. Chosen. */
export const APP_MASKED_CHARS = 6;
/** What an app's code says of an account, or as whom it is connected, in characters. Chosen, not yet measured. */
export const APP_ACCOUNT_SAID_CHARS = 300;
/** An address of a sign-in at a service, the scopes it asks for and one of them. Chosen, not yet measured. */
export const APP_SIGN_IN_URL_CHARS = 2000;
export const APP_SIGN_IN_SCOPES = 100;
export const APP_SIGN_IN_SCOPE_CHARS = 300;
/** Sign-in clients pasted for one app alone (ADR 0408 §6). */
export const APP_SIGN_IN_CLIENTS = 20;
/** An app registering a client at a service: how often it may ask there, and how often the whole server may. */
export const APP_REGISTRATIONS_AN_HOUR = 5;
export const APP_REGISTRATIONS_OF_ALL_AN_HOUR = 8;
/** How long a registered client that no account uses is taken for new sign-ins. A starting value. */
export const APP_REGISTERED_MS = 24 * 60 * MINUTE;
/** How long one answer of a service's sign-in is waited for, and the most of it that is read. Chosen, not yet measured. */
export const APP_SIGN_IN_WAIT_MS = 15 * SECOND;
export const APP_SIGN_IN_ANSWER_BYTES = 256 * KiB;
/** How long before a sign-in's token ends it is renewed, where a request needs it. Chosen. */
export const APP_RENEW_AHEAD_MS = MINUTE;
/** How often a Vault item an app keeps using to one host is written down as used. Chosen, not yet measured. */
export const APP_VAULT_USE_MS = 10 * MINUTE;
/** What is written down of them: the newest of each app, and for how long. Chosen, not yet measured. */
export const APP_OUTSIDE_CALLS = 10_000;
export const APP_OUTSIDE_CALL_DAYS = 30;

/*
 * Sockets an app opens to outside services (ADR 0408 §9 to §12). Counted in each server process, as open requests are, and
 * a copy runs in one alone.
 */

/** One message, either way. */
export const APP_SOCKET_MESSAGE_BYTES = 8 * MiB;
/**
 * One side is read no more while this much waits for the other, until no more than the second waits. 100 MiB reached a slow
 * service with at most 2.9 MiB waiting.
 */
export const APP_SOCKET_WAITING_BYTES = 2 * MiB;
export const APP_SOCKET_RESUME_BYTES = 512 * KiB;
/**
 * A service that takes less than `APP_SOCKET_RESUME_BYTES` in so long, while the app is held for it, is too slow. Services
 * that read 64 KiB a second passed; one that read 4 KiB a second, and one that paused for 75 s, did not.
 */
export const APP_SOCKET_SLOW_MS = MINUTE;
/** A closing delivers what waits for the app for up to so long. */
export const APP_SOCKET_DELIVER_MS = 10 * SECOND;
/** What a side has to answer a close before it is cut. */
export const APP_SOCKET_GOODBYE_MS = SECOND;
/** What a service has to answer a handshake. Chosen, not yet measured. */
export const APP_SOCKET_DIAL_MS = 10 * SECOND;
/** Open at once. A client may dial two for one account and keep the first. A silent one costs about 16 KiB here. */
export const APP_SOCKETS_OPEN = 50;
export const APP_SOCKETS_OPEN_PER_COPY = 4;
export const APP_SOCKETS_OPEN_PER_ORG = 200;
/**
 * What the server holds of messages for them: those that wait, and those that haven't all come. Past it, it reads no more of
 * the workspace's sockets until a quarter is left; past the second, of the workspaces that hold more than an even share.
 */
export const APP_SOCKETS_HELD_PER_ORG = 128 * MiB;
export const APP_SOCKETS_HELD = 512 * MiB;
/** What is written down of them: the newest of each app, and for how long. Chosen, not yet measured. */
export const APP_SOCKETS_KEPT = 10_000;
export const APP_SOCKET_DAYS = 30;
/** Closed ones on one page of the list. The open ones are all there. */
export const APP_SOCKETS_SHOWN = 20;

/*
 * An app's page (ADR 0410). What is held here is held by the host around the frame, never by the page.
 */

/** A message from a page to its host, a pasted or dropped file apart. Chosen, not yet measured. */
export const APP_PAGE_MESSAGE_BYTES = 64 * KiB;
/** Reads one page keeps fresh. Chosen, not yet measured. */
export const APP_PAGE_WATCHES = 20;
/** How long until a Watch may be read again, however much changed meanwhile. Chosen, not yet measured. */
export const APP_PAGE_WATCH_EVERY_MS = SECOND;
/** The longest route a page may be on, in characters. Chosen, not yet measured. */
export const APP_PAGE_ROUTE_CHARS = 2000;
/** How long a press in a page lets it open something or copy: no more than browsers count one. Chosen, not yet measured. */
export const APP_PAGE_PRESS_MS = 5 * SECOND;
/**
 * How often a page may take the focus from a field outside it, with no press in it between, before it is closed. Each time it
 * hears what is typed until the app gives the field back. With 3, on a processor ten times slower, it heard up to 11 keys.
 */
export const APP_PAGE_STEALS = 2;
/** Calls from one person's pages to one app. Chosen, not yet measured. */
export const APP_PAGE_CALLS_A_MINUTE = 600;
/** Runs of their Watches, apart from those calls: all of one page's, as often as each may run. */
export const APP_PAGE_WATCH_RUNS_A_MINUTE = 1200;
/**
 * Watches of one app that run at once in a server process. The rest stand in line, so that however many people have its
 * page open, one of the app's connections to its database (`APP_SQL_AT_ONCE`) is left for what they do in it. Measured
 * with 500 Watches and a write a second: the write of a person's press then took 58 ms, 98 at most.
 */
export const APP_WATCHES_AT_ONCE = 3;
/** How long a Watch stands in that line before its host is told to ask again. */
export const APP_WATCH_LINE_MS = 15 * SECOND;
/**
 * Watches of one app that a server process says are out of date in a second. The rest hear it in the next ones. Measured:
 * a run is 4.5 ms of the server's one processor, so one busy app takes half of it, and 500 Watches were fresh after 5 s.
 * With no limit it took nearly all of it.
 */
export const APP_WATCHES_TOLD_A_SECOND = 100;
/**
 * What one tab's connection may say of the Watches it holds in a second, each time any number of them. Its host says it
 * twice at most (`APP_WATCH_SAY_EVERY_MS`); a few pages may be open in one tab for a moment.
 */
export const APP_WATCH_FRAMES_A_SECOND = 10;
/** Past this many it is no page of ours: its connection is closed before any more is read. */
export const APP_WATCH_FLOOD_A_SECOND = 100;
/** Lines one tab has open, two for each app: its screen and its page. More than one app while it moves on. */
export const APP_WATCH_LINES = 8;
export const APP_WATCH_SAY_EVERY_MS = 500;
/** How much of what a Watch read its host is given to keep. One that read more is run again after any change of the app's. */
export const APP_WATCH_TABLES_BYTES = 1000;
/** A page that said nothing by then after it was written has not opened. Chosen, not yet measured. */
export const APP_PAGE_START_MS = 15 * SECOND;
/** Messages a page may send in a second. A page past it is not heard until the second turns. Chosen, not yet measured. */
export const APP_PAGE_MESSAGES_A_SECOND = 200;
/** Moves of a page in 10 seconds that get a step of their own in the browser's history; the rest take the last one's place. */
export const APP_PAGE_MOVES = 20;
export const APP_PAGE_MOVES_MS = 10 * SECOND;
/**
 * An element somebody marks on a page (ADR 0412 §12): its place in the page's tree and the words it showed, in characters,
 * and how many places of the comments a page is asked to follow at once. The newest ones: the rest stay in the list.
 */
export const APP_MARK_PATH_CHARS = 300;
export const APP_MARK_WORDS_CHARS = 200;
export const APP_MARKS_FOLLOWED = 100;
/** What "Ask the builder to fix it" sends of a page that failed: its newest errors, and of each this many characters. */
export const APP_FIX_ERRORS = 3;
export const APP_FIX_ERROR_CHARS = 2000;
/** Errors one opening of a page reports, and one person's pages of one app in a minute. Chosen, not yet measured. */
export const APP_PAGE_REPORTS = 10;
export const APP_PAGE_REPORTS_A_MINUTE = 30;
/** Of an error, in characters: what it says and where. Chosen, not yet measured. */
export const APP_PAGE_ERROR_CHARS = 1000;
export const APP_PAGE_STACK_CHARS = 4000;
/** Different errors kept per app, the newest, and for how long: a plain call's detail. Chosen, not yet measured. */
export const APP_PAGE_ERRORS = 100;
export const APP_PAGE_ERROR_DAYS = 30;

/*
 * An app's database (ADR 0404 §10). The number of connections is an Instance setting and not here.
 */

/** A statement of a call. With a batch's 50 at 5 s each one batch held a connection for 250 s: see `APP_SQL_TRIP_MS`. */
export const APP_SQL_STATEMENT_MS = 5 * SECOND;
/** Its wait for a lock. Chosen, not yet measured. */
export const APP_SQL_LOCK_MS = 2 * SECOND;
/** One trip to the database, a batch's statements together: PostgreSQL ends the session at it. */
export const APP_SQL_TRIP_MS = 5 * SECOND;
/** A wait for a connection. Served in turn, a quiet app waited for one statement beside ten busy ones. */
export const APP_SQL_WAIT_MS = 6 * SECOND;
/** Statements at once per app; the next waits in the app's own line. 2 halved the pace of two busy apps. */
export const APP_SQL_AT_ONCE = 4;
/** Free connections that go only to an app that holds none. */
export const APP_SQL_KEPT_FREE = 2;
/** Calls before a connection is closed for a new one, which alone gives back the memory it grew by. */
export const APP_SQL_CONNECTION_CALLS = 500;
/** A statement with its values in it. Checking one costs the server about 25 ms per MB. */
export const APP_SQL_STATEMENT_BYTES = MiB;
export const APP_SQL_PARAMETERS = 1000;
/** A batch's statements, and their bytes together. */
export const APP_SQL_BATCH = 50;
export const APP_SQL_BATCH_BYTES = 4 * MiB;
/** An answer to code, a batch's together. 16 MB of rows took 584 ms, and 100 MB held 374 MB of the server's memory. */
export const APP_SQL_ANSWER_ROWS = 10_000;
export const APP_SQL_ANSWER_BYTES = 4 * MiB;

/** A statement of an App migration, its wait for a lock, and a Version's migrations together. */
export const APP_MIGRATION_STATEMENT_MS = MINUTE;
export const APP_MIGRATION_LOCK_MS = 10 * SECOND;
export const APP_MIGRATION_MS = 10 * MINUTE;
/** One migration's file, a statement's limit: the server parses it whole. Chosen, not yet measured. */
export const APP_MIGRATION_BYTES = APP_SQL_STATEMENT_BYTES;
/** How long a call waits while an app's tables change, before it is refused with `updating`. Chosen, not yet measured. */
export const APP_UPDATING_WAIT_MS = 5 * SECOND;
/** How often it looks meanwhile whether they still do. */
export const APP_UPDATING_LOOK_MS = 200;
/** What an app may have of each. One transaction that made 2,500 tables ran out of lock room. */
export const APP_TABLES = 200;
export const APP_INDEXES = 400;
export const APP_COLUMNS = 200;
/** A comment is kept in the catalog, outside what counts as the app's size. Chosen, not yet measured. */
export const APP_SQL_COMMENT_BYTES = 1024;

/** The size past which an App database takes no more writes. One statement can pass it by hundreds of MB. */
export const APP_DATABASE_BYTES = 5 * 1024 * MiB;
/** How old a reading of that size may be when a write ends, before it is read again. */
export const APP_DATABASE_READ_EVERY_MS = MINUTE;

/**
 * How often at most the server's processes tell each other that one app's tables changed: ten times in what a Watch waits
 * before it runs again.
 */
export const APP_CHANGES_TOLD_EVERY_MS = 100;
/** How long until a change that couldn't be written down is tried again. */
export const APP_CHANGE_RETRY_MS = SECOND;

/**
 * An app being deleted (ADR 0414 §6). Its tables go so many at a time, or as many as take so many locks, whichever comes
 * first (ADR 0404 §13): 8 a table and more for each thing on it (`deletion/tables.ts`), of a room of some 6,400 on
 * PostgreSQL's defaults that every app shares. Starting values.
 */
export const APP_DROP_TABLES = 100;
export const APP_DROP_LOCKS = 2000;
/** How long a drop waits for a table that is still read, and how long until it is tried again. Chosen, not yet measured. */
export const APP_DROP_WAIT_MS = 5 * SECOND;
/** Rows of it that go in one transaction, and rows whose own go before them. In one of 300,000 none took half a second. */
export const APP_ERASE_ROWS = 1000;
export const APP_ERASE_PAGE = 500;
/** What an app's own code has to log out of every service it uses, all its accounts together, before they are dropped. */
export const APP_LOG_OUT_MS = MINUTE;

/** People and roles an app may be open to by name, with those a request adds. More than that is a role's to say. */
export const APP_AUDIENCE = 200;
/** What a request for Reach says it is for. Chosen, not yet measured. */
export const APP_REACH_WHY_CHARS = 500;

/** How long the zip of an app's tables, or of its files, is kept, from when it was asked for. Chosen, not measured. */
export const APP_DOWNLOAD_KEPT_MS = 24 * 60 * MINUTE;
/** One not written by then never will be, and another may be asked for. Chosen, not yet measured. */
export const APP_DOWNLOAD_WRITING_MS = 120 * MINUTE;
/** The same for a zip of files, which may be hundreds of gigabytes: as long as a job may hold its place. */
export const APP_FILES_DOWNLOAD_WRITING_MS = 360 * MINUTE;

/**
 * A look at an app's tables: each one's rows are counted up to here, and what isn't counted by then goes without a
 * number. Chosen, not yet measured.
 */
export const APP_TABLE_ROWS_COUNTED = 100_000;
export const APP_TABLES_LOOK_MS = 4 * SECOND;

/*
 * Durable executions (ADR 0405). A Step's own time is `APP_CALL_MS.step`, and one pass of a body `APP_CALL_MS.body`.
 */

/** How often a Step is tried again that asks for nothing else, the first wait, which doubles, and the longest one. */
export const APP_STEP_RETRIES = 3;
export const APP_STEP_RETRY_MS = 10 * SECOND;
export const APP_STEP_RETRY_MAX_MS = 60 * MINUTE;
/** The most tries again a Step may ask for. Chosen, not yet measured. */
export const APP_STEP_MAX_RETRIES = 20;
/** Steps, sleeps and waits of one execution: each pass of its body reads them all. Chosen, not yet measured. */
export const APP_EXECUTION_STEPS = 10_000;
/** Events kept for an execution that didn't come to wait for them yet, and what one carries. Chosen, not yet measured. */
export const APP_EXECUTION_EVENTS = 1000;
export const APP_EVENT_BYTES = 256 * KiB;
/** The longest life of an execution, and so its longest sleep and wait. Chosen, not yet measured. */
export const APP_EXECUTION_MS = 365 * 24 * 60 * MINUTE;
/** Executions of one app that haven't ended. 20,000 added about 50 MB. */
export const APP_EXECUTIONS_IN_FLIGHT = 20_000;
/** What one app starts in a minute: twice a history sync's 5,000 at once. */
export const APP_STARTS_A_MINUTE = 10_000;
/** One `startMany`, and all its inputs together. Chosen, not yet measured. */
export const APP_STARTS_AT_ONCE = 1000;
export const APP_STARTS_BYTES = 8 * MiB;
/** An app's Steps and passes that run or wait for a slot at once. The rest stand in the app's own line. */
export const APP_STEPS_AT_ONCE = 10;
/** What a Step that runs has once its execution is cancelled, from the signal until it is cut off. Chosen, not yet measured. */
export const APP_STEP_STOP_MS = 10 * SECOND;
/** A Halted execution nobody decides on: its owner is reminded once, and then it is cancelled. */
export const APP_HALTED_REMIND_MS = 24 * 60 * MINUTE;
export const APP_HALTED_MS = 30 * 24 * 60 * MINUTE;
/** Executions one read lists. */
export const APP_EXECUTIONS_LISTED = 100;
/** In characters: a start key, the name of a Step or an event, a title. A link is held to a page's route. Chosen. */
export const APP_START_KEY_CHARS = 500;
export const APP_STEP_NAME_CHARS = 200;
export const APP_EXECUTION_TITLE_CHARS = 200;
/** What a pass is handed at once of the results recorded so far. Chosen, not yet measured. */
export const APP_HISTORY_BYTES = 4 * MiB;
/** How long work waits that met no App sandbox, before it asks again. Chosen, not yet measured. */
export const APP_SANDBOX_AWAY_MS = 10 * SECOND;
/** Tries kept of a Step, its last ones, and of what one said as it failed, in characters. Chosen, not yet measured. */
export const APP_STEP_TRIES_KEPT = 30;
export const APP_STEP_ERROR_CHARS = 2000;
/**
 * What an app keeps of the lines its executions logged and of the counts of what they changed: its newest. A call's own
 * are held to `APP_LOG_BYTES`. Chosen, not yet measured.
 */
export const APP_EXECUTION_LOG_BYTES = 256 * MiB;
/**
 * What an app keeps of the records of its plain calls (ADR 0412 §7), its newest, and for how long: as an execution's detail.
 * They wait this long in the server that made the call, to be written together. Chosen, not yet measured.
 */
export const APP_CALL_RECORD_BYTES = 64 * MiB;
export const APP_CALL_RECORD_DAYS = 30;
export const APP_CALL_RECORDS_WRITTEN_MS = SECOND;
/** What `read_app_activity` answers at once: plain calls, and characters of it all. */
export const APP_CALL_RECORDS_SHOWN = 30;
export const APP_ACTIVITY_READ_CHARS = 60_000;
/**
 * A look at an app's page by whoever builds it (ADR 0412 §6, §11): how many an app has in an hour, how long the page may
 * take to be drawn and its address to live, and what comes back of it, a picture as base64 and its text. Chosen, not yet
 * measured.
 */
export const APP_LOOKS_AN_HOUR = 30;
export const APP_LOOK_MS = 45 * SECOND;
export const APP_LOOK_LIVES_MS = 2 * MINUTE;
export const APP_LOOK_PICTURE_CHARS = 4 * MiB;
export const APP_LOOK_TEXT_CHARS = 20_000;
/** The detail of an execution, and then its bare row, after it ended (ADR 0405 §10). */
export const APP_EXECUTION_DETAIL_DAYS = 30;
export const APP_EXECUTION_ROW_DAYS = 365;
/** What a person is shown at once: executions, Steps, a Step's outside calls, and the characters of an input or a result. */
export const APP_EXECUTIONS_SHOWN = 50;
export const APP_STEPS_SHOWN = 200;
export const APP_STEP_CALLS_SHOWN = 100;
export const APP_EXECUTION_TEXT_CHARS = 20_000;
/** Characters of log lines that one page holds, and rows of one kind that need a person. */
export const APP_EXECUTION_LOG_CHARS = 200_000;
export const APP_NEEDS_SHOWN = 50;
/** Executions of one state are counted up to here, and one search by title looks through so many. */
export const APP_EXECUTIONS_COUNTED = 10_000;
export const APP_EXECUTIONS_SEARCHED = 100_000;

/*
 * Notifications (ADR 0409 §11). Starting values, none measured yet.
 */

/** In characters: a notification's title and its one line, cut there, and the app's own key for it. */
export const APP_NOTICE_TITLE_CHARS = 80;
export const APP_NOTICE_LINE_CHARS = 200;
export const APP_NOTICE_KEY_CHARS = 500;
/**
 * New ones for one app and person in a day that only inform, and that wait on the person. Past them the rest are one
 * row, and the app's owner is told once. The second is for a person on duty, who hears of each conversation that waits.
 */
export const APP_NOTICES_INFORM_A_DAY = 20;
export const APP_NOTICES_WAIT_A_DAY = 200;
/** Between one app's pushes to one person: the next one says how many wait. */
export const APP_NOTICE_PUSH_EVERY_MS = MINUTE;

/*
 * App webhooks (ADR 0406). An outside service is answered by these too: 429 past a rate, 503 past what is kept.
 */

/** App webhooks an app declares. Chosen, not yet measured. */
export const APP_WEBHOOKS = 20;
/** A call's body: the most one may declare, and what it has if it declares none. WhatsApp sends 3 MB. */
export const APP_WEBHOOK_BODY_MAX_BYTES = 8 * MiB;
export const APP_WEBHOOK_BODY_BYTES = MiB;
/** What `respond` answers: its headers, their names and values together, and its body. Chosen, not yet measured. */
export const APP_WEBHOOK_ANSWER_HEADERS = 10;
export const APP_WEBHOOK_ANSWER_HEAD_BYTES = 8 * KiB;
export const APP_WEBHOOK_ANSWER_BYTES = 64 * KiB;
/**
 * Bodies of calls one process of the server holds at once while it takes them, one app at most half, and how long one may
 * take to come. Past them the service gets 503. Chosen, not yet measured.
 */
export const APP_WEBHOOK_READING_BYTES = 128 * MiB;
export const APP_WEBHOOK_READING_MS = 15 * SECOND;
/** Calls accepted in a minute: at one address, of one app and of one workspace. Chosen, not yet measured. */
export const APP_WEBHOOK_CALLS_A_MINUTE = 1200;
export const APP_WEBHOOK_APP_CALLS_A_MINUTE = 3000;
export const APP_WEBHOOK_ORG_CALLS_A_MINUTE = 6000;
/** Calls with a bad signature in a minute, of one caller's address. The rest of them get 429. */
export const APP_WEBHOOK_BAD_SIGNATURES_A_MINUTE = 30;
/** How far the time in a Standard Webhooks signature may be from now: its reference library's. */
export const APP_WEBHOOK_SIGNED_WITHIN_MS = 5 * MINUTE;
/**
 * Calls kept of one app and their bytes, a Halted one among them, for as long as the body is. 256 MiB of them took 91 to
 * 266 MB of table.
 */
export const APP_WEBHOOK_KEPT_CALLS = 10_000;
export const APP_WEBHOOK_KEPT_BYTES = 256 * MiB;
/**
 * Calls of one app handled at once: those kept while it was stopped, and beside them, so that none waits behind those, the
 * ones that arrive as it runs. With one line for both a live call waited up to 3 minutes.
 */
export const APP_WEBHOOK_KEPT_AT_ONCE = 10;
export const APP_WEBHOOK_LIVE_AT_ONCE = 10;
/** The waits between a handler's attempts, one more than which there are. Then the call is Halted. Chosen. */
export const APP_HANDLER_WAITS_MS = [10 * SECOND, MINUTE, 5 * MINUTE, 15 * MINUTE] as const;
/** Calls failing in a row before their webhook is paused. Chosen, not yet measured. */
export const APP_FAILED_IN_A_ROW = 5;
/** For how long a declared delivery id is known again: a routine's webhook's own. */
export const APP_WEBHOOK_REPEAT_MS = 24 * 60 * MINUTE;
/** What is written down of the calls that are over: the newest of each app, and for how long. Chosen, not yet measured. */
export const APP_WEBHOOK_CALLS = 100_000;
export const APP_WEBHOOK_CALL_DAYS = 30;
/** Calls one page of the record lists. */
export const APP_WEBHOOK_CALLS_SHOWN = 50;
/** What a service is told to wait before it calls again, where the app takes no more. Chosen, not yet measured. */
export const APP_WEBHOOK_RETRY_AFTER_S = 60;

/*
 * Schedules (ADR 0406 §2). A firing's attempts, their waits and how many failed in a row pause it are an App webhook's.
 */

/** Schedules an app declares. Chosen, not yet measured. */
export const APP_SCHEDULES = 50;
/** The shortest and the longest time between two slots of an interval. The shortest is a cron's own. */
export const APP_SCHEDULE_LEAST_MS = MINUTE;
export const APP_SCHEDULE_MOST_MS = 365 * 24 * 60 * MINUTE;
/** A schedule fires within so long after its slot, each always as long after, so that they don't all start at once. */
export const APP_SCHEDULE_SPREAD_MS = MINUTE;
/** A slot nobody looked at for so long was missed, though a firing is still going: it isn't one that this one was slow for. */
export const APP_SLOT_LATE_MS = MINUTE;
/** Firings of one app at work at once, as its executions. Chosen, not yet measured. */
export const APP_FIRINGS_AT_ONCE = 10;
/** What is written down of the firings that are over: the newest of each schedule, and for how long. Chosen. */
export const APP_FIRINGS = 1000;
export const APP_FIRING_DAYS = 30;
/** Firings one page of the record lists, and executions it names of each. */
export const APP_FIRINGS_SHOWN = 50;
export const APP_FIRING_EXECUTIONS_SHOWN = 3;

/*
 * Listeners (ADR 0407). Their time to stop is `APP_COPY_STOP_MS`, and the kills in a row that halt them
 * `APP_KILLS_IN_A_ROW`.
 */

/** Listeners an app declares. Chosen, not yet measured. */
export const APP_LISTENERS = 10;
/** Keys started at once, of one app and of one workspace. Chosen, not yet measured. */
export const APP_LISTENER_KEYS = 50;
export const APP_LISTENER_ORG_KEYS = 200;
/** Characters of a key, of a copy's own line, and of why the app's code stopped one. Chosen. */
export const APP_LISTENER_KEY_CHARS = 200;
export const APP_LISTENER_STATUS_CHARS = 200;
/**
 * How long a key's lease lasts, and how often its server renews it. A server that vanished gives its keys up after it: they
 * start elsewhere within 21 s, 19.6 to 19.9 s as measured. A renewal of 200 keys is one statement of 6 to 9 ms.
 */
export const APP_LISTENER_LEASE_MS = 20 * SECOND;
export const APP_LISTENER_RENEW_MS = 5 * SECOND;
/** A server that couldn't renew cuts its copies off so long before the lease ends, so that no two run. */
export const APP_LISTENER_MARGIN_MS = 5 * SECOND;
/** Copies one server starts in a second, in all and of one app: many keys don't come back at once. Chosen, not yet measured. */
export const APP_LISTENER_STARTS_A_SECOND = 10;
export const APP_LISTENER_APP_STARTS_A_SECOND = 5;
/** The wait after a copy that ended by itself: it doubles, and starts over once one ran `APP_LASTING_MS`. Chosen. */
export const APP_LISTENER_WAIT_MS = SECOND;
export const APP_LISTENER_WAIT_MAX_MS = 5 * MINUTE;
/** Endings in a row, none having run `APP_LASTING_MS`, that halt a key. Chosen, not yet measured. */
export const APP_LISTENER_ENDINGS_IN_A_ROW = 5;
/** A `send`: its message and its answer, and how long its handler has. Chosen, not yet measured. */
export const APP_LISTENER_MESSAGE_BYTES = MiB;
export const APP_LISTENER_MESSAGE_MS = 30 * SECOND;
/** A copy waits for its next message in one question of the server's, asked again after it. */
export const APP_LISTENER_ASK_MS = 25 * SECOND;
/** What is written down of a key: its endings and its log lines, the newest, and for how long. Chosen, not yet measured. */
export const APP_LISTENER_DAYS = 30;
export const APP_LISTENER_ENDINGS = 1000;
export const APP_LISTENER_LOG_BYTES = 16 * MiB;
/** Endings, and batches of log lines, that one page of a key lists. */
export const APP_LISTENER_ENDINGS_SHOWN = 50;
export const APP_LISTENER_LOGS_SHOWN = 100;

/*
 * App files (ADR 0415 §13).
 */

/** One file, as a file of the Drive, and one on a server that keeps files in PostgreSQL, where 8 MiB took 166 ms. */
export const APP_FILE_BYTES = 256 * MiB;
export const APP_FILE_DATABASE_BYTES = 8 * MiB;
/** A zip that `pack` makes. 30 files of 30 MB took 2 to 8 s. Chosen, not yet measured in full. */
export const APP_PACK_BYTES = 1024 * MiB;
/** What a zip holds without its large form. */
export const APP_PACK_FILES = 65_535;
/** The paths of a pack, as they are asked for: 250 bytes each for the most files it holds. Chosen, not yet measured. */
export const APP_PACK_ASK_BYTES = 16 * MiB;
/** What `bytes()` and `text()` give at once: it counts against the process's memory. */
export const APP_FILE_WHOLE_BYTES = 50 * MiB;
/** What one app writes in a day of UTC, copies and zips included. It stops a runaway loop. Chosen, not yet measured. */
export const APP_FILES_WRITTEN_A_DAY_BYTES = 20 * 1024 * MiB;
/** Files of one app. A million are 290 MiB of rows. */
export const APP_FILES = 1_000_000;
/** Files a page of `list` holds. */
export const APP_FILES_LISTED = 1000;
export const APP_FILE_PATH_BYTES = 512;
/** Parts of an app's files the server holds at once while it stores them, 8 MiB each. The rest wait in line. Chosen. */
export const APP_FILE_PARTS_AT_ONCE = 4;
/** For how long the bytes of a file that was replaced stay, for who had begun to read them. Chosen, not yet measured. */
export const APP_FILE_OLD_BYTES_MS = 60 * MINUTE;
/** For how long a deleted file can be restored, outside every count. Chosen, not yet measured. */
export const APP_FILE_DELETED_MS = 7 * 24 * 60 * MINUTE;
/** Deleted files kept of one app: past that the oldest go first, so that a loop that writes and deletes has an end. Chosen. */
export const APP_FILES_DELETED = 1_000_000;
/** Deleted files that one restore brings back, in one transaction: the app's writes wait for it. */
export const APP_FILES_RESTORED = 10_000;
/** Deleted files a page of their list holds. Chosen. */
export const APP_FILES_DELETED_LISTED = 50;
/** An app's files that are read side by side into a zip of them, and what they may come to: held until it is their turn. Chosen. */
export const APP_FILES_ZIPPED_AT_ONCE = 8;
export const APP_FILES_ZIPPED_AT_ONCE_BYTES = 8 * MiB;
/** Folders of an app's files in a page, for a person who takes one out. Chosen. */
export const APP_FOLDERS_LISTED = 100;
/** A write that got nothing for this long was left by a server that ended: longer than any call but a Listener's. Chosen. */
export const APP_FILE_WRITING_MS = 60 * MINUTE;

/** A recording whose words an app asks for: a voice message's own (`VOICE_MAX_BYTES`). */
export const APP_WORDS_BYTES = 25 * MiB;
/** Recordings of one app that this server has heard at once: each is held whole. The rest wait in line. Chosen. */
export const APP_WORDS_AT_ONCE = 2;
/** The longest one is waited for. Chosen, not yet measured. */
export const APP_WORDS_MS = 15 * MINUTE;
/** Whoever has one heard says so this often, and one that nobody said it of for this long is heard again. Chosen. */
export const APP_WORDS_BEAT_MS = 20 * SECOND;
export const APP_WORDS_LEASE_MS = 90 * SECOND;
/** After every engine was away, none is asked about the same recording for this long. Chosen. */
export const APP_WORDS_AGAIN_MS = MINUTE;

/*
 * An app's files on its page (ADR 0415 §5): what one person sees of them, and adds.
 */

/** A reference to a file, or to a folder to add to: it lasts at most so long, and is the same for all made in one step of it. */
export const APP_FILE_REF_MS = 60 * MINUTE;
export const APP_FILE_REF_STEP_MS = 10 * MINUTE;
/** How long after an answer with references its Watch is run again: before the first of them can end. */
export const APP_FILE_REF_FRESH_MS = 40 * MINUTE;
/** Files that one `show` answers for. Chosen, not yet measured. */
export const APP_FILES_SHOWN = 500;
/** Small pictures one person's pages of an app are handed: a gallery of hundreds, and no loop. Chosen, not yet measured. */
export const APP_PAGE_PICTURES_A_MINUTE = 600;
/** Reads of its files that one person's viewer and downloads make: a player asks for each stretch it jumps to. Chosen. */
export const APP_PAGE_FILE_READS_A_MINUTE = 300;
/** Files a person adds at once with a File picker. */
export const APP_PICKED_FILES = 10;
/** Files one person has on their way into one app, those a broken connection left among them. Chosen. */
export const APP_PICKED_OPEN = 30;
/** One a person sends that got nothing for so long is given up: a slow line's parts may go straight to a bucket. Chosen. */
export const APP_PICKED_WRITING_MS = 6 * 60 * MINUTE;
/** Files one person begins to add to one app in a minute. Chosen. */
export const APP_PICKS_A_MINUTE = 60;
/** The longest recording made with a Recorder: a voice message's own (`VOICE_MAX_MS`). It stops there, and is kept. */
export const APP_RECORDING_MS = 5 * MINUTE;
/** The largest sound that is read whole for its length, once: a longer one says it as it plays. Chosen. */
export const APP_SOUND_READ_BYTES = 25 * MiB;
/** Ids whose names a page asks for at once: people, channels, files, wiki pages and tasks. Chosen, not yet measured. */
export const APP_PAGE_NAMES = 50;
/** How often one person's pages of an app ask for names, or for the people a PersonPicker finds. Chosen. */
export const APP_PAGE_LOOKUPS_A_MINUTE = 120;
/** People a PersonPicker is handed at once: past that, what is typed asks for them. Chosen, not yet measured. */
export const APP_PAGE_PEOPLE = 50;
/** Sounds whose length one person's pages of an app ask for. Chosen, not yet measured. */
export const APP_PAGE_SOUNDS_A_MINUTE = 300;

/*
 * The places of the workspace an app reads (ADR 0409 §6).
 */

/** Places one app may hold. Chosen, not yet measured. */
export const APP_PLACES = 50;
/** Reads of one app: a page of a list, of what changed or of a search, one file, one page of the wiki. Chosen. */
export const APP_READS_A_MINUTE = 600;
export const APP_READS_A_DAY = 50_000;
/** Messages, files, wiki pages or tasks that one read answers with. Chosen, not yet measured. */
export const APP_READ_ITEMS = 100;
/** For how long an app may ask what changed since it last did. After that it reads the place anew. Chosen. */
export const APP_CHANGED_DAYS = 30;
/** What `search` finds at once. Chosen. */
export const APP_SEARCH_FOUND = 30;
/*
 * What an app posts in channels (ADR 0409 §10), and the messages its code is told of (ADR 0406 §6). A message's attempts,
 * their waits and how many failed in a row pause their delivery are an App webhook's.
 */

/** Posts of one app, an Integration app's rates. Changes to them, an edit or a deletion, are held to the first as well. */
export const APP_POSTS_A_MINUTE = 30;
export const APP_POSTS_A_DAY = 2000;
/** A post's text: a person's message's. */
export const APP_POST_CHARS = 100_000;
/** Files on one post, each as large as the app keeps one. Chosen, not yet measured. */
export const APP_POST_FILES = 10;
/**
 * What an app makes in the workspace (ADR 0409 §9): what one writes of its files, pages and tasks in a minute, new, changed
 * or deleted, and how many it makes in a day (UTC). Chosen, not yet measured.
 */
export const APP_MADE_A_MINUTE = 60;
export const APP_MADE_A_DAY = 2000;
/** Messages one app is told of in a minute, and at once. Chosen, not yet measured. */
export const APP_MESSAGES_A_MINUTE = 600;
export const APP_MESSAGES_AT_ONCE = 10;
/** For how long a message waits for an app that is stopped. Past that its code is told that some are missing. Chosen. */
export const APP_MESSAGE_DAYS = 7;

/** Days of counts of an app's reads that are kept: what its Reach tab draws, and one more. */
export const APP_READ_DAYS_KEPT = 15;

/** Lent views of one app: the people whose name it may read in (ADR 0409 §7). Chosen, not yet measured. */
export const APP_VIEWS = 200;
/** Days that a person's own list of what an app read in their name goes back. Chosen, not yet measured. */
export const APP_VIEW_READ_DAYS_KEPT = 90;

/*
 * The work an app gives an agent (ADR 0409 §12). Each is chosen, not yet measured.
 */

/** Of a hundred of an agent's monthly budget, what its manager may let one app spend, and what it starts at. */
export const APP_AGENT_SHARES = [5, 10, 25, 50, 100] as const;
export const APP_AGENT_SHARE = 10;
/** What one agent works on at once for one app, and what may stand in line for it behind that. */
export const APP_ASSIGNMENTS_AT_ONCE = 3;
export const APP_ASSIGNMENTS_IN_LINE = 1000;
/** Answers sent back for not fitting their schema: the next one that doesn't is the end of it. */
export const APP_ASSIGNMENT_MISFITS = 2;
export const APP_ASSIGNMENT_BRIEF_CHARS = 100_000;
/** Files a brief lends, or an answer brings, and how large each may be. */
export const APP_ASSIGNMENT_FILES = 10;
export const APP_ASSIGNMENT_FILE_BYTES = 50 * 1024 * 1024;
/** The JSON Schema of an answer, and an answer, each as JSON. */
export const APP_ASSIGNMENT_SCHEMA_BYTES = 32 * 1024;
export const APP_ASSIGNMENT_ANSWER_BYTES = 256 * 1024;

/*
 * What apps use, counted (ADR 0413 §3). Its times are chosen, not yet measured.
 */

/** How often a server writes down what it counted, and asks the App sandbox for what it did. */
export const APP_USAGE_WRITTEN_MS = 5_000;
/** Days of counts that are kept: a year, and what a month's look back of it takes. */
export const APP_USAGE_DAYS_KEPT = 400;
/** For how long the last batch of an App sandbox that ended is remembered. */
export const APP_SANDBOX_BATCH_DAYS = 30;
/** Of a workspace's computing a day: from there on whoever manages its apps is told. */
export const APP_COMPUTING_NEAR = 0.8;

/*
 * Visits (ADR 0411): an app's code drives a browser on a connected computer. The computer's runner holds them, whatever
 * the server asks. A Visit types and clicks at a person's pace: fifty commands took 22 s.
 */

/** How long one lasts, how long it stays open with no command, and what it takes. Chosen, not yet measured. */
export const APP_VISIT_MS = 15 * MINUTE;
export const APP_VISIT_IDLE_MS = 10 * MINUTE;
export const APP_VISIT_COMMANDS = 1000;
/** What an agent in a Visit does at once at most: presses of a key, and how long it holds a button. Chosen, not yet measured. */
export const APP_VISIT_PRESSES = 100;
export const APP_VISIT_HOLD_MS = 30 * SECOND;
/** The lines it reads of a page at once. Chosen, not yet measured. */
export const APP_VISIT_SCREEN_LINES = 5000;
/** A Visit that waits for a person, or for an agent to come to it, and one of them has (ADR 0411 §6). */
export const APP_HAND_OFF_MS = 24 * 60 * MINUTE;
/** What its card says the browser waits for, in characters. Chosen, not yet measured. */
export const APP_HAND_OFF_CHARS = 500;
/**
 * One that holds a certificate (ADR 0411 §9), whose key is on the computer for as long: with nobody at it, whoever has it and
 * whoever watches, and while it waits for somebody to come. Chosen, not yet measured.
 */
export const APP_VISIT_CERTIFICATE_IDLE_MS = 2 * MINUTE;
export const APP_HAND_OFF_CERTIFICATE_MS = 10 * MINUTE;
/** A certificate as it goes to the computer, packed with whoever signed it. Measured: the largest `APP_CERTIFICATE_BYTES` takes fits. */
export const APP_VISIT_CERTIFICATE_BYTES = 192 * KiB;
/** Without the picture this long, whoever has control lost it: another may come. Chosen, not yet measured. */
export const APP_HAND_OFF_AWAY_MS = 2 * MINUTE;
/** How often a server asks the computer whether the browser of one that waits is there still. Chosen, not yet measured. */
export const APP_HAND_OFF_LOOK_MS = 30 * SECOND;
/** How long a Step waits for a free browser, where its own time lets it. Chosen, not yet measured. */
export const APP_VISIT_WAIT_MS = 5 * MINUTE;
/**
 * Work that waits for a computer that is off (ADR 0411 §12). As the computer comes back, the pieces of an app that are
 * tried at once, no more than the browsers it may have there: what is left stays where it is. One that found it off all the
 * same is tried again after so long. After an hour the app's owner is told, and each day after that
 * (`APP_HALTED_REMIND_MS`).
 */
export const APP_AWAY_BACK_AT_ONCE = 4;
export const APP_AWAY_AGAIN_MS = 10 * SECOND;
export const APP_AWAY_TOLD_MS = 60 * MINUTE;
/** A navigation, and then it is stopped: a page that asked for a certificate failed by itself after 30 s. */
export const APP_VISIT_NAVIGATION_MS = 30 * SECOND;
/** How long an element is waited for, and the most `waitFor` may ask for. Chosen, not yet measured. */
export const APP_VISIT_ELEMENT_MS = 10 * SECOND;
export const APP_VISIT_ELEMENT_MAX_MS = 5 * MINUTE;
/** One `all`: 1,000 rows were 76 KB. The bytes hold for a text and a piece of markup too. */
export const APP_VISIT_ROWS = 1000;
export const APP_VISIT_READ_BYTES = 256 * KiB;
/** In characters: a selector or a name, an address, a value that is filled in. Chosen, not yet measured. */
export const APP_VISIT_TARGET_CHARS = 2000;
export const APP_VISIT_URL_CHARS = 8000;
export const APP_VISIT_TEXT_CHARS = 100_000;
/** The attributes one `all` asks for, and the sites of one browser. Chosen, not yet measured. */
export const APP_VISIT_ATTRIBUTES = 20;
export const APP_VISIT_SITES = 50;
/** The tabs a page may have open, past which a new one is closed, and the frames looked in. Chosen, not yet measured. */
export const APP_VISIT_TABS = 10;
export const APP_VISIT_FRAMES = 50;
/**
 * The commands one try of a Step keeps in its log, the last, where it failed, and of an element's name the characters.
 * Chosen, not yet measured.
 */
export const APP_VISIT_LINES = 1000;
export const APP_VISIT_LINE_CHARS = 200;
/**
 * One file between a page and the app's files, `APP_FILE_BYTES` at most: for the site to send all of it, and again for it to
 * go between the computer and the server. The largest took at most 12 s each way on one computer; a slow link is not measured.
 */
export const APP_VISIT_FILE_MS = 5 * MINUTE;
/** The browser profiles an app keeps on one computer: past either, the one used longest ago goes. Chosen, not yet measured. */
export const APP_VISIT_PROFILES = 500;
export const APP_VISIT_PROFILE_BYTES = 5 * 1024 * MiB;
/** The key by which an app's code knows a profile, in characters. Chosen, not yet measured. */
export const APP_VISIT_PROFILE_KEY_CHARS = 200;
/** A typed secret is masked wherever its exact text comes back. One with fewer characters would mangle ordinary words. */
export const APP_VISIT_SECRET_LEAST = 4;
/** System mode: an app's worker with no Visit ends after this long, and gives its memory back. */
export const APP_WORKER_IDLE_MS = 10 * 60_000;
/** Of the browsers a computer takes at once, what one app's Visits may have: half, and 2 where it takes 2. */
export const appVisitsAtOnce = (browsers: number) => Math.min(browsers, Math.max(2, Math.floor(browsers / 2)));

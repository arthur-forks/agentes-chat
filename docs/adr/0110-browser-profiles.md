# 0110. Browser profiles: named, shared logins that agents are granted

- Status: Accepted (phase 1 built: single mode, the server, the web and the phone's list)
- Date: 2026-11-01
- Amends: ADR 0040 §4 ("one browser per agent" becomes "one own browser per agent, plus the profiles it is granted"), ADR 0057 (a system-mode runner refuses profiles until phase 2)
- Code: `packages/engine/src/browser/profiles.ts` (CRUD, grants, the turn, a person's control), `browser/tools.ts` (`browser_profile`, `runBrowserProfile`, the turn on every command, `profile_busy`, the lost-turn look), `browser/live.ts` (the live view keyed `profile:<id>`), `runs.ts` (`releaseProfileTurns`), `tools/permission.ts` (a profile as a `request_permission` unit), `apps/server/src/routes/app/browser-profiles.ts`, `apps/server/runner/browser.ts` and `handlers.ts` (`handleProfileBrowser`), `packages/adapters/src/machine-protocol.ts` (`BROWSER_PROFILE_PROTOCOL` 34), migration 0160, web `components/browser/BrowserProfiles.tsx` and the agent's browser dialog in `pages/agent/Work.tsx`, phone `ProfilesSection` in `MachineScreen.tsx` and `ProfileLoginScreen.tsx`

## Context

A workspace wants several agents to share one login (five bots on one company WhatsApp; WhatsApp links at most four devices, so each agent logging in on its own can't work). Letting an agent manage Chrome profiles itself on its desktop fails where it matters: in system mode another agent's profile is unreadable by design, nothing says which agent may use which login, and the fast `browser_*` tools only ever open the agent's own profile.

## Decision

1. **A profile is a workspace object on one computer** (`browser_profiles`: name unique among live profiles ignoring case, `machine_id` set once). Who may use it is a join table (`browser_profile_grants`, cascading with the agent and the profile), and each agent may have a default (`agents.browser_profile_id`; null is its own browser). A new profile is granted to nobody until chosen, and "all tools" never covers one.
2. **Permissions.** Any member sees the list (names and who may use each). Creating, renaming, choosing the agents and deleting take `manage_connectors`, and only for agents the person may edit (`manage_agents` or their own). Driving it (Fazer login, opening a site) also takes `control_computers`. Watching it live: its drivers and the owners of the agents granted it, never the person behind a run (a profile shows a whole account). An agent's owner chooses its default among the profiles it has and asks for another ("Pedir mais um perfil", a `browser_profile_request` inbox line for the people who grant), never grants one. The agent itself asks through `request_permission`, where each profile it lacks is a unit (`browser-profile:<id>`), decided by admins as every request is. Audit rows: `browser_profile.created`, `.renamed`, `.granted`, `.revoked`, `.default_set`, `.control`, `.deleted`.
3. **One driver at a time: the turn.** Every command in a profile takes or renews the turn (`held_by_run_id`, `held_by_agent_id`, `held_until`, `held_since`) in one UPDATE that also checks the grant. There is no cache: a revoke on any replica refuses the very next command. The turn lasts 2 minutes past the last command and ends with the run (`transitionRun` to a final state). Another agent's command waits up to 60 s (polling each second), then answers `profile_busy` with who holds it and since when; the waiting card says so (`agent.browser.waiting`). A revoke or a delete sends the run back to its own browser with the reason.
4. **A command whose run lost the turn is not run.** A run that held the profile before and finds that someone else took it since (`agent_runs.browser_profile_turn_at`, and `held_since` reset on a new holder) doesn't send its command: it looks at the page and answers with it, so an approved "send" never lands in another chat. A new turn also forgets what the run knew of the page.
5. **A person's control is the same turn.** Fazer login takes the turn for the person (`held_by_user_id`), from an agent too, never from another person, and starts the profile's Chrome. Watching renews it; Devolver ends it, and a person who left lets it lapse after 2 minutes. The live view, the input and the hand-back reuse the agent browser's machinery with the key `profile:<id>` in place of an agent's id (frames from the runner carry it), and the person's control reads as a take over in the same shape. No `browser_handoffs` row: the profile row is the record, and the audit row says who took it.
6. **One switch tool.** `browser_profile({ name })` (or `"own"`) sets the run's browser (`agent_runs.browser_profile_id` / `browser_profile_own`); every `browser_*` call then goes to that profile's computer and session. "What you can do" lists the agent's browsers by name. Files stay out in phase 1: `browser_upload` and `browser_screenshot` are refused in a profile, since its folder isn't the agent's.
7. **The runner keys sessions by profile.** A `browser.*` op with `profile: { id }` (protocol 34) runs in the session `profile:<id>`: one Chrome per profile in `<runner home>/browser-profiles/<id>`, outside every agent folder, with the existing warm start, idle stop, crash cleanup and command queue. A profile's Chrome is always headless (a desktop request is ignored and Browser on the desktop is refused): on an agent's display its own tools could read the shared account. Before a Chrome starts, stale `Singleton*` lock files are removed unless a Chrome this runner recorded still holds the folder, so a profile restored onto another computer opens. `browser.profile.delete` stops its Chrome and removes its folder. The desktop app's tray doesn't list profiles.
8. **Single mode only in phase 1, hidden elsewhere.** On a system-mode computer (every Cloud computer) the feature doesn't exist: no "Perfis do navegador" on its page (web and phone), no profile choice in the agent's browser dialog, no `browser_profile` tool or profile lines in the prompt, no chip, no grant through `request_permission`. Decided per computer from the mode the runner reported (`machines.executors.mode`, trusted from the first hello), so a workspace with both kinds shows profiles only on its single-mode ones. Behind the hidden UI the server refuses every profile call about such a computer (400 `browser_profile.system_mode`) and lists none of its profiles, and the runner refuses every op with a profile. "Atualize o computador" (a runner older than protocol 34) shows only on a single-mode computer. On a single-mode computer the grant decides which agents are offered a profile; an agent with a terminal runs as the same user and could reach the folder anyway, and the page says that too. Phase 2 gives each profile its own OS user (`ap-<id8>`), worker and port pair.

## Consequences

- A profile's Chrome counts toward the computer's live browser cap like an agent's.
- No fairness rule: a holder keeps the turn until its run ends or 2 idle minutes. A queue (or a "hand over after 5 minutes when someone waits") comes if a long holder starves others.
- Agents never answer an outside channel on their own: no always-open profile and no watcher. A routine a person set up ("every 5 minutes, answer the shop's chats") opens it when it runs.
- Left for later: phase 2 (system mode, a Cloud pin of the runner), uploads and shared screenshots in a profile, "Sair de todas as contas", backups of closed profiles, phone creation and grants, the profile chip on the phone's cards, a per-profile manager.

## Addendum (2026-12-21): a Workspace app's browser profiles

Proposed with ADR 0411, whose status says where the code is. A Workspace app's code drives a browser in a Visit, and keeps one sign-in for
each record of its own. Those are browser profiles too, kept on the runner as this ADR keeps them, and they are not
the workspace's shared profiles.

1. **By a key of the app's own.** A Visit names its profile by a key the app chooses. The profile is made on first
   use, and the app's code deletes it. All of an app's profiles go with the app.
2. **No grants (§1, §2).** No agent can be granted an app's profile or use one. A person opens one only through a
   Visit's hand-off or by watching it.
3. **On the runner (§7).** On a computer not in system mode an app's profile is a session keyed by profile, as here. The
   workspace's list shows it under the app's name, with deleting it as the only action. Its folder is named by an id the
   runner makes, never by the app's key. The server keeps no list of them: it asks the computer as somebody who looks after
   it opens its page (`visits/kept.ts`), and one that is away is shown as away. All of an app's can be deleted then too,
   and go once it is back. As §8 says of the shared ones, an agent with a terminal on such a computer runs as the same OS
   user and could reach the folders. The page says so.
4. **System mode (§8).** The runner's refusal is lifted for an app: its profiles are folders in the home of an OS
   user of the app's own (ADR 0057, addendum of 2026-12-21). Phase 2 for the workspace's shared profiles is not
   changed by this.
5. **The cap** of live browsers counts an app's browsers, as it counts a shared profile's. An app's kept profiles
   are also capped by number and by bytes, the one used longest ago removed first (ADR 0413).

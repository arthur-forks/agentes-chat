# 0416. Languages and words for apps: one language per app, the product's own words in every language it ships

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0122 (fourteen languages, English as the source), ADR 0016 (what a workspace connects is called an
  app, addendum of 2026-12-13), ADR 0060 (native mode)
- Code: the first strings are `settings.workspaceApps`, whether apps run on this server (ADR 0402, 0404),
  `settings.import.apps`, the download of an app's tables (ADR 0404) and files (ADR 0415), `errors.workspaceApps`, why a change was not
  built (ADR 0412), `chat.workspaceApp`, the card of an app under a reply, `workspaceApps`, an app's page and what
  stands in its place, with a refused call's sentences (§8) and the line that says it has a new Version (ADR 0410 §4),
  the sidebar's section and the page that lists a person's apps, and what is offered of its tools to agents
  (`workspaceApps.tools`, ADR 0409), `audit.change.workspaceAppTool`, who may use an app and what it asks
  (`workspaceApps.share`, `workspaceApps.reach` and `audit.change.workspaceAppReach`, ADR 0401, with its outside hosts,
  ADR 0408), its accounts (`workspaceApps.accounts` and `audit.change.workspaceAppAccount`, ADR 0408 §7) with
  signing in at a service and the workspace's Sign-in clients (`workspaceApps.signIn`, `workspaceApps.clients` and
  `audit.change.workspaceAppSignInClient`, ADR 0408 §6), the apps on a Vault
  item (`vault.apps`, ADR 0144), an app's manage page (`workspaceApps.manage`, ADR 0401 §5, with its deleted files and the zip of one folder, ADR 0415, and `audit.change.workspaceAppFiles`), an app's Versions, going live and going back (`workspaceApps.versions` and
  `audit.change.workspaceAppVersion`, ADR 0403 §6 and §13), why an app is Paused or that it is Archived
  (`workspaceApps.standing`, `.act`, `.pausedNotice`, `audit.change.workspaceAppState` and `.workspaceAppPaused`), what goes and stays as one is deleted
  (`workspaceApps.deleting`, §11),
  what an app notifies, its mute and the row past a day's limit (`workspaceApps.notices`, `workspaceApps.share.notifies`
  and `audit.change.workspaceAppNotified`, ADR 0409 §11), its Halted executions and what is in flight as a Version goes
  live (`workspaceApps.halted`, `workspaceApps.versions.flight` and `audit.change.workspaceAppExecutions`, ADR 0405),
  what it does and did, with the platform's words for why something failed (`workspaceApps.activity`, ADR 0405 §10 and
  §11), its App webhooks and its schedules (`workspaceApps.webhooks`, `workspaceApps.schedules`,
  `audit.change.workspaceAppWebhook` and `audit.change.workspaceAppSchedule`, ADR 0406), what it keeps running
  (`workspaceApps.listeners`, `errors.workspaceApps.listener*` and `audit.change.workspaceAppListener`, ADR 0407 §10),
  what apps use, the limits they meet and the two notices about them (`workspaceApps.usage`, `.limits`, `.limitNotice`,
  `.nearNotice` and `errors.workspaceApps.appsLimit`, ADR 0413), a person's own
  account for an app, on the card before its page, its strip and their settings (`workspaceApps.lending`,
  `settings.section.lent` and `audit.change.workspaceAppOwnAccount`, ADR 0408 §7, ADR 0409 §8), what they can see, lent on
  the same card, with what was read of it (`workspaceApps.lending.view` and `audit.change.workspaceAppOwnView`, §10,
  ADR 0409 §7), the places of the
  workspace it reads and "Apps here" (`workspaceApps.reads`, `share.app` and `audit.change.workspaceAppFile`, ADR 0409 §6),
  adding files to an app from its page (`workspaceApps.files`, §13),
  its posts in a channel, on the post itself and on what asks to make them (`workspaceApps.posts`,
  `audit.change.workspaceAppPost` and `.workspaceAppMessages`, ADR 0409 §10, ADR 0406 §6), an account the app signs in to
  by itself, and what its code never took of one (`workspaceApps.reach.accountHeld`, `workspaceApps.accounts` and
  `workspaceApps.activity.needs`, ADR 0408 §8), the browser profiles it keeps on a computer (`browser.profiles.kept` and
  those after it, ADR 0110), a Version's page opened as a test and what its runs did (`workspaceApps.test`, ADR 0412 §9
  and §10), and `skills.guide`, the
  Building guide on Skills. The kit's own words are `appKit`, handed to the page in the
  viewer's language with the app's in its document (`packages/client/src/lib/workspace-app-page.ts`). The rule for
  builders is in the Building guide (`packages/app/skills/SKILL.md`, "What people read"). The app's language is
  checked as it is built (`packages/adapters/src/app-sandbox/build/declaration.ts`). None of the rest is written yet.
  Where the decision already names a place: the product's strings in `packages/i18n/src/en.ts`, `pt-BR.ts` and
  `locales/*.json`, which `packages/i18n/test/locales.test.ts` holds to English, and the marks its copy may not use in
  `packages/i18n/test/plain-marks.test.ts`. The app's language is a field of the Declaration (ADR 0403).

## Context

The product ships fourteen languages (ADR 0122). English is the source of every string, Brazilian Portuguese is
written by hand, and twelve more are translated. A test fails when a language people can pick misses a key. A
language is each person's own, and a workspace has none.

A Workspace app (ADR 0401) puts two kinds of words in front of people. The first are its own, which an agent wrote:
its name and description, its tools' titles, the labels on a request for Reach, its notifications, its posts and its
error messages. The second are the product's around it: the App kit's words inside a page (ADR 0410), and every
screen that builds, approves, manages, pauses and deletes an app.

Two things were open. The first was whether the platform gives an app a way to carry its words in several languages.
The question was first asked for two languages, Portuguese and English, and the product has fourteen. The second was
the product's own copy. The other ADRs of this set say what a screen tells a person and leave the sentence to be
written: what a refused call says, why an app is Paused, what a person lends, what deleting takes. And the screens
drawn so far said one thing in several ways: a Paused app's notice in three wordings, asking someone else in five,
the button that makes a Version live in four.

The word "app" is also taken on screen. When this was decided some screens called a Connector an app. Since then the
product calls everything a workspace connects an app, in every language (ADR 0016, addendum of 2026-12-13): Settings
has "Apps" for what is connected, the catalog is the "app store", and the sidebar carries the store's icon.

## Decision

### 1. One language per app

- In the first version an app's own words are written in one language and shown as written everywhere the product
  shows them: its name and description, a tool's title, a Need's label, an account field's label, the labels on an
  approval card, a notification's title, its posts and its error messages.
- An app's tool titles are never rewritten in the reader's language by the workspace's model, as a Connector's tool
  names are (`packages/engine/src/tool-label-words.ts`).
- There are no translation catalogs. The platform gives an app no way to carry one string in several languages.
- The viewer's language is still given to the page (ADR 0410), and the caller's language to code as a page is given
  it (ADR 0403). An app that wants to can branch on it.
- The App kit's own words stay in the viewer's language (ADR 0410).
- A refusal's message follows the same line. The platform's comes in the viewer's language (§8). The app's own, the
  code `app_error`, comes as written.

### 2. The app says its language

- The Declaration names the app's language (ADR 0403) under the key `language`. Any language can be named, not only the
  product's fourteen. Every app names one, and a build without it fails.
- The page's document carries that language.
- Agents are told which language the app speaks (ADR 0409).

### 3. What the builder is told

- The Building guide says to write everything people read in the language of the person who asked, unless they say
  otherwise (ADR 0409).
- Tool descriptions and App skills are in whatever language the builder writes.

### 4. The product's own copy for apps

- **English is the source.** Every new key exists in all fourteen languages. Portuguese is written by hand and the
  twelve others are translated from the English (ADR 0122).
- **The product's existing copy rules apply**: short sentences, no semicolon, no dash, no exclamation mark, buttons
  that start with a verb, sentence case, and "você" in Portuguese.
- **The words drawn in the accepted prototypes are the English source**, unless this ADR changes them.
- **Only the sentences whose meaning is delicate are fixed here**, in English and Portuguese: §6 to §13. The rest is
  §14.

### 5. What a Workspace app is called on screen

- "Workspace apps" ("Apps do workspace") is the name in the sidebar's heading and wherever other kinds of app are near:
  Settings, the roles screen, the audit log and the Vault. "Apps" alone is Settings' word for what is connected (ADR
  0016, addendum of 2026-12-13).
- "app" alone is the word inside an app's own screens.
- An app with tools and no page is listed under "Made in this workspace" in Settings › Apps.
- Existing labels that call a Connector an app stay as they are.

### 6. The terms in English and Portuguese

| Term | English on screen | Portuguese |
| --- | --- | --- |
| Reach | Reach, "What it may reach" | Alcance, "O que ele pode alcançar" |
| Lent view | "read in your name" | "ler em seu nome" |
| Draft, Paused, Archived | Draft, Paused, Archived | Rascunho, Pausado, Arquivado |
| App hold | "Paused by agentes.chat" | "Pausado pelo agentes.chat" |
| Version, live | Version 8, live, "Make it live" | Versão 8, no ar, "Colocar no ar" |
| App package | App package | Pacote do app |
| Durable execution, Step | Execution, Step | Execução, Etapa |
| Halted | Halted | Parada |
| "Needs a person" | Needs a person | Precisa de alguém |
| Listener | Listener | Listener |
| Visit | Visit | Visita |
| App account | account | conta |
| Sign-in client | Sign-in client | Cliente de login |
| Not bound | Not bound | Sem vínculo |
| App skill, Building guide | App skill, Building guide | Skill do app, Guia de construção |
| App conversation | App conversation | Conversa do app |
| Test run, Test database | Test run, test data | Teste, dados de teste |
| App files | Files | Arquivos |
| Workspace limit | Workspace limit | Limite do workspace |

- Guard and Instance setting never show to people.
- "Version" takes a capital in every sentence.
- "Parada" is the Portuguese for Halted. Routines already use the same word for a run a person stopped.
- Sizes read "MB" on screen, though the limits are counted in MiB (ADR 0413).

### 7. Where the screens drew one thing in several ways

| Thing | The words that stand |
| --- | --- |
| Paused by a person | "Paused by {name}." and "People can read it. Nothing can be changed and it does nothing by itself." |
| Asking someone else | "Ask {owner}" when one person can act, otherwise "Ask someone who manages apps". "Admin" goes. |
| Going live | "Make it live", "Review and make live" when a review comes first, and "Make Version {n} live?" as the dialog's title |
| Groups on a request | "Accounts", "Outside addresses", "Webhooks", "Keeps running", "In the workspace", "For agents" |
| The list of a person's reads | "What it read in your name" |
| No Sign-in client | "This workspace has no Sign-in client for {host} yet." |
| A paired number in a test | "{number} is paired for this test only.", or "A number paired here is for this test only." before one is paired |
| A browser on a request | "Use a browser on the computer {computer}, on {host}. It is a full browser. Only the page's own address is checked." |
| A locked button | "locked", never "held". Its reason is `paused`'s sentence (§8) |
| Full storage | "The workspace's storage is full", as the product says today. An app at its own limit has "This app's data is full" |

Three pause reasons the screens had made up go: a monthly limit, a size limit and a count of calls. None is a reason
the platform pauses an app for (ADR 0401).

### 8. The sentence for each refusal code

This is what a person reads when a call is refused. The list of codes is closed and has 38: the App kit's (ADR
0410), the Authoring package's (ADR 0403), a Visit's (ADR 0411), the socket relay's (ADR 0408) and the limits' (ADR
0413). 37 have a sentence here, two of them a second for a special case, and `app_error` shows the app's own words.
`{…}` is filled in.

The codes that a page can meet today have their sentences in all fourteen languages, and
`packages/client/test/workspace-app-page.test.ts` holds the closed list to them. `not_lent` has a second one, for a
person's own App account (`reason` `account`): "You have not let this app use your account {what}." / "Você não deixou este
app usar a sua conta {what}." Its first one, of a Lent view (`reason` `view`), names neither the app nor what was read, for
a view is lent as a whole and the page says whose it is. `no_browser` has one more
for each reason that isn't a wait: the computer's switch is off, it is offline or paused, its app is too old, or it can't
serve apps yet. 2 more belong to parts that aren't built, and get theirs with the part: `step_failed` and
`field_masked`. Until then one of them would read as `failed`.

| Code | English | Portuguese |
| --- | --- | --- |
| `unknown_tool` | This app has no such tool. | Este app não tem essa ferramenta. |
| `invalid_input` | What was sent is not what this tool takes. | O que foi enviado não é o que esta ferramenta aceita. |
| `not_a_read` | Only a read can be kept fresh. | Só uma leitura pode ser mantida atualizada. |
| `denied` | The app doesn't allow this. | O app não permite isso. |
| `too_many_watches` | A page can keep at most 20 reads fresh. | Uma página mantém no máximo 20 leituras atualizadas. |
| `message_too_large` | This is larger than the app takes at once. | Isto é maior do que o app aceita de uma vez. |
| `answer_too_large` | The answer was too large to show. | A resposta ficou grande demais para mostrar. |
| `not_lent` | You have not let this app read the workspace in your name. | Você não deixou este app ler o workspace em seu nome. |
| `paused` | This app is paused. Nothing can be changed until it is resumed. | Este app está pausado. Nada pode ser alterado até ser retomado. |
| `updating` | This app is being updated. Try again in a moment. | Este app está sendo atualizado. Tente de novo em instantes. |
| `unreachable` | The app did not answer. Try again. | O app não respondeu. Tente de novo. |
| `timed_out` | This took too long and was stopped. | Isto demorou demais e foi interrompido. |
| `needs_approval` | {what} is not approved yet. | {what} ainda não foi aprovado. |
| `failed` | The app's code failed. | O código do app falhou. |
| `not_bound` | {name} is not bound to anything yet. | {name} ainda está sem vínculo. |
| `host_not_approved` | The app is not approved to call {host}. | O app não tem aprovação para chamar {host}. |
| `needs_reconnect` | The account {name} needs reconnecting. | A conta {name} precisa reconectar. |
| `read_only` | This call may only read. | Esta chamada só pode ler. |
| `sql_refused` | The app's data refused a statement: {what}. | Os dados do app recusaram um comando: {what}. |
| `sql_error` | A statement on the app's data failed. | Um comando nos dados do app falhou. |
| `ambiguous_columns` | Two columns of an answer have the same name. | Duas colunas de uma resposta têm o mesmo nome. |
| `store_full`, with `what` the workspace's storage | The workspace's storage is full. | O armazenamento do workspace encheu. |
| `store_full`, with `what` the app's own limit | This app's data is full. | Os dados deste app encheram. |
| `step_failed` | The step {name} failed. | A etapa {name} falhou. |
| `not_running`, of a Listener or of an execution that ended | What this was sent to isn't running. | Quem deveria receber isto não está rodando. |
| `stopping` | The app is stopping and takes nothing new. | O app está parando e não aceita nada novo. |
| `too_many_sockets` | The app has too many connections open. | O app tem conexões abertas demais. |
| `redirected` | {host} sent the call elsewhere ({status}), and it was not followed. | {host} mandou a chamada para outro lugar ({status}), e ela não foi seguida. |
| `scheme_refused` | This certificate cannot sign that way. | Este certificado não assina desse jeito. |
| `handshake_failed` | The connection to {host} could not be opened. | Não deu para abrir a conexão com {host}. |
| `navigation_stalled` | {address} did not finish loading. | {address} não terminou de carregar. |
| `navigation_stalled`, with a certificate | The page may be asking for a certificate from outside the account's addresses. | A página pode estar pedindo um certificado de fora dos endereços da conta. |
| `insecure_address` | A Visit opens only https addresses. | Uma Visita só abre endereços https. |
| `element_not_found` | Not there after {n} s. | Não apareceu depois de {n} s. |
| `field_masked` | That field holds a typed secret and cannot be read. | Esse campo guarda um segredo digitado e não pode ser lido. |
| `visit_expired` | The Visit's browser was closed. | O navegador da Visita foi fechado. |
| `no_browser` | No browser was free in time. | Nenhum navegador ficou livre a tempo. |
| `rate_limited` | Too many at once. Try again in {seconds} s. | Muitas de uma vez. Tente de novo em {seconds} s. |
| `limit_reached` | The app reached a limit: {what}. | O app chegou a um limite: {what}. |

### 9. Paused, on hold and Archived

The notice on an app's page (ADR 0401, ADR 0414).

| Where | English | Portuguese |
| --- | --- | --- |
| Paused by a person | Paused by {name}. People can read it. Nothing can be changed and it does nothing by itself. | Pausado por {name}. Dá para ler. Nada pode ser alterado e ele não faz nada sozinho. |
| Paused at the day's computing limit | Paused by agentes.chat until tomorrow. The workspace's apps used today's computing limit. | Pausado pelo agentes.chat até amanhã. Os apps do workspace usaram o limite de processamento de hoje. |
| Paused for being ended again and again | Paused by agentes.chat. Its code kept being ended for using too much memory or computing. | Pausado pelo agentes.chat. O código dele era encerrado toda vez por usar memória ou processamento demais. |
| Its Listeners Halted first, told to its owner (ADR 0407 §6) | The Listeners of {app} are halted. Its code used too much memory 5 times in a row. (or: Its code computed for too long 5 times in a row.) | Os Listeners de {app} estão parados. O código usou memória demais 5 vezes seguidas. (ou: O código processou por tempo demais 5 vezes seguidas.) |
| Needs an update | Paused by agentes.chat. It needs an update. It was built for a version of agentes.chat that is no longer kept. Ask the builder to rebuild it. | Pausado pelo agentes.chat. Ele precisa de uma atualização. Foi feito para uma versão do agentes.chat que não é mais mantida. Peça a quem construiu para refazer. |
| A Draft whose owner left | Paused by agentes.chat. The person who owned it left the workspace. It is now {name}'s, who can resume it. | Pausado pelo agentes.chat. Quem era dono dele saiu do workspace. Agora é de {name}, que pode retomar. |
| A Draft whose owner is blocked, or is deleting their account | Paused by agentes.chat. Its owner cannot use this workspace right now. | Pausado pelo agentes.chat. Quem é dono dele não pode usar este workspace agora. |
| Its database failed a check | Paused by agentes.chat. Its data did not pass a safety check. It comes back by itself when it does. | Pausado pelo agentes.chat. Os dados dele não passaram em uma verificação de segurança. Ele volta sozinho quando passarem. |
| Its files are missing from the storage | Paused by agentes.chat. Some of its files are missing from the storage. It comes back by itself once they are restored. | Pausado pelo agentes.chat. Faltam arquivos dele no armazenamento. Ele volta sozinho quando forem restaurados. |
| The workspace on hold | {workspace} is on hold, so every app is paused. People can read this one. Nothing can be changed. | {workspace} está em espera, então todos os apps estão pausados. Dá para ler este. Nada pode ser alterado. |
| App hold, shown | Paused by agentes.chat. Its owner, {name}, was told. | Pausado pelo agentes.chat. O dono dele, {name}, foi avisado. |
| App hold, silent | Paused by agentes.chat. | Pausado pelo agentes.chat. |
| Archived | Archived by {name} on {date}. Nothing runs and nobody sees it. Its data is kept. | Arquivado por {name} em {date}. Nada roda e ninguém vê. Os dados ficam guardados. |

### 10. Lending a view and taking it back

The card a person sees before an app's page opens, and the dialog in their own settings (ADR 0409).

| Where | English | Portuguese |
| --- | --- | --- |
| The card's title | Let {app} read in your name? | Deixar {app} ler em seu nome? |
| What it reads | It reads what you yourself can see, short of your direct conversations. It only reads, and you can take this back. | Ele lê o que você pode ver, menos as suas conversas diretas. Ele só lê, e você pode voltar atrás. |
| What others see | Everyone who uses the app may see what it shows from there. Whoever manages apps can download its data. Copies may remain after you take it back. | Quem usa o app pode ver o que ele mostrar a partir daí. Quem gerencia apps pode baixar os dados dele. Cópias podem ficar depois que você voltar atrás. |
| The two levels | While I use it, Also when I'm away | Enquanto eu uso, Também quando eu não estiver |
| How far back | From now on, With its history | Daqui para frente, Com o histórico |
| The buttons | Allow, Not now | Permitir, Agora não |
| The strip after "Not now" | {app} reads nothing of the workspace in your name. Some of this page stays empty. Review | {app} não lê nada do workspace em seu nome. Parte desta página fica vazia. Revisar |
| Taking it back, title | Stop {app} reading in your name? | Parar de deixar {app} ler em seu nome? |
| Taking it back, body | It stops reading at once. Copies it already made may remain in its data. | Ele para de ler na hora. Cópias que ele já fez podem ficar nos dados dele. |
| Taking it back, buttons | Take it back, Keep it | Retirar, Manter |
| Its name, on the card and in the settings | What you can see | O que você pode ver |
| The card's title, when it asks for accounts too | What {app} asks of you | O que {app} pede a você |
| The list of what was read | What it read in your name. The last 90 days. Only you can see this. | O que ele leu em seu nome. Os últimos 90 dias. Só você vê isto. |
| Each line of that list | While you used it, While you were away: {what started it} | Enquanto você usava, Sem você por perto: {o que iniciou} |
| In the inbox of whoever lent something while away | {app} asks to read in your name | {app} pede para ler em seu nome |

### 11. Deleting

The dialog and what it leaves behind (ADR 0414), and removing a Sign-in client (ADR 0408).

| Where | English | Portuguese |
| --- | --- | --- |
| The dialog's title | Delete {app}? | Apagar {app}? |
| What goes | Its data, files, Versions and accounts are deleted now and for good. Its posts stay, marked as from a deleted app. | Os dados, arquivos, Versões e contas dele são apagados agora e de vez. As postagens ficam, marcadas como de um app apagado. |
| Backups | The server's backups may keep a copy for some days. | Os backups do servidor podem guardar uma cópia por alguns dias. |
| Sign-ins it holds | Sign-ins it holds at {services} may stay listed there. Remove them at the service. | Os logins que ele mantém em {services} podem continuar listados lá. Remova por lá. |
| When it cannot log out | It could not log out of {services}. It is deleted all the same. | Não deu para sair de {services}. Ele é apagado mesmo assim. |
| On a post afterwards | {name}, a deleted app | {name}, um app apagado |
| Removing a Sign-in client | {n} accounts of {apps} stop working. Delete the client at {host} as well, and remove the grant there. | {n} contas de {apps} param de funcionar. Apague o cliente em {host} também, e remova a autorização por lá. |

### 12. Limits

What a person reads at a limit (ADR 0413).

| Where | English | Portuguese |
| --- | --- | --- |
| At 80% of the day's computing | The workspace's apps used 80% of today's computing limit. Most of it: {apps}. | Os apps do workspace usaram 80% do limite de processamento de hoje. A maior parte: {apps}. |
| At the limit | The workspace's apps reached today's computing limit and are paused until tomorrow. | Os apps do workspace chegaram ao limite de processamento de hoje e ficam pausados até amanhã. |
| To the owner of a Paused app | {app} was paused because its code kept being ended. | {app} foi pausado porque o código dele era encerrado toda vez. |
| A new app at the apps limit | This workspace has {n} of {limit} apps. Archive or delete one to make another. | Este workspace está com {n} de {limit} apps. Arquive ou apague um para criar outro. |
| A sixth Draft | You have 5 Drafts. Share, archive or delete one to start another. | Você tem 5 Rascunhos. Compartilhe, arquive ou apague um para começar outro. |
| A build over a limit | The build stopped: {limit}. | A construção parou: {limit}. |
| Notifications past the day's count, the merged row | {n} more from {app} today | Mais {n} de {app} hoje |
| The same, to the owner | {app} sent {name} more than {limit} notifications today. The rest became one. | {app} mandou mais de {limit} notificações a {name} hoje. O resto virou uma só. |
| A meter with no limit | No limit | Sem limite |

### 13. Files

The App kit's file parts and the manage page's files (ADR 0415).

| Where | English | Portuguese |
| --- | --- | --- |
| The File part | Open, Download | Abrir, Baixar |
| The picker's button | Choose files | Escolher arquivos |
| The Sound part | Play, Pause, Audio position, Couldn't play the audio. | (as a voice message says it) |
| The Recorder's button | Record audio | (as a voice message says it) |
| The recorder | Record for {app}, {app} gets the recording only when you add it., Add recording | Gravar para {app}, {app} só recebe a gravação quando você adicionar., Adicionar gravação |
| Its 5 minutes are over | This is as long as a recording can be. Listen to it, then add it. | A gravação chegou ao tamanho máximo. Ouça e adicione. |
| The microphone went away | The microphone stopped. What you said until then is kept. | O microfone parou. O que você disse até ali foi mantido. |
| In a call | You're in a call. You can record once it ends. | Você está em uma ligação. Dá para gravar quando ela terminar. |
| A picked file too large | {name} is larger than 256 MB. | {name} é maior que 256 MB. |
| Too many picked | Choose at most 10 files. | Escolha no máximo 10 arquivos. |
| A file over the cap | This file is larger than 256 MB. | Este arquivo é maior que 256 MB. |
| The deleted files list | Deleted files, Restore, gone in {n} days | Arquivos apagados, Restaurar, some em {n} dias |
| Taking files out | Download all files, Download this folder | Baixar todos os arquivos, Baixar esta pasta |
| A post's file | Made by {app} | Feito por {app} |

### 14. The long tail

Every other label, audit line and notification line is written when its screen is built, from the words the accepted
prototypes drew and under §4 to §7. What is still to be worded, by the ADR that owns the screen:

- **The sidebar and an app's page** (ADR 0401): the strip over a Draft's page, and what the screens say
  where apps are off, with the reason where the server's database is why (ADR 0404).
- **A request for Reach** (ADR 0401, with ADR 0408, 0409 and 0411): the piece for a host whose `POST` only reads, for a certificate's key on the computer of a Visit, and for the Sign-in client an account
  will use, with the line for when none is saved yet. Also the count of App skills on
  the piece that offers tools, and the list of npm packages.
- **What a person lends** (ADR 0411): the three statements of a computer's "Apps" switch.
- **Building and testing** (ADR 0412): the build report's words for the three tiers, and the test's line that says
  outside calls in a Test run are real.
- **Versions and App packages** (ADR 0403, ADR 0410): the notices of a failed rebuild and of a protocol number about
  to be dropped, the panel that says an app needs an update, the Building guide's row on the Skills screen, and a
  Version refused for text that looks like a secret.
- **Accounts and Sign-in clients** (ADR 0408): "Add several" with the reasons a
  row fails, the Sign-in client's form, list and confirmation, and the phone's "add it on the web".
- **Activity** (ADR 0406, 0408): a socket's closings and who closed it, and the pause of an app's message deliveries.
- **Limits and usage** (ADR 0413): the labels of what is counted of a Visit.
- **Notifications and the audit log** (ADR 0405 to 0409, ADR 0414): a line for each kind of notification and a
  sentence for each kind of audit entry.

### 15. Native mode

In the first version there are no Workspace apps in native mode (ADR 0060, ADR 0401). So no app declares a language
there, and none of an app's own words show. Of the product's copy for apps, only the words that say apps are off are
read there, and they are part of §14.

## Consequences

- A person whose language is not the app's reads a page in two languages: the App kit's words and its dates in
  theirs, the app's text in its own.
- The same holds outside the page. A notification, a post, a tool's title and the labels on a request for Reach
  reach every person in the app's language, beside the product's sentences in the person's own.
- The app is in the language of the person who asked for it. A team that works in two languages gets an app in
  one, unless its builder branches on the viewer's language.
- Every sentence for apps costs fourteen strings, and the test fails until all fourteen exist. Only two of the
  fourteen are fixed here. The twelve others are translated from the English, which is the product's rule for any
  string.
- In Portuguese "Parada" is both a Halted execution and a routine's run a person stopped.
- Two things are called apps on screen: a Workspace app and what a workspace connects. "Workspace" in front is what
  tells them apart, so the heading keeps it although it is longer.
- Numbers are written into sentences: 20 reads kept fresh, 5 endings in a row, 5 Drafts, 20 or 200 notifications a
  day, 80% of the day's computing, 10 files in the picker, 256 MB a file. Each is a starting value of ADR 0413, and
  its sentence changes with it.

What was measured: in the prototype of a Version's test the page's language was switched between English,
Portuguese and Arabic. Only the App kit's words and dates changed and the app's own text stayed as written, so half
the page was in another language. The App kit's own words were drawn in English and Portuguese. Every string for
apps that a decision chose or an accepted prototype drew was gathered in one list and compared, which is how the
things drawn in several ways were found. Not yet measured: beyond the App kit's own words, no sentence of this ADR
was drawn on a screen in Portuguese, none exists yet in the twelve translated languages, and no layout was tried at
their lengths. No builder has yet been given the Building guide's rule, so whether apps come out in the language of
the person who asked is not known. The numbers inside the sentences are measured, or named as not measured, in ADR
0413.

## Alternatives turned down

- **Translation catalogs for an app's own words.** The product ships fourteen languages and holds its own strings
  to English with a test. Nothing would hold an app's catalogs to anything. An app that needs a second language is
  given the viewer's and can branch on it.
- **The product's copy for apps in Portuguese and English only.** That was the question as first asked. The product
  ships fourteen languages, and a test fails when one of them misses a key.
- **Fixing every label here.** Only the sentences whose meaning is delicate are fixed. A label is written with the
  screen it sits on.
- **"Ask an admin".** Who approves is whoever holds `manage_apps`, which is a key and not a role (ADR 0401).
- **"Held" for a locked button.** The word is a workspace's standing, and `GLOSSARY.md` keeps it away from Paused.
- **"The store is full".** The product already says "The workspace's storage is full".
- **"This server has no client yet".** A Sign-in client is the workspace's (ADR 0408).
- **A Paused app's notice that says its pages and tools are stopped.** A Paused app still answers people's reads
  (ADR 0401).
- **"Someone who manages apps can take it over" for a Draft whose owner left.** The app passes to an heir, and there
  is always one (ADR 0401).
- **A shorter name for an App package.** The one word alone already names a team installed from one file (ADR
  0301).

## Not in the first version

- An app that carries its words in more than one language.

## Not decided here

- **The terms in the twelve other languages.** §6 fixes English and Portuguese. The product's glossary for
  translators (`packages/i18n/glossary.json`) has no entry for any of these terms, and its entry for "app" means
  what a workspace connects.
- **A right-to-left app.** The product ships no right-to-left language (ADR 0122) and the App kit mirrors itself for
  one. A page's direction is that of the app's language (ADR 0410). Nobody has read one on a screen yet.
- **The words a code's `{what}` takes**: each limit `limit_reached` names (ADR 0413), what
  `sql_refused` names, and the reasons of `handshake_failed` (ADR 0408).
- **Where the list of drawn words is kept.** §14 writes the long tail from the words the accepted prototypes drew.
  Those prototypes are not in this repository.

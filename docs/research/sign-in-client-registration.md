# What services that register a sign-in client by themselves allow

Research note, 2026-12-21. It tests ADR 0408 §6 (one registered client per app, named "app · workspace", each with its
own return address) and two starting values of its §12: 5 registration tries an hour per app and service, and 20
Sign-in clients saved for one app alone.

How it was read: the services' documentation, their public `.well-known` metadata with a plain GET, and the standards.
No client was registered and nobody signed in, so no consent screen was seen. Every source was read on 2026-12-21.
"Not documented" means the sources read here do not say. "Inference:" marks a conclusion of this note. Secondary
sources are named as such.

## Summary

- **One client per app is allowed.** No source read forbids it, and RFC 7591 expects an identifier per registration
  request ([RFC 7591, privacy considerations][rfc7591]).
- **Registration mostly opens a service's MCP server, not its API.** Linear, Notion, Atlassian, GitLab, Calendly and
  monday.com offer it for that. Notion says the token works nowhere else. Of the seven services in the table below,
  only Todoist documents registration for its main API.
- **The tightest documented limit is per IP address, not per app.** GitLab takes 10 registrations an hour from one
  address, and all apps of a server share that address.
- **Two services put an administrator in the way.** monday.com approves each exact return address, so each app needs
  its own approval. Atlassian checks the return address against a list of domains, where one entry can cover them all.
- **The name is a request.** Three services document that they show it. GitLab puts a warning in front of it.
- **No service read documents deletion from our side** (RFC 7592).
- **Client ID metadata documents are replacing registration.** The MCP specification deprecated registration on
  2026-07-28. Vercel takes only a metadata document or a client it reviewed.
- **Atlassian has two issuers behind one pair of addresses**, so the authorization and token addresses do not identify
  a service there.

## Table: services that register a client

"In metadata" means the service's metadata carries the field. It does not show that the service behaves so.

| | Linear | Notion | Atlassian | Todoist | GitLab | Calendly | monday.com |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Registration without a login | Yes, MCP server | Yes, MCP server | Yes, MCP server | Yes, main API | Yes, MCP server; an administrator of a self-managed server can turn it off | Yes, MCP server | Yes, MCP server |
| Limit on registrations | Not documented | Not documented | Not documented | "Rate limited per caller", no number | 10 an hour per IP address | "Rate-limited", no number | Not documented |
| Expiry when unused | Not documented | Not documented | Not documented | Client: not documented. Secret: does not expire | Not documented. All go when registration is turned off | Not documented; "stable, long-lived identifier" | Not documented |
| Name shown to the person | Not documented | Not documented | Not documented | `client_name` | "[Unverified Dynamic Application]" plus the name (source code) | `client_name` | The client's name, and the return addresses |
| Deletion from our side | Not documented | Not documented | Not documented | Not documented | Not documented | Not documented | Not documented |
| Metadata document | In metadata | Supported, as an alternative | In metadata | Supported, as an alternative | Not in metadata | Not in metadata | Recommended over registration |
| Several return addresses per client | Not documented | Array in its example; no limit given | Not documented | Up to 10, each up to 512 characters | Up to 100, each up to 2,048 characters (source code, behind a flag) | "One or more" | Several; each approved exactly |
| RFC 9207 (`iss` with the code) | In metadata | In metadata, and checked in its example | Not in metadata | Not in metadata | Not in metadata | Not in metadata | In metadata |

## Service by service

### Linear

- `mcp.linear.app` publishes a `registration_endpoint`, `client_id_metadata_document_supported: true` and
  `authorization_response_iss_parameter_supported: true` ([metadata][linear-md]). The metadata of `api.linear.app` has
  none of the three ([metadata][linear-api-md]).
- The documentation says the MCP server "uses OAuth 2.1 with dynamic client registration" ([docs][linear-mcp]). It
  gives no limit, expiry, name rule or deletion. Whether such a token is accepted by Linear's GraphQL API: not
  documented.
- A workspace on a paid plan can require approval of third-party applications ([docs][linear-approvals]). Whether that
  covers a client that registered itself: not documented.

### Notion

- `mcp.notion.com` publishes all three fields ([metadata][notion-md]).
- "Register once and store the result per issuer." Registering again "orphans prior grants". A metadata document is
  offered as the alternative ([guide][notion-client]).
- "An MCP access token works only with Notion MCP. Don't send it to the REST API" ([guide][notion-client]).
- Its example refuses an answer whose `iss` is not the server's ([guide][notion-client]).
- It is "built on Cloudflare's `workers-oauth-provider`" ([guide][notion-client]). That library drops a registered
  client after 90 days by default, and renews it when a token request succeeds in the second half of its life
  ([library reference][cf-as]). Which value Notion sets: not documented.

### Atlassian

- The MCP server's current address, `/v2/mcp`, names `https://auth.atlassian.com/VCeDsk8ZHncYF1g234fKtc4lNipbBhu3` as
  its authorization server ([resource metadata][atl-pr]). That server publishes a registration address and support for
  metadata documents, and no RFC 9207 field ([metadata][atl-as]).
- **Same addresses, another issuer.** That metadata names `https://auth.atlassian.com/authorize` and
  `https://auth.atlassian.com/oauth/token`. The REST API's own sign-in, where a developer creates the app by hand, uses
  the same two ([docs][atl-3lo]).
- "The client's origin must match a domain or pattern in this list." The list holds Atlassian-supported domains, and an
  organization's administrator adds others. A pattern such as `https://specific.domain.com/**` covers every path
  ([docs][atl-domains]).
- Atlassian moved registration to another authorization server on 2026-05-27, and told clients not to keep the old
  `client_id` ([Atlassian's post in its community][atl-move]). From 2027-03-01 the first version of the MCP server
  serves the second's tools, and incompatible clients must clear a cached client id ([docs][atl-upgrade]).

### Todoist

Everything here is from its [API documentation][todoist], except the last point.

- `POST https://api.todoist.com/oauth/register`, with no authentication. "The endpoint is rate limited per caller."
- `redirect_uris`: "Up to 10 entries, each ≤512 characters. Must be HTTPS."
- `client_name`: "Human-readable name shown on the consent screen."
- `client_secret_expires_at` is 0: secrets do not expire.
- A metadata document is an alternative, for public clients only, at most 5 KB, answered within 5 seconds, with no
  redirect.
- A person can choose read-only access at such a client, so the scope granted may be narrower than the scope asked.
- Its metadata has no RFC 9207 field ([metadata][todoist-md]).

### GitLab

- "GitLab limits registrations to 10 each hour for each IP address" ([docs][gitlab-mcp]).
- When an administrator turns registration off, GitLab "deletes dynamically registered OAuth applications and revokes
  their access tokens and grants" ([docs][gitlab-mcp]).
- The stored name is `[Unverified Dynamic Application] ` followed by the name sent. The name is required and must be
  under 200 characters. The only scopes a registered client gets are those of the MCP server
  ([source code][gitlab-src]).
- Over the limit it answers 429 with `Retry-After` ([source code][gitlab-src]).
- Its metadata has neither the metadata-document field nor the RFC 9207 field ([metadata][gitlab-md]).

### Calendly

Everything here is from its [MCP documentation][calendly], except the last two points.

- The endpoint is "heavily validated and rate-limited", with no number.
- `client_name` is the "label shown on Calendly's consent screen".
- Return addresses must be exact HTTPS addresses, with no wildcard. The client is public: no secret is issued.
- A registered client gets the two `mcp:scheduling` scopes and no other.
- Its metadata has neither the metadata-document field nor the RFC 9207 field ([metadata][calendly-md]).
- Secondary source, this repository: `ensureOAuthClient` in `packages/engine/src/connectors/oauth-mcp.ts` records that
  Calendly takes only letters, digits, hyphens and spaces in a name. Calendly does not document it. The "·" of "app ·
  workspace" is outside that set.

### monday.com

- It accepts registration and recommends a metadata document over it ([docs][monday-dcr]).
- An additional connection shows "Admin approval required", and an account administrator "approves the connection and
  its redirect URIs" ([docs][monday-dcr]).
- "Approval applies to the exact callback URLs listed", and "a new callback URL needs approval even if the domain was
  previously approved" ([docs][monday-dyn]).
- "The consent screen shows your client name" ([docs][monday-dcr]). The approval notice shows the return addresses and
  stresses the host ([docs][monday-dyn]).
- Its metadata has the metadata-document field and the RFC 9207 field ([metadata][monday-md]).

### Others, read for one point each

- **Vercel** publishes a registration address ([metadata][vercel-md]), but its MCP server "supports clients that use
  CIMD or that have been reviewed and approved by Vercel" ([docs][vercel-mcp]).
- **ClickUp** calls metadata documents "preferred" and registration "still supported" ([docs][clickup]).
- **Airtable** advertises metadata documents ([metadata][airtable-md]), and its help says that path "can be rejected at
  authorization" and that registration resolves it ([help][airtable-help]). So the field alone does not prove that a
  metadata document works.

## Services where a person pastes the client

None of the three publishes a registration address ([Google][google-md], [Microsoft][ms-md], [Meta][meta-md]).

| | Google | Microsoft | Meta |
| --- | --- | --- | --- |
| Return addresses per client | Not documented. At most 10 domains per project ([help][google-domains]) | 256 for work or school accounts, 100 when personal accounts are included ([docs][ms-reply]) | Not documented |
| Matching | Exact ([docs][google-web]) | Case-sensitive; at most 256 characters; none of `! $ ' ( ) , ;` ([docs][ms-reply]) | Exact, `state` aside ([docs][meta-sec]) |
| Expiry when unused | Deleted after six months, with an email 30 days before; can be restored for 30 days ([help][google-clients]) | Not documented in what was read | Not documented in what was read |
| RFC 9207 | In metadata | Not in metadata | Not in metadata |

A blog post by WorkOS gives 100 return addresses per client at Google, with no source from Google
([secondary][workos]).

## The standards

- **RFC 7591**, on registration ([text][rfc7591]). Requests "MAY be rate-limited". The server "MAY reject or replace any
  of the client's requested metadata values" and returns what it registered, so the answer is what counts. It "MAY
  decide to expire registrations". `client_secret_expires_at` says when a secret ends.
- **RFC 7592**, on managing a registration ([text][rfc7592]). It is Experimental. Deletion needs the
  `registration_client_uri` and `registration_access_token` that a server may return when it registers a client.
- **RFC 9700**, §2.1 and §4.4.2 ([text][rfc9700]). Return addresses are compared as exact strings, so a path of its own
  is an ordinary address. A client that talks to several services must use one of two defences: the issuer in the
  answer, or a distinct return address per issuer. Either is enough. It also warns that a hostile service can name an
  honest service's authorization address beside its own token address.
- **RFC 9207**, §2.4 ([text][rfc9207]). A client compares `iss` with the issuer it asked, and refuses an answer without
  `iss` from a service that says it sends one. Without metadata, the client needs another way to know the expected
  value.
- **RFC 8252**, §8.10 ([text][rfc8252]). Native apps too use a unique return address per authorization server.
- **Client ID Metadata Document, draft 03** of 2026-11-02 ([text][cimd]). The `client_id` is the https address of a
  document that names the client and its return addresses. §4.5: distinct clients may have distinct documents, whose
  contents must not come from untrusted outside input such as the address itself. §7: the answer must carry `iss`.
  §10.6: the service should show the host of the `client_id`.
- **The MCP specification, 2026-07-28** ([text][mcp-reg]). Registration is deprecated, and stays at least twelve months
  from that revision. The order for a client is: one registered beforehand, a metadata document, registration, then
  asking the person. A stored client is bound to its `issuer`, and must not be reused when the authorization server
  changes.

## A metadata document and "one client per app"

It fits: one document address per app, with that app's name and return address. Inference: compared with registration,
it needs no request that can meet a limit, and leaves nothing to delete at the service. Its costs:

- The service must reach the document, so a server on a private network cannot use it.
- Anyone with the address reads the app's and the workspace's names. The address needs an unguessable part.
- The name must come from what the server stored, never from the address or the request.
- Changing the document's address makes another client. ADR 0297 records what that does to accounts on the old one.

## ADR 0408 §6, part by part

| Part | Verdict | Change suggested |
| --- | --- | --- |
| Registration by itself, tried first | Change | A client someone pasted goes first, as Connectors do. Then registration. A refusal (400, 401, 403) or no registration address leads to the pasted-client form. |
| One client per app | Stands | None. |
| "Linear, Notion and Atlassian advertise that they do" | Change | "…advertise it for their MCP servers. Notion's token works only there. For these services' APIs, a client is pasted unless the service says otherwise." |
| Google, Microsoft and Meta register none | Stands | None. |
| Named "app · workspace" | Change | The name is a request. Send it cut to under 200 characters. If a 400 is about the name, try once more with only letters, digits, hyphens and spaces ("app - workspace"). The list shows the name the service returned. |
| "The same service" is the exact authorization and token addresses | Change | Add the issuer when the source names a discovery address. Registration needs that address. When the issuer or its registration address changes, the app registers again. |
| Each client has its own return address | Stands | Fix its form: https, at most 256 characters, lower-case letters, digits, `-` and `/` in the path, and it never changes. The dialog says that the service's administrator may have to approve the address. |
| The issuer is checked | Change | Keep the issuer from discovery. Refuse another `iss`, and a missing one where the metadata promises it (ADR 0297 §6). With no discovery address there is no issuer to compare, so the return address alone is the defence, which RFC 9700 accepts. |
| It leaves with its app; nothing is called at the service | Stands, words change | For a registered client the dialog cannot say "delete the client there", since no service read documents where. It says the client stays at the service, unused. |
| What it outlives | Add | A registered client is reused while an account uses it. When none does and it is more than a day old (a chosen value), the next sign-in registers again. A new client never replaces one that accounts still use: the old one keeps renewing them. An `invalid_client` on renewal, or a secret past its expiry, sends the accounts to "needs reconnect". |
| A pasted client serves the workspace; an app-only one wins | Stands | None. The form can say that Google deletes a client unused for six months. |
| Not in the first version: a metadata document | Reconsider | It holds for the seven services of the first table. Vercel is closed without it, unless Vercel reviews the client. If added: one document per app, tried when registration is absent or refused, as ADR 0297 §2 does. Airtable shows why it should not go first on the metadata's word. |

## ADR 0408 §12, the two numbers

- **5 tries an hour per app and service: fits one app, not one server.** At GitLab two apps spend the 10 an hour of the
  server's address, and on a hosted server all workspaces share it. Keep the 5, and count every request as a try,
  repeats included. Add a limit for the whole server, 8 an hour per service (a chosen value under GitLab's 10). On a
  429, wait for `Retry-After` and say so, and do not read it as "this service registers none". No other service read
  publishes a number.
- **20 clients saved for one app alone: fits.** No source read limits it, since each is a client at some service and
  holds one return address. The figure to watch is addresses per client, when the same client id is pasted for many
  apps: 100 at Microsoft. The ADR should say whether a registered client counts toward the 20. Suggested: it does not,
  since there is at most one in use per app and service.

## Still undocumented

- Linear, Notion, Atlassian and monday.com: any limit on registrations. Todoist and Calendly: the number.
- All seven: whether an unused client expires, and whether it can be deleted from our side.
- Linear, Notion and Atlassian: which name the consent screen shows.
- Linear and Atlassian: whether a registered client's token works at the REST or GraphQL API.
- Linear: whether approval of third-party applications covers a client that registered itself.
- Google and Meta: how many return addresses a client holds.
- Whether a service that does not list the RFC 9207 field sends `iss` anyway.

Only a real registration and sign-in at each service can settle these.

[rfc7591]: https://www.rfc-editor.org/rfc/rfc7591.txt
[rfc7592]: https://www.rfc-editor.org/rfc/rfc7592.txt
[rfc8252]: https://www.rfc-editor.org/rfc/rfc8252.txt
[rfc9207]: https://www.rfc-editor.org/rfc/rfc9207.txt
[rfc9700]: https://www.rfc-editor.org/rfc/rfc9700.txt
[cimd]: https://www.ietf.org/archive/id/draft-ietf-oauth-client-id-metadata-document-03.txt
[mcp-reg]: https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration
[linear-md]: https://mcp.linear.app/.well-known/oauth-authorization-server
[linear-api-md]: https://api.linear.app/.well-known/oauth-authorization-server
[linear-mcp]: https://linear.app/docs/mcp
[linear-approvals]: https://linear.app/docs/third-party-application-approvals
[notion-md]: https://mcp.notion.com/.well-known/oauth-authorization-server
[notion-client]: https://developers.notion.com/guides/mcp/build-mcp-client
[cf-as]: https://github.com/cloudflare/workers-oauth-provider/blob/b6212390fb51cf6c42d829fb15f275534d2d759f/docs/authorization-server.md
[atl-pr]: https://mcp.atlassian.com/.well-known/oauth-protected-resource/v2/mcp
[atl-as]: https://auth.atlassian.com/.well-known/oauth-authorization-server/VCeDsk8ZHncYF1g234fKtc4lNipbBhu3
[atl-3lo]: https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/
[atl-domains]: https://support.atlassian.com/security-and-access-policies/docs/available-atlassian-mcp-server-domains/
[atl-move]: https://community.atlassian.com/forums/Atlassian-Remote-MCP-Server/Atlassian-Rovo-MCP-OAuth-Updates/ba-p/3227514
[atl-upgrade]: https://support.atlassian.com/atlassian-ai-gateway/docs/how-to-upgrade-from-atlassian-mcp-v1-to-atlassian-mcp-v2/
[todoist]: https://developer.todoist.com/api/v1/#tag/Authorization
[todoist-md]: https://todoist.com/.well-known/oauth-authorization-server
[gitlab-mcp]: https://docs.gitlab.com/user/model_context_protocol/mcp_server/
[gitlab-src]: https://gitlab.com/gitlab-org/gitlab/-/blob/a097e275bd616ecbe288b2fa82f1b398ae0e5f0a/app/controllers/oauth/dynamic_registrations_controller.rb
[gitlab-md]: https://gitlab.com/.well-known/oauth-authorization-server
[calendly]: https://developer.calendly.com/docs/mcp/calendly-mcp-server
[calendly-md]: https://calendly.com/.well-known/oauth-authorization-server
[monday-md]: https://mcp.monday.com/.well-known/oauth-authorization-server
[monday-dcr]: https://developer.monday.com/api-reference/docs/mcp-dynamic-client-registration
[monday-dyn]: https://developer.monday.com/api-reference/docs/mcp-dynamic-connectors
[vercel-md]: https://mcp.vercel.com/.well-known/oauth-authorization-server
[vercel-mcp]: https://vercel.com/docs/agent-resources/vercel-mcp
[clickup]: https://developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server
[airtable-md]: https://airtable.com/.well-known/oauth-authorization-server
[airtable-help]: https://support.airtable.com/articles/9897799762-using-the-airtable-mcp-server
[google-md]: https://accounts.google.com/.well-known/openid-configuration
[google-web]: https://developers.google.com/identity/protocols/oauth2/web-server
[google-domains]: https://support.google.com/cloud/answer/7650096
[google-clients]: https://support.google.com/cloud/answer/15549257
[ms-md]: https://login.microsoftonline.com/common/v2.0/.well-known/openid-configuration
[ms-reply]: https://learn.microsoft.com/en-us/entra/identity-platform/reply-url
[meta-md]: https://www.facebook.com/.well-known/openid-configuration
[meta-sec]: https://developers.facebook.com/docs/facebook-login/security/
[workos]: https://workos.com/blog/google-oauths-strict-redirect-uri-matching

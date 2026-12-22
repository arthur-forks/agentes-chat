import type * as app from "@agenteschat/app";
declare module "@agenteschat/app" {
  interface DeclaredNeeds { analyst: app.AgentHandle }
  interface DeclaredAccounts { portal: app.ManyAccounts<{ password: app.StandIn; cert: app.CertificateHandle }> }
  interface DeclaredListeners { line: app.ListenerHandle<app.ListenerDef<true>> }
  interface DeclaredDurable { collect: app.DurableHandle<{ id: string }> }
  interface DeclaredTools { list(input: { id: string }): Promise<string[]>; save(input: { id: string }): Promise<unknown> }
}

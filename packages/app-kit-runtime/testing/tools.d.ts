import "@agenteschat/app-kit";

/** The tools of the made-up app that tests and stories draw, as a build would write them. */
interface Order {
  id: string;
  client: string;
  late?: boolean;
}
declare module "@agenteschat/app-kit" {
  interface Tools {
    list_orders: { reads: true; input: { late?: boolean }; output: Order[] };
    cancel_order: { reads: false; input: { id: string }; output: null };
  }
}

// Throwaway measuring code: the two poolers, configured and started again in their containers. PgBouncer comes from
// PostgreSQL's own package source, PgDog from its publisher's image. Nothing here is product code.
import { APPS_PASSWORD, APPS_ROLE, container, host, pooler, PREFIX, sleep } from "./lib";

export const PORTS = { bouncer: 55474, pgdog: 55475 };
export type Which = keyof typeof PORTS;
export const through = (which: Which, user = APPS_ROLE, password = APPS_PASSWORD) => `postgres://${user}:${password}@127.0.0.1:${PORTS[which]}/agentes`;
export const startPoolers = () => ({ bouncer: pooler("bouncer"), pgdog: pooler("pgdog") });
const put = (which: Which, file: string, text: string) => {
  const r = host(`docker exec -i ${PREFIX}${which} sh -c 'cat > /tmp/${file} && chmod 644 /tmp/${file}'`, text);
  if (r.code !== 0) throw new Error(`${which}: ${r.err}`);
};
const answers = async (which: Which) => {
  const s = await Bun.connect({ hostname: "127.0.0.1", port: PORTS[which], socket: { data() {}, open() {}, close() {}, error() {} } }).catch(() => null);
  s?.end();
  return s !== null;
};
const alive = (which: Which) => Number(host(`docker exec ${PREFIX}${which} sh -c 'grep -lx ${which === "bouncer" ? "pgbouncer" : "pgdog"} /proc/[0-9]*/comm 2>/dev/null | wc -l'`).out.trim());
/** `secrets`: what the pooler knows of each login (a password, or for PgBouncer a stored SCRAM secret). */
export async function configure(which: Which, settings: Record<string, string | number>, secrets: Record<string, string> = { [APPS_ROLE]: APPS_PASSWORD }): Promise<void> {
  // The image has no pkill. The one before has to be gone, or its settings would be measured again.
  host(`docker exec ${PREFIX}${which} sh -c 'for c in $(grep -lx ${which === "bouncer" ? "pgbouncer" : "pgdog"} /proc/[0-9]*/comm 2>/dev/null); do p=\${c#/proc/}; kill -9 \${p%/comm}; done; rm -f /tmp/pgbouncer.pid /tmp/pgbouncer.log'`);
  for (let i = 0; alive(which) > 0; i++) {
    if (i > 50) throw new Error(`the ${which} before is still running`);
    await sleep(100);
  }
  if (which === "bouncer") {
    put(which, "pgbouncer.ini", `[databases]\nagentes = host=${container} port=5432 dbname=agentes\n[pgbouncer]\nlisten_addr = 0.0.0.0\nlisten_port = 6432\nauth_type = scram-sha-256\nauth_file = /tmp/userlist.txt\nlogfile = /tmp/pgbouncer.log\npidfile = /tmp/pgbouncer.pid\nmax_client_conn = 200\n${Object.entries(settings).map(([k, v]) => `${k} = ${v}`).join("\n")}\n`);
    put(which, "userlist.txt", `${Object.entries(secrets).map(([u, p]) => `"${u}" "${p}"`).join("\n")}\n`);
    host(`docker exec -u postgres ${PREFIX}bouncer pgbouncer -d /tmp/pgbouncer.ini`);
  } else {
    put(which, "pgdog.toml", `[general]\nhost = "0.0.0.0"\nport = 6432\n${Object.entries(settings).map(([k, v]) => `${k} = ${typeof v === "number" ? v : JSON.stringify(v)}`).join("\n")}\n\n[[databases]]\nname = "agentes"\nhost = "${container}"\nport = 5432\n`);
    put(which, "users.toml", Object.entries(secrets).map(([u, p]) => `[[users]]\nname = "${u}"\ndatabase = "agentes"\npassword = "${p}"\n`).join("\n"));
    host(`docker exec -d ${PREFIX}pgdog sh -c 'pgdog --config /tmp/pgdog.toml --users /tmp/users.toml run > /tmp/pgdog.log 2>&1'`);
  }
  for (let i = 0; alive(which) === 0 || !(await answers(which)); i++) {
    if (i > 50) throw new Error(`${which} did not start: ${logOf(which)}`);
    await sleep(100);
  }
  await sleep(500);
}
export const logOf = (which: Which) => host(`docker exec ${PREFIX}${which} sh -c 'tail -15 /tmp/${which === "bouncer" ? "pgbouncer" : "pgdog"}.log'`).out;

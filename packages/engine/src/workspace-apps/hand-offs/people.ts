/**
 * The people an app may ask to come to a page of its browser (ADR 0411 §10): the Needs its source declares, and whom a person
 * chose for each as they approved it. The app learns nothing of who that is.
 */
import { and, asc, type Executor, eq, inArray, schema } from "@agenteschat/db";
import { ValidationError } from "../../errors";
import { accountInUse } from "../../standing";
import type { AppRef } from "../database/records";
import type { AppVersion } from "../versions";
import { endVisits } from "../visits/state";
import { visitsWaitingFor } from "./state";

const { organizationMembers, users, workspaceAppBoundPeople: people } = schema;

/** A person as the app's source asks for one. */
export interface PersonToApprove {
  need: string;
  label: string;
}
export const declaredPeople = ({ needs }: Pick<AppVersion["declaration"], "needs">): PersonToApprove[] =>
  Object.entries(needs).flatMap(([need, { need: is, label }]) => (is === "person" ? [{ need, label }] : []));

export interface ApprovedPerson {
  need: string;
  userId: string;
}
/** Whoever left the workspace stands for no Need: it is asked for again. */
export const approvedPeople = (db: Executor, appId: string): Promise<ApprovedPerson[]> =>
  db
    .select({ need: people.need, userId: people.userId })
    .from(people)
    .where(eq(people.appId, appId))
    .orderBy(asc(people.need));

export const peopleToApprove = (declared: readonly PersonToApprove[], approved: readonly ApprovedPerson[]) =>
  declared.filter(({ need }) => !approved.some((one) => one.need === need));

/** Binds a Need, in a transaction that holds the app's row. Answers with the person. */
export async function bindPerson(
  tx: Executor,
  app: AppRef,
  need: string,
  person: string | undefined,
  by: string,
): Promise<{ id: string; name: string }> {
  const { userId, orgId } = organizationMembers;
  const [found] = person
    ? await tx
        .select({ id: users.id, name: users.name })
        .from(organizationMembers)
        .innerJoin(users, eq(users.id, userId))
        .where(and(eq(orgId, app.orgId), eq(userId, person), accountInUse))
        .for("share", { of: organizationMembers })
    : [];
  if (!found) throw new ValidationError("Choose a person of the workspace", "workspace_app.no_such_person");
  await takePeopleBack(tx, app, [need]);
  await tx
    .insert(people)
    .values({ orgId: app.orgId, appId: app.id, need, userId: found.id, approvedByUserId: by, approvedAt: new Date() });
  return found;
}

/** Takes these Needs' people back, whatever Version runs, and answers with them: a page that waits for one stops waiting. */
export async function takePeopleBack(tx: Executor, app: AppRef, needs: readonly string[]) {
  if (needs.length === 0) return [];
  const gone = await tx
    .delete(people)
    .where(and(eq(people.appId, app.id), inArray(people.need, [...needs])))
    .returning();
  if (gone.length === 0) return [];
  const waiting = visitsWaitingFor(
    app.id,
    gone.map(({ need }) => need),
  );
  await endVisits(tx, waiting, "taken_back", new Date());
  const names = await tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(
      inArray(
        users.id,
        gone.map(({ userId }) => userId),
      ),
    );
  return gone.map((one) => ({ ...one, name: names.find(({ id }) => id === one.userId)?.name }));
}

/** An app's people, for whoever looks after it. */
export const peopleOfApp = (db: Executor, appId: string) =>
  db
    .select({ need: people.need, approvedAt: people.approvedAt, person: { id: users.id, name: users.name } })
    .from(people)
    .innerJoin(users, eq(users.id, people.userId))
    .where(eq(people.appId, appId))
    .orderBy(asc(people.need));

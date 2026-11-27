import { notificationAction } from "../../../src/lib/notificationActions.ts";

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
const item = { type: "announcement", id: "teacher:message", read: false };
type Request = Parameters<typeof notificationAction>[0];

Deno.test("old server cannot silently treat notification deletion as marking read", async () => {
  for (const action of ["dismiss", "clear"] as const) {
    const calls: string[] = [];
    const request: Request = <T>(path: string) => {
      calls.push(path);
      return Promise.resolve({ capabilities: ["student-notifications-v1"] } as T);
    };
    let error = "";
    try { await notificationAction(request, action, [item]); } catch (failure) { error = (failure as Error).message; }
    equal(error.includes("notification-management-v1"), true);
    equal(calls, ["/health"]);
  }
});

Deno.test("API 2.1 mark all read persists each unread item through its existing endpoint", async () => {
  const calls: string[] = [];
  const request: Request = <T>(path: string) => {
    calls.push(path);
    return Promise.resolve((path === "/health" ? { capabilities: ["student-notifications-v1"] } : { ...item, read: true }) as T);
  };
  equal(await notificationAction(request, "read", [item, { ...item, id: "already-read", read: true }]), [item]);
  equal(calls, ["/health", "/notifications/announcement/teacher%3Amessage"]);
});

Deno.test("delete and bulk management require matching explicit server acknowledgments", async () => {
  for (const action of ["dismiss", "clear", "read"] as const) {
    const request: Request = <T>(path: string) => Promise.resolve((path === "/health"
      ? { capabilities: ["notification-management-v1"] }
      : action === "dismiss" ? { ...item, dismissed: true } : { action, affected: [item] }) as T);
    equal(await notificationAction(request, action, [item]), [item]);
  }
});

Deno.test("HTTP errors and unconfirmed mutation responses never return success", async () => {
  for (const action of ["dismiss", "clear", "read"] as const) {
    for (const mode of ["failure", "malformed"]) {
      const request: Request = <T>(path: string) => {
        if (path === "/health") return Promise.resolve({ capabilities: ["notification-management-v1"] } as T);
        if (mode === "failure") return Promise.reject(new Error("Server operation failed"));
        return Promise.resolve({ ...item, read: true } as T);
      };
      let rejected = false;
      try { await notificationAction(request, action, [item]); } catch { rejected = true; }
      equal(rejected, true);
    }
  }
});

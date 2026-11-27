import { persistCourseArchive } from "../../../src/lib/courseArchive.ts";

const id = "test-course";
const archived = { id, status: "Draft", archivedAt: "2026-01-01T00:00:00Z" };
type Request = Parameters<typeof persistCourseArchive>[0];
function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

Deno.test("archive client rejects unsupported servers before sending a write", async () => {
  const calls: string[] = [];
  const request: Request = <T>(path: string) => {
    calls.push(path);
    return Promise.resolve({ capabilities: [] } as T);
  };
  let failed = false;
  try { await persistCourseArchive(request, id, true); } catch { failed = true; }
  equal(failed, true);
  equal(calls, ["/health"]);
});

Deno.test("archive and restore are accepted only after persisted workspace read-back", async () => {
  for (const archive of [true, false]) {
    const record = archive ? archived : { id, status: "Draft" };
    const calls: string[] = [];
    const request: Request = <T>(path: string) => {
      calls.push(path);
      return Promise.resolve((path === "/health" ? { capabilities: ["course-archive-v1"] } : path === "/workspace" ? { courses: [record] } : record) as T);
    };
    equal(await persistCourseArchive(request, id, archive), record);
    equal(calls, ["/health", `/courses/${id}`, "/workspace"]);
  }
});

Deno.test("archive client rejects failed writes, ignored archive fields, and unsaved states", async () => {
  for (const mode of ["failed", "ignored", "unsaved"]) {
    const request: Request = <T>(path: string) => {
      if (path === "/health") return Promise.resolve({ capabilities: ["course-archive-v1"] } as T);
      if (mode === "failed") return Promise.reject(new Error("Save failed"));
      if (path === "/workspace") return Promise.resolve({ courses: [{ id, status: "Published" }] } as T);
      return Promise.resolve((mode === "ignored" ? { id, status: "Published" } : archived) as T);
    };
    let failed = false;
    try { await persistCourseArchive(request, id, true); } catch { failed = true; }
    equal(failed, true);
  }
});

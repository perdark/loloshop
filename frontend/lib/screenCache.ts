// In-memory, per-tab cache for screens that are left and re-entered all day (station and prep
// consoles). Memory only: never persisted, gone on reload.
//
// ⚠️ Keyed by the signed-in user. logout() does NOT reload the page, so on a shared phone the
// next person to sign in would otherwise be painted the previous person's list for a moment.
import { getUser } from "@/lib/auth";

const store = new Map<string, unknown>();

function keyFor(name: string): string {
  return `${getUser()?.id ?? "anon"}:${name}`;
}

export function readScreenCache<T>(name: string): T | undefined {
  if (typeof window === "undefined") return undefined;
  return store.get(keyFor(name)) as T | undefined;
}

export function writeScreenCache<T>(name: string, value: T): void {
  if (typeof window === "undefined") return;
  store.set(keyFor(name), value);
}

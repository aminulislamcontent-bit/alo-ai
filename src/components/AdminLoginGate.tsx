import { useEffect, useState } from "react";
import { Lock, ShieldCheck, Loader2 } from "lucide-react";

/**
 * One-time admin token prompt.
 *
 * The console has no server-rendered login form, and every /api route is closed
 * without a credential. Without this gate the UI would load and then fail every
 * request with 401. The token is POSTed once to /api/session, which returns an
 * HttpOnly + SameSite=Strict cookie; the token itself is never persisted in
 * localStorage, sessionStorage or a readable cookie.
 */
export default function AdminLoginGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<"checking" | "locked" | "open">("checking");
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/session", { headers: { accept: "application/json" } })
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          const body = await res.json().catch(() => ({}));
          setState(body?.authenticated ? "open" : "locked");
        } else {
          setState("locked");
        }
      })
      .catch(() => {
        if (!cancelled) setState("locked");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ adminToken: token.trim() })
      });
      if (res.ok) {
        setToken("");
        setState("open");
      } else {
        setError(res.status === 401 ? "That token was rejected." : "Could not reach the server.");
      }
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  };

  if (state === "checking") {
    return (
      <div className="w-screen h-screen bg-[#09090d] text-gray-400 flex items-center justify-center gap-3 font-sans">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span>Checking session…</span>
      </div>
    );
  }

  if (state === "open") return <>{children}</>;

  return (
    <div className="w-screen h-screen bg-[#09090d] text-gray-200 flex items-center justify-center font-sans p-6">
      <form
        onSubmit={submit}
        className="w-full max-w-md bg-[#0c0c10] border border-[#1f1f26] rounded-2xl p-8 shadow-2xl"
      >
        <div className="flex items-center gap-3 mb-2">
          <div className="p-2 rounded-xl bg-indigo-500/10 border border-indigo-500/20">
            <Lock className="w-5 h-5 text-indigo-400" />
          </div>
          <h1 className="text-lg font-semibold tracking-tight">ALO AI console</h1>
        </div>
        <p className="text-sm text-gray-400 mb-6 leading-relaxed">
          This console controls provider accounts, workspace files and the code sandbox. Enter the
          admin token to start a session.
        </p>

        <label htmlFor="admin-token" className="block text-xs uppercase tracking-wider text-gray-500 mb-2">
          Admin token
        </label>
        <input
          id="admin-token"
          type="password"
          autoComplete="current-password"
          autoFocus
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="ALO_ADMIN_TOKEN"
          className="w-full px-4 py-3 rounded-xl bg-[#16161f] border border-[#26262f] text-sm outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30"
        />

        {error && (
          <p role="alert" className="mt-3 text-sm text-red-400">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy || token.trim().length === 0}
          className="mt-6 w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-sm font-medium flex items-center justify-center gap-2 transition-colors"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
          {busy ? "Verifying…" : "Start session"}
        </button>

        <p className="mt-5 text-[11px] leading-relaxed text-gray-500">
          The token is exchanged for an HttpOnly session cookie and is never written to browser
          storage. Sessions expire after 12 hours, and rotating the token ends every session.
        </p>
      </form>
    </div>
  );
}

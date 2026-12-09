"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { backend } from "@/lib/backend-browser";

type Mode = "sign-in" | "sign-up";

interface AuthErrorLike {
  code?: string;
  status?: number;
  retryAfter?: number;
}

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [mode, setMode] = useState<Mode>(params.get("mode") === "sign-up" ? "sign-up" : "sign-in");
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    backend()
      .auth.getSession()
      .then(({ data }) => {
        if (!active) return;
        if (data.session) router.replace("/dashboard");
        else setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === "sign-up") {
        const name = String(form.get("name") ?? "").trim();
        const { data, error } = await backend().auth.signUp.email({ email, password, name });
        if (error) return setError(authMessage(error));
        if (!data.session) {
          setNotice("Check your email for a link to confirm your address, then sign in.");
          setMode("sign-in");
          return;
        }
      } else {
        const { error } = await backend().auth.signIn.email({ email, password });
        if (error) return setError(authMessage(error));
      }
      router.replace("/dashboard");
    } finally {
      setBusy(false);
    }
  }

  if (checking) return <p className="text-sm text-stone-500">Checking sign-in…</p>;

  const signUp = mode === "sign-up";
  return (
    <>
      <h1 className="text-xl font-semibold">{signUp ? "Create your account" : "Sign in"}</h1>
      <p className="mt-1 text-sm text-stone-600">
        {signUp ? "Set up your booking page in a few minutes." : "Manage your booking page."}
      </p>

      <form onSubmit={submit} className="mt-6 space-y-4">
        {signUp && (
          <Input label="Your name" name="name" autoComplete="name" required maxLength={100} />
        )}
        <Input label="Email" name="email" type="email" autoComplete="email" required maxLength={200} />
        <Input
          label="Password"
          name="password"
          type="password"
          autoComplete={signUp ? "new-password" : "current-password"}
          required
          minLength={8}
          maxLength={128}
          hint={signUp ? "At least 8 characters." : undefined}
        />

        <div aria-live="polite">
          {error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
              {error}
            </p>
          )}
          {notice && (
            <p className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-950">{notice}</p>
          )}
        </div>

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-teal-800 px-4 py-2.5 font-semibold text-white hover:bg-teal-900 disabled:opacity-60"
        >
          {busy ? "One moment…" : signUp ? "Create account" : "Sign in"}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-stone-600">
        {signUp ? "Already have an account?" : "New here?"}{" "}
        <button
          type="button"
          onClick={() => {
            setMode(signUp ? "sign-in" : "sign-up");
            setError(null);
            setNotice(null);
          }}
          className="font-medium text-teal-800 underline-offset-2 hover:underline"
        >
          {signUp ? "Sign in" : "Create an account"}
        </button>
      </p>
    </>
  );
}

function Input({ label, hint, ...props }: { label: string; hint?: string } & React.ComponentProps<"input">) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      <input
        {...props}
        className="w-full rounded-lg border border-stone-300 px-3 py-2.5 text-base focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20 focus:outline-none"
      />
      {hint && <span className="mt-1 block text-xs text-stone-500">{hint}</span>}
    </label>
  );
}

function authMessage(error: AuthErrorLike): string {
  if (error.status === 0) return "Can't reach the server. Check your connection and try again.";
  switch (error.code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "That email and password don't match an account.";
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
    case "USER_ALREADY_EXISTS":
      return "There's already an account with this email. Sign in instead.";
    case "PASSWORD_TOO_SHORT":
      return "Use a password of at least 8 characters.";
    case "PASSWORD_TOO_LONG":
      return "Use a shorter password.";
    case "INVALID_EMAIL":
      return "Enter a valid email address.";
    case "EMAIL_NOT_VERIFIED":
      return "Confirm your email address first: check your inbox for the link.";
  }
  if (error.status === 429) {
    return error.retryAfter
      ? `Too many attempts. Try again in ${error.retryAfter} seconds.`
      : "Too many attempts. Wait a minute and try again.";
  }
  return "Something went wrong. Try again.";
}

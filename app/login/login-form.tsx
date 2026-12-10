"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { backend } from "@/lib/backend-browser";

// Owners sign in with a 6-digit code emailed to them: no passwords to forget.
// The same flow creates the account the first time an address is used, and
// the code proves the owner can read mail at that address.

type Step = "email" | "code";

interface AuthErrorLike {
  code?: string;
  status?: number;
  retryAfter?: number;
}

/** The backend sends at most one code per address a minute. */
const RESEND_SECONDS = 60;

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const signUp = params.get("mode") === "sign-up";
  const [checking, setChecking] = useState(true);
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const codeInput = useRef<HTMLInputElement>(null);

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

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => {
    if (step === "code") codeInput.current?.focus();
  }, [step]);

  async function sendCode(address: string): Promise<boolean> {
    const { error } = await backend().auth.emailOtp.sendVerificationOtp({ email: address });
    if (error) {
      setError(authMessage(error));
      return false;
    }
    setCooldown(RESEND_SECONDS);
    return true;
  }

  async function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const address = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (await sendCode(address)) {
        setEmail(address);
        setStep("code");
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const otp = String(new FormData(event.currentTarget).get("code") ?? "").replace(/\D/g, "");
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { error } = await backend().auth.signIn.emailOtp({ email, otp });
      if (error) {
        setError(authMessage(error));
        if (codeInput.current) {
          codeInput.current.value = "";
          codeInput.current.focus();
        }
        return;
      }
      router.replace("/dashboard");
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (await sendCode(email)) setNotice(`We sent a new code to ${email}.`);
    } finally {
      setBusy(false);
    }
  }

  if (checking) return <p className="text-sm text-stone-500">Checking sign-in…</p>;

  const messages = (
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
  );

  if (step === "code") {
    return (
      <>
        <h1 className="text-xl font-semibold">Check your email</h1>
        <p className="mt-1 text-sm text-stone-600">
          We sent a 6-digit code to <span className="font-medium text-stone-900">{email}</span>. It expires in 5
          minutes.
        </p>

        <form key="code" onSubmit={submitCode} className="mt-6 space-y-4">
          <Input
            ref={codeInput}
            label="Code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\s*\d{6}\s*"
            title="The 6-digit code from the email"
            required
            maxLength={8}
            className="tracking-[0.4em] tabular-nums"
          />
          {messages}
          <SubmitButton busy={busy}>Continue</SubmitButton>
        </form>

        <div className="mt-6 flex items-center justify-between text-sm">
          <button
            type="button"
            onClick={() => {
              setStep("email");
              setError(null);
              setNotice(null);
            }}
            className="font-medium text-teal-800 underline-offset-2 hover:underline"
          >
            Use a different email
          </button>
          <button
            type="button"
            onClick={resend}
            disabled={busy || cooldown > 0}
            className="font-medium text-teal-800 underline-offset-2 hover:underline disabled:text-stone-400 disabled:no-underline"
          >
            {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
          </button>
        </div>
        <p className="mt-4 text-xs text-stone-500">Can&apos;t find it? Check your spam or promotions folder.</p>
      </>
    );
  }

  return (
    <>
      <h1 className="text-xl font-semibold">{signUp ? "Create your account" : "Sign in"}</h1>
      <p className="mt-1 text-sm text-stone-600">
        {signUp
          ? "Set up your booking page in a few minutes. We'll email you a code to confirm your address."
          : "We'll email you a 6-digit code. No password needed."}
      </p>

      <form key="email" onSubmit={submitEmail} className="mt-6 space-y-4">
        <Input
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={200}
          defaultValue={email}
        />
        {messages}
        <SubmitButton busy={busy}>Email me a code</SubmitButton>
      </form>

      <p className="mt-6 text-center text-xs text-stone-500">
        {signUp
          ? "Already have an account? Use the same email: the code signs you in."
          : "New here? Enter your email and we'll create your account."}
      </p>
    </>
  );
}

function SubmitButton({ busy, children }: { busy: boolean; children: React.ReactNode }) {
  return (
    <button
      type="submit"
      disabled={busy}
      className="w-full rounded-lg bg-teal-800 px-4 py-2.5 font-semibold text-white hover:bg-teal-900 disabled:opacity-60"
    >
      {busy ? "One moment…" : children}
    </button>
  );
}

function Input({
  label,
  hint,
  className,
  ...props
}: { label: string; hint?: string } & React.ComponentProps<"input">) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      <input
        {...props}
        className={`w-full rounded-lg border border-stone-300 px-3 py-2.5 text-base focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20 focus:outline-none ${className ?? ""}`}
      />
      {hint && <span className="mt-1 block text-xs text-stone-500">{hint}</span>}
    </label>
  );
}

function authMessage(error: AuthErrorLike): string {
  if (error.status === 0) return "Can't reach the server. Check your connection and try again.";
  switch (error.code) {
    case "INVALID_OTP":
      return "That code isn't right. Check the latest email and try again.";
    case "OTP_EXPIRED":
      return "That code has expired. Tap Resend code for a new one.";
    case "TOO_MANY_ATTEMPTS":
      return "Too many wrong codes. Tap Resend code for a new one.";
    case "INVALID_EMAIL":
      return "Enter a valid email address.";
  }
  if (error.status === 429) {
    return error.retryAfter
      ? `Too many attempts. Try again in ${error.retryAfter} seconds.`
      : "Too many attempts. Wait a minute and try again.";
  }
  return "Something went wrong. Try again.";
}

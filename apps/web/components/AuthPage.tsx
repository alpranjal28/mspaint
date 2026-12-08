"use client";
import { useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useForm, SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import axios from "axios";
import { HTTP_BACKEND_URL } from "../config";
import {
  errorMessage,
  safeNext,
  saveSession,
  useRedirectIfAuthed,
} from "../src/lib/auth";
import { Logo } from "./ui/Logo";
import { PageLoader, Spinner } from "./ui/PageLoader";

export interface AuthFormInputs {
  username?: string;
  email: string;
  password: string;
}

export interface AuthResponse {
  username: string;
  token: string;
  message?: string;
}

// Mirrors CreateUserSchema / SignInSchema in packages/common so the backend
// never rejects something the form let through.
const signUpSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, "Username must be at least 3 characters")
    .max(20, "Username must be at most 20 characters"),
  email: z.string().email("Enter a valid email address"),
  password: z
    .string()
    .min(6, "Password must be at least 6 characters")
    .max(72, "Password must be at most 72 characters"),
});

const signInSchema = z.object({
  email: z.string().email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
});

export function AuthPage({ isSignIn }: { isSignIn: boolean }) {
  const gate = useRedirectIfAuthed();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    setNext(new URLSearchParams(window.location.search).get("next"));
  }, []);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<AuthFormInputs>({
    resolver: zodResolver(isSignIn ? signInSchema : signUpSchema),
    defaultValues: isSignIn
      ? { email: "", password: "" }
      : { username: "", email: "", password: "" },
  });

  const onSubmit: SubmitHandler<AuthFormInputs> = async (data) => {
    setIsLoading(true);
    setError(null);
    try {
      const { data: res } = await axios.post<AuthResponse>(
        `${HTTP_BACKEND_URL}/${isSignIn ? "signin" : "signup"}`,
        data,
        // Lets the browser store the httpOnly refresh-token cookie.
        { withCredentials: true }
      );
      saveSession(res.token, res.username);
      window.location.replace(safeNext(next));
    } catch (err) {
      setError(
        errorMessage(
          err,
          isSignIn ? "Couldn't sign you in" : "Couldn't create your account"
        )
      );
      setIsLoading(false);
    }
  };

  if (gate === "checking") return <PageLoader />;

  const switchHref = `${isSignIn ? "/signup" : "/signin"}${
    next ? `?next=${encodeURIComponent(next)}` : ""
  }`;
  const joiningRoom = next?.startsWith("/room/");

  return (
    <div className="bg-dots min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <Logo />
        <a href={switchHref} className="btn-ghost">
          {isSignIn ? "Create an account" : "I have an account"}
        </a>
      </header>

      <main className="mx-auto grid max-w-6xl items-center gap-12 px-6 pb-16 pt-4 lg:grid-cols-[1fr_1.05fr] lg:pt-10">
        {/* Copy */}
        <section className="hidden lg:block">
          <p className="eyebrow mb-5">
            {isSignIn ? "Welcome back" : "New here?"}
          </p>
          <h1 className="font-display text-6xl leading-[0.95] tracking-tight xl:text-7xl">
            {isSignIn ? (
              <>
                Pick up the <em className="text-vermilion">pencil</em> where you
                left it.
              </>
            ) : (
              <>
                Your seat at the <em className="text-vermilion">shared</em>{" "}
                sketchbook.
              </>
            )}
          </h1>
          <ul className="mt-10 space-y-4 text-lg text-ink-soft">
            {[
              ["bg-sun", "Rooms you own and rooms you've joined, in one place"],
              ["bg-mint", "Every stroke syncs live to everyone in the room"],
              ["bg-cobalt", "Share a short code; no links to lose"],
            ].map(([color, text]) => (
              <li key={text} className="flex items-center gap-3">
                <span className={`h-3 w-3 rounded-full border-2 border-ink ${color}`} />
                {text}
              </li>
            ))}
          </ul>
        </section>

        {/* Form */}
        <section className="mx-auto w-full max-w-md">
          <div className="card relative animate-rise p-8">
            <span
              aria-hidden
              className="absolute -top-3 left-8 h-6 w-20 -rotate-2 rounded-sm bg-sun/80"
            />
            <h2 className="font-display text-4xl leading-tight">
              {isSignIn ? "Sign in" : "Create your account"}
            </h2>
            <p className="mb-6 mt-1 text-ink-soft">
              {joiningRoom
                ? "You'll head straight back to the room afterwards."
                : isSignIn
                  ? "Good to see you again."
                  : "Takes ten seconds. Then start drawing."}
            </p>

            {error && (
              <div
                role="alert"
                className="mb-5 rounded-xl border-2 border-vermilion bg-vermilion-light px-4 py-3 text-sm font-medium text-vermilion-dark"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
              {!isSignIn && (
                <Field label="Username" error={errors.username?.message}>
                  <input
                    {...register("username")}
                    id="username"
                    autoComplete="username"
                    className={`field ${errors.username ? "field-error" : ""}`}
                    placeholder="picasso"
                  />
                </Field>
              )}

              <Field label="Email" error={errors.email?.message}>
                <input
                  {...register("email")}
                  id="email"
                  type="email"
                  autoComplete="email"
                  className={`field ${errors.email ? "field-error" : ""}`}
                  placeholder="you@studio.com"
                />
              </Field>

              <Field label="Password" error={errors.password?.message}>
                <div className="relative">
                  <input
                    {...register("password")}
                    id="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={isSignIn ? "current-password" : "new-password"}
                    className={`field pr-12 ${errors.password ? "field-error" : ""}`}
                    placeholder={isSignIn ? "••••••••" : "At least 6 characters"}
                  />
                  {/* Show what was typed, to check it; the browser can still save it. */}
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    title={showPassword ? "Hide password" : "Show password"}
                    className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-ink-soft transition-colors hover:text-ink focus-visible:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink"
                  >
                    {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
              </Field>

              <button
                type="submit"
                disabled={isLoading}
                className="btn-primary btn-lg w-full"
              >
                {isLoading ? (
                  <>
                    <Spinner /> {isSignIn ? "Signing in" : "Creating account"}
                  </>
                ) : isSignIn ? (
                  "Sign in"
                ) : (
                  "Create account"
                )}
              </button>
            </form>

            <p className="mt-6 text-center text-sm text-ink-soft">
              {isSignIn ? "New to draw.app? " : "Already drawing with us? "}
              <a
                href={switchHref}
                className="font-semibold text-ink underline decoration-vermilion decoration-2 underline-offset-4 hover:text-vermilion"
              >
                {isSignIn ? "Create an account" : "Sign in"}
              </a>
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  const id = label.toLowerCase();
  return (
    <div>
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      {children}
      {error && <p className="mt-1.5 text-sm font-medium text-vermilion-dark">{error}</p>}
    </div>
  );
}

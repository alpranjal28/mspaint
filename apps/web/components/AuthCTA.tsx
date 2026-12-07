"use client";
import { useEffect, useState } from "react";
import { getToken, getUsername, isTokenFresh } from "../src/lib/auth";

/**
 * Landing-page calls to action. New visitors are sent to sign-up; anyone with
 * a live session goes straight to their rooms instead of an auth form.
 */
export function AuthCTA({
  variant,
}: {
  variant: "nav" | "hero" | "footer";
}) {
  const [signedIn, setSignedIn] = useState(false);
  const [returning, setReturning] = useState(false);

  useEffect(() => {
    setSignedIn(isTokenFresh(getToken()));
    setReturning(!!getUsername());
  }, []);

  if (variant === "nav") {
    return signedIn ? (
      <a href="/room" className="btn-primary">
        Your rooms
      </a>
    ) : (
      <div className="flex items-center gap-1 sm:gap-2">
        <a href="/signin" className="btn-ghost hidden sm:inline-flex">
          Sign in
        </a>
        <a href="/signup" className="btn-primary">
          Sign up
        </a>
      </div>
    );
  }

  const primary = signedIn
    ? { href: "/room", label: "Open your rooms" }
    : { href: "/signup", label: "Start drawing, it's free" };

  return (
    <div className="flex flex-wrap items-center gap-4">
      <a href={primary.href} className="btn-primary btn-lg">
        {primary.label}
        <span aria-hidden>→</span>
      </a>
      {!signedIn && variant === "hero" && (
        <a href="/signin" className="btn-secondary btn-lg">
          {returning ? "Welcome back, sign in" : "I have an account"}
        </a>
      )}
    </div>
  );
}

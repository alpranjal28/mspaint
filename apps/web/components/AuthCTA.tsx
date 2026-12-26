"use client";
import { useEffect, useState } from "react";
import { getToken, getUsername, isTokenFresh } from "../src/lib/auth";

/**
 * Landing-page calls to action. New visitors can draw at once, on a board
 * kept in their browser (/draw); anyone with a live session goes straight to
 * their rooms, with that board one button away.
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
    : { href: "/draw", label: "Start drawing, no account" };

  return (
    <div className="flex flex-wrap items-center gap-4">
      <a href={primary.href} className="btn-primary btn-lg">
        {primary.label}
        <span aria-hidden>→</span>
      </a>
      {variant === "hero" &&
        (signedIn ? (
          <a href="/draw" className="btn-secondary btn-lg">
            Draw on this device
          </a>
        ) : (
          <a href="/signin" className="btn-secondary btn-lg">
            {returning ? "Welcome back, sign in" : "I have an account"}
          </a>
        ))}
    </div>
  );
}

import {
  Hand,
  History,
  MousePointer2,
  PenTool,
  Share2,
  Users,
} from "lucide-react";
import { AuthCTA } from "../components/AuthCTA";
import { Logo } from "../components/ui/Logo";

const features = [
  {
    title: "Live, together",
    description: "Every stroke syncs over WebSockets the moment it lands.",
    icon: Users,
    tint: "bg-vermilion-light",
  },
  {
    title: "The right tools",
    description: "Pencil, line, rectangle, ellipse, text and an eraser.",
    icon: PenTool,
    tint: "bg-sun-light",
  },
  {
    title: "Select & transform",
    description: "Grab one shape or many, then move them where they belong.",
    icon: MousePointer2,
    tint: "bg-cobalt-light",
  },
  {
    title: "Undo, redo",
    description: "Try things. Step back. Step forward again.",
    icon: History,
    tint: "bg-mint-light",
  },
  {
    title: "Infinite canvas",
    description: "Pan and zoom freely; re-center when you get lost.",
    icon: Hand,
    tint: "bg-sun-light",
  },
  {
    title: "Share by code",
    description: "An eight-letter code is all a teammate needs to join.",
    icon: Share2,
    tint: "bg-cobalt-light",
  },
];

const steps = [
  ["Open a room", "Name it. You're the owner."],
  ["Send the code", "Copy the share code from the room card."],
  ["Draw together", "Everyone sees every stroke, live."],
];

export default function LandingPage() {
  return (
    <div className="bg-dots min-h-screen overflow-x-hidden">
      {/* Nav */}
      <nav className="sticky top-0 z-40 border-b-2 border-ink/10 bg-paper/80 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
          <Logo />
          <div className="flex items-center gap-2 sm:gap-6">
            <a
              href="#features"
              className="hidden text-sm font-medium text-ink-soft hover:text-ink md:inline"
            >
              Features
            </a>
            <a
              href="#how"
              className="hidden text-sm font-medium text-ink-soft hover:text-ink md:inline"
            >
              How it works
            </a>
            <AuthCTA variant="nav" />
          </div>
        </div>
      </nav>

      {/* Hero */}
      <header className="mx-auto grid max-w-6xl items-center gap-14 px-6 pb-24 pt-16 lg:grid-cols-[1.1fr_1fr] lg:pt-24">
        <div className="animate-rise">
          <p className="eyebrow mb-6 inline-flex items-center gap-2">
            <span className="h-2 w-2 animate-pulse rounded-full bg-mint" />
            Real-time collaborative canvas
          </p>
          <h1 className="font-display text-6xl leading-[0.92] tracking-tight sm:text-7xl lg:text-8xl">
            Think out loud,{" "}
            <span className="relative inline-block italic text-vermilion">
              in ink
              <svg
                viewBox="0 0 200 20"
                className="absolute -bottom-2 left-0 w-full"
                aria-hidden
              >
                <path
                  d="M3 14 C 50 4, 120 4, 197 10"
                  fill="none"
                  stroke="#FFC53D"
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray="220"
                  strokeDashoffset="220"
                  className="animate-draw"
                />
              </svg>
            </span>
            .
          </h1>
          <p className="mt-8 max-w-lg text-lg leading-relaxed text-ink-soft">
            draw.app is a shared sketchbook for your team. Open a room, send the
            code, and sketch flows, diagrams and doodles together, live.
          </p>
          <div className="mt-10">
            <AuthCTA variant="hero" />
          </div>
        </div>

        <HeroCanvas />
      </header>

      {/* Features */}
      <section
        id="features"
        className="border-y-2 border-ink bg-paper-card px-6 py-24"
      >
        <div className="mx-auto max-w-6xl">
          <p className="eyebrow mb-3">What's in the box</p>
          <h2 className="max-w-xl font-display text-5xl leading-tight tracking-tight">
            Everything you need, nothing that gets in the way.
          </h2>
          <div className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {features.map(({ title, description, icon: Icon, tint }) => (
              <div
                key={title}
                className="card group p-6 transition-transform hover:-translate-y-1 hover:shadow-hard-lg"
              >
                <div
                  className={`mb-5 grid h-12 w-12 place-items-center rounded-xl border-2 border-ink ${tint} transition-transform group-hover:-rotate-6`}
                >
                  <Icon className="h-5 w-5" strokeWidth={2.25} />
                </div>
                <h3 className="text-lg font-semibold">{title}</h3>
                <p className="mt-1.5 text-ink-soft">{description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how" className="px-6 py-24">
        <div className="mx-auto max-w-6xl">
          <p className="eyebrow mb-3">How it works</p>
          <h2 className="font-display text-5xl tracking-tight">
            Three steps. No setup.
          </h2>
          <ol className="mt-14 grid gap-10 md:grid-cols-3">
            {steps.map(([title, text], i) => (
              <li key={title} className="relative">
                <span className="font-display text-7xl italic leading-none text-vermilion">
                  {i + 1}
                </span>
                <h3 className="mt-3 text-xl font-semibold">{title}</h3>
                <p className="mt-1 text-ink-soft">{text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Closing CTA */}
      <section className="px-6 pb-24">
        <div className="card mx-auto flex max-w-6xl flex-col items-start justify-between gap-8 bg-sun p-10 md:flex-row md:items-center md:p-14">
          <h2 className="max-w-lg font-display text-5xl leading-tight tracking-tight">
            Your blank page is waiting.
          </h2>
          <AuthCTA variant="footer" />
        </div>
      </section>

      <footer className="border-t-2 border-ink/10 px-6 py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 text-sm text-ink-faint sm:flex-row">
          <Logo />
          <p>&copy; {new Date().getFullYear()} draw.app</p>
        </div>
      </footer>
    </div>
  );
}

/** Decorative mock of a live room: doodles plus two collaborators' cursors. */
function HeroCanvas() {
  return (
    <div className="relative mx-auto w-full max-w-lg animate-rise [animation-delay:150ms]">
      <div className="card overflow-hidden">
        <div className="flex items-center justify-between border-b-2 border-ink bg-paper px-4 py-2.5">
          <div className="flex gap-1.5">
            <span className="h-3 w-3 rounded-full border-2 border-ink bg-vermilion" />
            <span className="h-3 w-3 rounded-full border-2 border-ink bg-sun" />
            <span className="h-3 w-3 rounded-full border-2 border-ink bg-mint" />
          </div>
          <span className="font-mono text-xs text-ink-soft">room · K7QX2M9P</span>
          <div className="flex -space-x-2">
            {["bg-cobalt", "bg-vermilion", "bg-mint"].map((c, i) => (
              <span
                key={c}
                className={`grid h-6 w-6 place-items-center rounded-full border-2 border-ink text-[10px] font-bold text-white ${c}`}
              >
                {"AJM"[i]}
              </span>
            ))}
          </div>
        </div>
        <div className="bg-dots-dark relative aspect-[4/3]">
          <svg viewBox="0 0 400 300" className="absolute inset-0 h-full w-full" aria-hidden>
            <g fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <rect
                x="40" y="50" width="120" height="70" rx="6"
                strokeDasharray="400" strokeDashoffset="400" className="animate-draw"
              />
              <ellipse
                cx="290" cy="90" rx="60" ry="38"
                strokeDasharray="320" strokeDashoffset="320"
                className="animate-draw [animation-delay:400ms]"
              />
              <path
                d="M160 85 C 190 85, 200 90, 228 90"
                strokeDasharray="80" strokeDashoffset="80"
                className="animate-draw [animation-delay:800ms]"
              />
              <path d="M220 84 L230 90 L220 96" />
              <path
                d="M70 210 C 100 180, 130 240, 165 205 S 230 190, 260 225 S 320 240, 345 200"
                stroke="#FFC53D" strokeWidth="3.5"
                strokeDasharray="420" strokeDashoffset="420"
                className="animate-draw [animation-delay:1100ms]"
              />
            </g>
            <text x="62" y="92" fill="white" fontSize="16" fontFamily="sans-serif">idea</text>
            <text x="262" y="96" fill="white" fontSize="16" fontFamily="sans-serif">ship it</text>
          </svg>

          <Cursor className="left-[58%] top-[62%]" color="bg-cobalt" name="Jo" />
          <Cursor className="left-[22%] top-[30%] [animation-delay:1s]" color="bg-vermilion-dark" name="Ari" />
        </div>
      </div>
      <div className="absolute -bottom-5 -left-5 -z-10 h-full w-full rounded-2xl border-2 border-ink bg-mint" />
    </div>
  );
}

function Cursor({
  className,
  color,
  name,
}: {
  className: string;
  color: string;
  name: string;
}) {
  return (
    <div className={`absolute animate-bounce [animation-duration:2.4s] ${className}`}>
      <svg viewBox="0 0 16 16" className="h-5 w-5 drop-shadow" aria-hidden>
        <path d="M1 1l5 14 2-6 6-2z" fill="white" stroke="#1B1A1F" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
      <span
        className={`ml-3 rounded-md border-2 border-ink px-1.5 py-0.5 text-xs font-semibold text-white ${color}`}
      >
        {name}
      </span>
    </div>
  );
}

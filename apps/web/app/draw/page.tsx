import type { Metadata } from "next";
import LocalCanvas from "../../components/LocalCanvas";

export const metadata: Metadata = {
  title: "Your board · draw.app",
  description: "Draw without an account. Your board stays in this browser.",
};

/** The board kept in this browser. No session gate: nothing here is on the server. */
export default function DrawPage() {
  return <LocalCanvas />;
}

// ============================================================
// UXLLY — NextAuth Session Provider
// ============================================================

"use client";

import { useEffect } from "react";
import { SessionProvider, useSession } from "next-auth/react";
import type { ReactNode } from "react";
import { trackOnce } from "@/lib/analytics";

// Sends GA4 sign_up once for an account just created with Google, then clears the flag.
function SignupTracker() {
  const { data, update } = useSession();
  const user = data?.user;
  useEffect(() => {
    if (!user?.newSignup || !user.id) return;
    trackOnce(`sign_up:${user.id}`, "sign_up", { method: "google" });
    update();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.newSignup]);
  return null;
}

export default function AuthProvider({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <SignupTracker />
      {children}
    </SessionProvider>
  );
}

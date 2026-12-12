// ============================================================
// UXLLY — NextAuth Configuration
// Providers: Google OAuth + Email/Password
// ============================================================

import { NextAuthOptions } from "next-auth";
import { PrismaAdapter } from "@next-auth/prisma-adapter";
import GoogleProvider from "next-auth/providers/google";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { db } from "./db";

export const authOptions: NextAuthOptions = {
  adapter: PrismaAdapter(db),
  session: {
    strategy: "jwt",
  },
  pages: {
    signIn: "/login",
    newUser: "/dashboard",
  },
  providers: [
    // ==================== Google OAuth ====================
 GoogleProvider({
  clientId: process.env.GOOGLE_CLIENT_ID!,
  clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
  // Google verifies emails, so an existing account with the same email (made with a password or earlier) is linked instead of blocked.
  allowDangerousEmailAccountLinking: true,
  httpOptions: {
    timeout: 15000,
  },
}),

    // ==================== Email / Password ====================
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) {
          throw new Error("Email and password are required");
        }

        const user = await db.user.findUnique({
          where: { email: credentials.email },
        });

        if (!user || !user.password) {
          throw new Error("Invalid email or password");
        }
        if (user.disabled) throw new Error("This account has been disabled. Contact support.");

        const isValid = await bcrypt.compare(
          credentials.password,
          user.password
        );

        if (!isValid) {
          throw new Error("Invalid email or password");
        }

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          image: user.image,
        };
      },
    }),
  ],
  callbacks: {
    async signIn({ user }) {
      if (!user?.email) return true;
      const u = await db.user.findUnique({ where: { email: user.email }, select: { disabled: true } }).catch(() => null);
      return u?.disabled ? "/login?error=disabled" : true;
    },
    async session({ session, token }) {
      // A disabled user is treated as signed out everywhere (no user on the session).
      if (token.sub) {
        const u = await db.user.findUnique({ where: { id: token.sub }, select: { disabled: true } }).catch(() => null);
        if (u?.disabled) return { expires: session.expires } as typeof session;
      }
      if (session.user && token.sub) {
        session.user.id = token.sub;
      }
      // Lets the browser send one GA4 sign_up for accounts created through Google (see SignupTracker).
      if (session.user && token.newSignup) session.user.newSignup = true;
      return session;
    },
    async jwt({ token, user, isNewUser, trigger }) {
      if (user) {
        token.sub = user.id;
      }
      // isNewUser is only true when the adapter just created the user (Google sign-up).
      // Email sign-ups are tracked in the browser right after /api/auth/signup.
      if (isNewUser) token.newSignup = true;
      if (trigger === "update" && token.newSignup) delete token.newSignup;
      return token;
    },
  },
};

// Extend NextAuth types for user.id
declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      name?: string | null;
      email?: string | null;
      image?: string | null;
      newSignup?: boolean;
    };
  }
}

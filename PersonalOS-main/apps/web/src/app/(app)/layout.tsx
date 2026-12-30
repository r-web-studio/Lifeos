import { redirect } from "next/navigation";
import { prisma } from "@personal-os/db";
import { getSession } from "@/lib/auth/session";
import { AppShell } from "@/components/shell/AppShell";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/login");

  const user = await prisma.user.findUnique({
    where: { id: session.sub },
    select: { name: true, email: true },
  });
  // Session cookie is valid but the user no longer exists (e.g. the database
  // was reset). Clear the stale cookie via the logout route instead of
  // redirecting to /login, which would bounce straight back here.
  if (!user) redirect("/api/auth/logout");

  return <AppShell user={user}>{children}</AppShell>;
}

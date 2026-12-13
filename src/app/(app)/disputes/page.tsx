import { redirect } from "next/navigation";
import { requireUser, roleHome } from "@/components/dashboard/guard";

export const dynamic = "force-dynamic";

/** Dispute notifications link here; each role keeps its disputes under its own area. */
export default async function Disputes() {
  const user = await requireUser(undefined, "/disputes");
  redirect(`${roleHome(user.role)}/disputes`);
}

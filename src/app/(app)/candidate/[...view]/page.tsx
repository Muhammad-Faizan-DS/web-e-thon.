import { RoleView, type RoleViewSearch } from "@/components/dashboard/role-view";

export const dynamic = "force-dynamic";

export default async function Page({ params, searchParams }: { params: Promise<{ view: string[] }>; searchParams: Promise<RoleViewSearch> }) {
  const [{ view }, search] = await Promise.all([params, searchParams]);
  return <RoleView role="candidate" view={view} search={search} />;
}

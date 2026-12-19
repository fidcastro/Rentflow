"use client";

import { usePathname } from "next/navigation";
import { useSession } from "@/components/app-shell";
import { Screen } from "@/components/screens";
import { Loading } from "@/components/ui";
import { asRecord, stringValue } from "@/lib/api";

export default function MaintenanceDetailPage() {
  const pathname = usePathname();
  const session = useSession(pathname);
  if (session.isPending) return <Loading label="Checking your session" />;
  if (session.isError) return <div className="state-line" role="alert">We couldn&apos;t check your account. Check your connection and try again.</div>;
  const record = asRecord(session.data);
  const _role = stringValue(record?.role ?? asRecord(record?.user)?.role).toLowerCase();
  return <Screen kind="maintenanceDetail" />;
}

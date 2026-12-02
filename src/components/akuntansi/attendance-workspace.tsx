"use client";

import { useState, type ReactNode } from "react";
import { HrTabBar } from "@/components/akuntansi/hr/hr-tabs";

type AttendanceTabId = "today" | "recap" | "tools";

export function AttendanceWorkspace({
  manageable,
  todayContent,
  recapContent,
  toolsContent,
  recordedCount,
}: {
  manageable: boolean;
  todayContent: ReactNode;
  recapContent: ReactNode;
  toolsContent: ReactNode;
  recordedCount: number;
}) {
  const [tab, setTab] = useState<AttendanceTabId>(manageable ? "today" : "recap");

  const tabs = [
    ...(manageable ? [{ id: "today" as const, label: "Catat hari ini" }] : []),
    { id: "recap" as const, label: "Rekap & riwayat", badge: recordedCount },
    ...(manageable ? [{ id: "tools" as const, label: "Shift & impor CSV" }] : []),
  ];

  return (
    <div className="mt-4 space-y-4">
      <HrTabBar
        label="Navigasi daftar hadir"
        tabs={tabs}
        active={tab}
        onChange={setTab}
      />
      {tab === "today" && manageable ? (
        <div role="tabpanel" aria-labelledby="hr-tab-today">
          {todayContent}
        </div>
      ) : null}
      {tab === "recap" ? (
        <div role="tabpanel" aria-labelledby="hr-tab-recap" className="space-y-4">
          {recapContent}
          {manageable ? (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setTab("today")}
                className="inline-flex h-8 items-center rounded-md border border-border bg-card px-3 text-[12px] font-medium hover:bg-muted"
              >
                ← Kembali ke catat hari ini
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {tab === "tools" && manageable ? (
        <div role="tabpanel" aria-labelledby="hr-tab-tools">
          {toolsContent}
        </div>
      ) : null}
    </div>
  );
}

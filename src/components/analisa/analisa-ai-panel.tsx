"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AnalisaAssistResult } from "@/server/ai/assist";

const PRESET_QUESTIONS = [
  "Apa 3 tindakan paling mendesak minggu ini?",
  "Produk apa yang perlu segera didiskon atau direstock?",
  "Bagaimana kondisi kas & piutang toko saat ini?",
];

export function AnalisaAiPanel({ from, to }: { from: string; to: string }) {
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [resultEntry, setResultEntry] = useState<{
    periodKey: string;
    data: AnalisaAssistResult;
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const periodKey = `${from}:${to}`;
  const result = resultEntry?.periodKey === periodKey ? resultEntry.data : null;

  useEffect(() => {
    return () => {
      abortRef.current?.abort("period-changed-or-unmount");
      abortRef.current = null;
    };
  }, [periodKey]);

  async function ask(customQuestion?: string) {
    abortRef.current?.abort("superseded");
    const controller = new AbortController();
    abortRef.current = controller;
    const targetPeriodKey = periodKey;
    setLoading(true);
    try {
      const res = await fetch("/api/ai/assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          from,
          to,
          question: (customQuestion ?? question).trim() || undefined,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        toast.error(json?.error || json?.message || "Gagal membuat ringkasan AI.");
        return;
      }
      setResultEntry({ periodKey: targetPeriodKey, data: json.data as AnalisaAssistResult });
    } catch {
      if (controller.signal.aborted) return;
      toast.error("Gangguan jaringan saat menghubungi asisten AI.");
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  }

  return (
    <section className="mb-4 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" />
            <h2 className="text-sm font-semibold">Ringkasan Eksekutif AI</h2>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Ubah angka statistik periode {from} s.d. {to} menjadi saran tindakan praktis dalam bahasa sederhana.
          </p>
        </div>
        <Button type="button" size="sm" onClick={() => ask()} disabled={loading}>
          {loading ? (
            <>
              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              Menganalisis...
            </>
          ) : (
            <>
              <Sparkles className="mr-1.5 size-3.5" />
              Ringkas Kondisi Bisnis
            </>
          )}
        </Button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Input
          type="text"
          maxLength={300}
          disabled={loading}
          className="max-w-md text-[13px]"
          placeholder="Tanya kondisi bisnis (opsional), mis. stok mana yang macet?"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void ask();
            }
          }}
        />
        {PRESET_QUESTIONS.map((q) => (
          <Button
            key={q}
            type="button"
            variant="outline"
            size="xs"
            disabled={loading}
            onClick={() => {
              setQuestion(q);
              void ask(q);
            }}
            className="rounded-full"
          >
            {q}
          </Button>
        ))}
      </div>

      {result ? (
        <div className="mt-3 space-y-2.5 rounded-md border border-border bg-muted/20 p-3 text-[13px]">
          <div className="flex items-center justify-between gap-2">
            <p className="font-semibold text-foreground">{result.summary.headline}</p>
            <span className="shrink-0 text-xs text-muted-foreground">
              Model: {result.modelUsed}
            </span>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <p className="mb-1 text-xs font-semibold text-muted-foreground">Temuan Utama</p>
              <ul className="space-y-1 text-xs">
                {result.summary.highlights.map((item, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-tone-green" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <p className="mb-1 text-xs font-semibold text-muted-foreground">Saran Tindakan</p>
              <ul className="list-disc space-y-1 pl-4 text-xs">
                {result.summary.actionItems.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          </div>
          {result.summary.riskAlerts.length > 0 ? (
            <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-200">
              <div className="mb-0.5 flex items-center gap-1 font-semibold">
                <AlertTriangle className="size-3.5" />
                <span>Perhatian Risiko</span>
              </div>
              <ul className="list-disc pl-4">
                {result.summary.riskAlerts.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

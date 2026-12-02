"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "@tanstack/react-form";
import { CheckCircle2, KeyRound, Loader2, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ErpFieldWrapper, focusNextFormField } from "@/components/blocks/form/erp-form";
import { useSettingsSection } from "@/components/blocks/settings-layout";
import {
  AI_FEATURE_META,
  GEMINI_MODEL_PRESETS,
  type AiFeatureToggles,
  type AiSettingsPublic,
} from "@/lib/ai-config";
import {
  saveAiSettingsAction,
  testAiConnectionAction,
} from "@/server/actions/settings/ai";

const CUSTOM_MODEL_VALUE = "__custom__";

export function AiSettingsForm({ initial }: { initial: AiSettingsPublic }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [clearApiKey, setClearApiKey] = useState(false);
  const [model, setModel] = useState(initial.model);
  const [fallbackModel, setFallbackModel] = useState(initial.fallbackModel ?? "");
  const [dailyLimit, setDailyLimit] = useState(String(initial.dailyLimit));
  const [features, setFeatures] = useState<AiFeatureToggles>(initial.features);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

  const isPresetModel = useMemo(
    () => GEMINI_MODEL_PRESETS.some((preset) => preset.id === model),
    [model],
  );
  const [modelSelect, setModelSelect] = useState(
    isPresetModel ? model : CUSTOM_MODEL_VALUE,
  );

  // @tanstack/react-form tracks validation & submission state cleanly
  const form = useForm({
    defaultValues: {
      model: initial.model,
      dailyLimit: String(initial.dailyLimit),
    },
  });

  const snapshot = useMemo(
    () =>
      JSON.stringify({
        enabled,
        apiKeyInput,
        clearApiKey,
        model,
        fallbackModel,
        dailyLimit,
        features,
      }),
    [enabled, apiKeyInput, clearApiKey, model, fallbackModel, dailyLimit, features],
  );

  const baselineRef = useRef(snapshot);

  function validateModelId(raw: string, label: string): string {
    const clean = raw.trim();
    if (!clean) {
      throw new Error(`${label} wajib diisi.`);
    }
    if (/\s/.test(clean) || clean.startsWith("models/")) {
      throw new Error(`${label} harus berupa ID model langsung (tanpa spasi atau awalan "models/"), mis. gemini-3.8-flash.`);
    }
    return clean;
  }

  async function saveAll() {
    let cleanModel: string;
    let cleanFallback: string | null = null;
    try {
      cleanModel = validateModelId(model, "Model Gemini Utama");
      if (fallbackModel.trim()) {
        cleanFallback = validateModelId(fallbackModel, "Model Cadangan");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Nama model tidak valid.";
      toast.error(msg);
      throw err;
    }

    const cleanKey = apiKeyInput.trim();
    if (cleanKey && cleanKey.length < 20) {
      const msg = "Format API key Gemini terlalu pendek (minimal 20 karakter).";
      toast.error(msg);
      throw new Error(msg);
    }

    const parsedLimit = Number(dailyLimit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 10000) {
      toast.error("Batas scan harian harus angka bulat antara 1 sampai 10.000.");
      throw new Error("Invalid dailyLimit");
    }

    const res = await saveAiSettingsAction({
      enabled,
      apiKey: cleanKey || null,
      clearApiKey,
      model: cleanModel,
      fallbackModel: cleanFallback,
      dailyLimit: parsedLimit,
      features,
    });
    if (!res.ok) {
      toast.error(res.message);
      throw new Error(res.message);
    }

    setApiKeyInput("");
    setClearApiKey(false);
    setModel(res.data.model);
    setFallbackModel(res.data.fallbackModel ?? "");
    baselineRef.current = JSON.stringify({
      enabled: res.data.enabled,
      apiKeyInput: "",
      clearApiKey: false,
      model: res.data.model,
      fallbackModel: res.data.fallbackModel ?? "",
      dailyLimit: String(res.data.dailyLimit),
      features: res.data.features,
    });
    router.refresh();
  }

  const { setDirty } = useSettingsSection("ai", saveAll);

  useEffect(() => {
    setDirty(snapshot !== baselineRef.current);
  }, [snapshot, setDirty]);

  async function handleTestConnection() {
    let cleanModel: string;
    try {
      cleanModel = validateModelId(model, "Model Gemini Utama");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Pilih atau isi nama model Gemini terlebih dahulu.";
      toast.error(msg);
      setTestResult(`Gagal: ${msg}`);
      return;
    }

    const cleanKey = apiKeyInput.trim();
    if (clearApiKey && !cleanKey) {
      const msg = "Key tersimpan ditandai untuk dihapus. Isi API Key baru atau batalkan penghapusan untuk menguji.";
      toast.error(msg);
      setTestResult(`Gagal: ${msg}`);
      return;
    }
    if (cleanKey && cleanKey.length < 20) {
      const msg = "Format API key Gemini terlalu pendek (minimal 20 karakter).";
      toast.error(msg);
      setTestResult(`Gagal: ${msg}`);
      return;
    }

    setTesting(true);
    setTestResult(null);
    try {
      const res = await testAiConnectionAction({
        apiKey: cleanKey || null,
        model: cleanModel,
      });
      if (!res.ok) {
        toast.error(res.message);
        setTestResult(`Gagal: ${res.message}`);
        return;
      }
      const msg = `Terhubung ke ${res.data.model} (${res.data.latencyMs} ms)`;
      setTestResult(msg);
      toast.success(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal menghubungi server untuk uji koneksi Gemini.";
      toast.error(msg);
      setTestResult(`Gagal: ${msg}`);
    } finally {
      setTesting(false);
    }
  }

  return (
    <form
      className="space-y-4"
      onKeyDown={focusNextFormField}
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <section className="rounded-lg border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-primary" />
              <h2 className="text-sm font-semibold">AI &amp; OCR Terpusat (Gemini)</h2>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Kelola API Key Gemini, model AI, kuota harian, dan fitur scan dokumen untuk seluruh modul dari satu tempat.
            </p>
          </div>
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-[13px] font-medium">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <span>{enabled ? "Aktif" : "Nonaktif"}</span>
          </label>
        </div>

        <div className="grid gap-4 p-4 md:grid-cols-2">
          <div className="space-y-3">
            <ErpFieldWrapper
              label="Gemini API Key"
              hint={
                initial.hasApiKey && !clearApiKey
                  ? `Tersimpan terenkripsi (${initial.maskedApiKey}). Isi di bawah hanya jika ingin mengganti key.`
                  : initial.hasEnvFallbackKey
                    ? "Belum ada key di database — tersedia fallback GEMINI_API_KEY dari environment server."
                    : "Key disimpan terenkripsi AES-256-GCM di server dan tidak pernah dikirim ulang ke browser."
              }
            >
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <KeyRound className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    type="password"
                    autoComplete="off"
                    className="pl-8 text-[13px]"
                    placeholder={
                      initial.hasApiKey && !clearApiKey
                        ? "Biarkan kosong untuk tetap memakai key tersimpan"
                        : "AIza..."
                    }
                    value={apiKeyInput}
                    onChange={(e) => {
                      setApiKeyInput(e.target.value);
                      setTestResult(null);
                      if (e.target.value) setClearApiKey(false);
                    }}
                  />
                </div>
                {initial.hasApiKey && !clearApiKey ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-lg"
                    onClick={() => {
                      setClearApiKey(true);
                      setApiKeyInput("");
                      setTestResult(null);
                    }}
                    title="Hapus API Key tersimpan"
                  >
                    <Trash2 className="size-4" />
                  </Button>
                ) : clearApiKey ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setClearApiKey(false);
                      setTestResult(null);
                    }}
                  >
                    Batal hapus
                  </Button>
                ) : null}
              </div>
            </ErpFieldWrapper>

            <ErpFieldWrapper
              label="Batas Scan Harian (Kuota)"
              hint={`Terpakai hari ini: ${initial.usedToday} / ${initial.dailyLimit} scan.`}
            >
              <Input
                type="number"
                min={1}
                max={10000}
                className="num text-[13px]"
                value={dailyLimit}
                onChange={(e) => setDailyLimit(e.target.value)}
              />
            </ErpFieldWrapper>
          </div>

          <div className="space-y-3">
            <ErpFieldWrapper
              label="Model Gemini Utama"
              hint="Pilih preset atau gunakan Custom Model ID untuk memakai model Gemini terbaru tanpa update aplikasi."
            >
              <NativeSelect
                value={modelSelect}
                onChange={(e) => {
                  const val = e.target.value;
                  setModelSelect(val);
                  setTestResult(null);
                  if (val !== CUSTOM_MODEL_VALUE) setModel(val);
                }}
              >
                {GEMINI_MODEL_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
                <option value={CUSTOM_MODEL_VALUE}>
                  Custom Model ID (ketik manual...)
                </option>
              </NativeSelect>
            </ErpFieldWrapper>

            {modelSelect === CUSTOM_MODEL_VALUE ? (
              <ErpFieldWrapper label="Custom Model ID" required>
                <Input
                  type="text"
                  className="text-[13px]"
                  placeholder="mis. gemini-3.8-flash atau gemini-3.5-flash-lite"
                  value={model}
                  onChange={(e) => {
                    setModel(e.target.value);
                    setTestResult(null);
                  }}
                />
              </ErpFieldWrapper>
            ) : null}

            <ErpFieldWrapper
              label="Model Cadangan (Opsional)"
              hint="Dipakai otomatis jika model utama gagal/rate-limit. Contoh: gemini-2.5-flash-lite"
            >
              <Input
                type="text"
                className="text-[13px]"
                placeholder="Kosongkan jika tidak perlu fallback"
                value={fallbackModel}
                onChange={(e) => setFallbackModel(e.target.value)}
              />
            </ErpFieldWrapper>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleTestConnection}
                disabled={testing}
              >
                {testing ? (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="mr-1.5 size-3.5" />
                )}
                Tes Koneksi Gemini
              </Button>
              {testResult ? (
                <span
                  className={
                    testResult.startsWith("Gagal:")
                      ? "text-xs font-medium text-destructive"
                      : "text-xs font-medium text-tone-green"
                  }
                >
                  {testResult}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-border bg-card">
        <div className="border-b border-border px-4 py-3">
          <h3 className="text-sm font-semibold">Fitur Otomatisasi per Modul</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Semua hasil scan AI selalu masuk sebagai draf untuk direview manusia — tidak pernah langsung memposting stok atau jurnal otomatis.
          </p>
        </div>
        <div className="divide-y divide-border">
          {AI_FEATURE_META.map((item) => (
            <label
              key={item.key}
              className={`flex items-start gap-3 px-4 py-3 ${
                item.ready ? "cursor-pointer" : "cursor-not-allowed opacity-60"
              }`}
            >
              <input
                type="checkbox"
                className="mt-1"
                disabled={!item.ready}
                checked={item.ready ? features[item.key] : false}
                onChange={(e) =>
                  setFeatures((prev) => ({ ...prev, [item.key]: e.target.checked }))
                }
              />
              <span className="flex-1">
                <span className="flex items-center gap-2 text-[13px] font-medium">
                  <span className="rounded bg-muted px-2 py-0.5 text-xs font-semibold">
                    {item.module}
                  </span>
                  <span>{item.label}</span>
                  {!item.ready ? (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                      Tahap Lanjutan
                    </span>
                  ) : null}
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {item.description}
                </span>
              </span>
            </label>
          ))}
        </div>
      </section>
    </form>
  );
}

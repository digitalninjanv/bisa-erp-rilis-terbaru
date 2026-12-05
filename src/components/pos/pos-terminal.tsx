"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { newUuid } from "@/lib/uuid";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { POS_DISPLAY_DEFAULTS, posDisplayStyle, useHydrated, usePosDisplayPrefs } from "@/components/pos/pos-display";
import { mergeProductCache } from "@/lib/pos/product-cache";
import { useGlobalBarcodeScan } from "@/components/pos/terminal/use-global-barcode-scan";
import {
  cartLineBaseQty, cartLineKey, type CartItem, type CustomerOption, type Method, type PaymentEntry,
  type ProductOption, type PosTerminalProps, type TerminalReservation,
} from "@/components/pos/terminal-types";
import { cartStorageKey, useCartPersistence } from "@/components/pos/use-cart-persistence";
import { useQuote } from "@/components/pos/use-quote";
import { usePosPaymentDraft } from "@/components/pos/terminal/use-pos-payment-draft";
import { useHeldSales } from "@/components/pos/use-held-sales";
import { useOfflineQueue } from "@/components/pos/use-offline-queue";
import { useReturnCredit } from "@/components/pos/use-return-credit";
import { PosTerminalModals } from "@/components/pos/terminal-dialogs";
import { useProductSearch } from "@/components/pos/terminal/use-product-search";
import { usePaymentPlan } from "@/components/pos/terminal/use-payment-plan";
import { useTerminalShortcuts } from "@/components/pos/terminal/use-terminal-shortcuts";
import type { TerminalShortcutAction } from "@/lib/pos/terminal-shortcuts";
import { defaultDueDate, useTerminalCheckout } from "@/components/pos/terminal/use-terminal-checkout";
import { ProductCatalog } from "@/components/pos/terminal/product-catalog";
import type { CompletedSaleInfo } from "@/components/pos/terminal/checkout-success-modal";
import { PosPrintQueue } from "@/components/pos/terminal/pos-print-queue";
import { addCartLine, changeCartLinePackaging, setCartLineDiscount, setCartLinePromotion, setCartLineQty, setCartLineSerial } from "@/components/pos/terminal/cart-lines";
import { PosCheckoutWorkspace } from "@/components/pos/terminal/pos-checkout-workspace";
import { TerminalMobileSurfaces } from "@/components/pos/terminal/terminal-mobile-surfaces";
import { PaymentDialog } from "@/components/pos/terminal/payment-dialog";
import { usePosPaymentDialog } from "@/components/pos/terminal/use-pos-payment-dialog";
import { usePosCustomerActions } from "@/components/pos/terminal/use-pos-customer-actions";
import { focusPosTenderedInput, useCloseMobileCartOnDesktop, useExitFullscreenOnEscape } from "@/components/pos/terminal/use-terminal-layout";
import { useTerminalReset } from "@/components/pos/terminal/use-terminal-reset";
import { useNewSaleReset } from "@/components/pos/terminal/use-new-sale-reset";
import { terminalPayState } from "@/components/pos/terminal/use-terminal-pay-state";
import { useTerminalPromotions } from "@/components/pos/terminal/use-terminal-promotions";
import { useApplyReservation } from "@/components/pos/terminal/use-apply-reservation";
import { HeldOrdersDrawer } from "@/components/pos/terminal/held-orders-drawer";
import { RecentSalesDrawer } from "@/components/pos/terminal/recent-sales-drawer";
import { SessionSummaryDrawer } from "@/components/pos/terminal/session-summary-drawer";
export type { TerminalReservation };
export function PosTerminal({
  companyId, userId, canReprint, canReturn, canSession, cashierName, sessionOpenedAt = null, companyName, warehouseId, warehouses, categories, methods, creditMethod,
  debtMethod, initialProducts, qrisImage, groups, sessionOpen, sessionId = null,
  heldCount, resumeId, prefillCreditNumber = null, posOfflineEnabled = false, offlineTaxRate = 0,
  offlineRoundingMode = "none", receivableDefaultTermDays = 7, reservations = [], promotions = [],
  canDiscount = false, posDiscountThresholdPercent = 10,
  allowNegativeStock = false, receiptProfile,
}: PosTerminalProps) {
  const storageKey = cartStorageKey(companyId, userId);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [clearCartConfirmOpen, setClearCartConfirmOpen] = useState(false);
  const [cache, setCache] = useState<Record<string, ProductOption>>(
    Object.fromEntries(initialProducts.map((p) => [p.id, p])),
  );
  // Baris serial belum lengkap tidak di-quote; status diturunkan dari
  // cart+cache (S4: seri per satuan dasar, bukan per kemasan).
  const serialIncomplete = cart.some((line) => {
    if (!cache[line.productId]?.trackSerial) return false;
    const filled = (line.serialNumbers ?? []).filter((value) => value.trim()).length;
    return filled !== cartLineBaseQty(line, cache[line.productId]);
  });
  const [selectedWarehouse, setSelectedWarehouse] = useState(warehouseId);
  const [selectedCategory, setSelectedCategory] = useState("");
  const [reservationId, setReservationId] = useState<string | null>(null);
  const [groupId, setGroupId] = useState("");
  const [mode, setMode] = useState<"single" | "mixed">("single");
  const [singleMethod, setSingleMethod] = useState(
    () => methods.find((method) => method.type === "cash")?.id ?? methods[0]?.id ?? "",
  );
  const [entries, setEntries] = useState<Record<string, PaymentEntry>>({});
  // Resume tahanan: id dihapus sesudah sukses; total snapshot dibandingkan (D-9).
  const [heldSaleId, setHeldSaleId] = useState<string | null>(null);
  const [heldTotal, setHeldTotal] = useState<number | null>(null);

  // POS2-05: konfirmasi non-tunai terikat (metode,total); ganti salah satu = gugur.
  const [nonCashConfirmedFor, setNonCashConfirmedFor] = useState<{
    methodId: string;
    total: number;
  } | null>(null);

  usePosPaymentDraft({
    companyId,
    userId,
    methods,
    cartCount: cart.length,
    mode,
    setMode,
    singleMethod,
    setSingleMethod,
    entries,
    setEntries,
    nonCashConfirmedFor,
    setNonCashConfirmedFor,
  });

  const [lastSale, setLastSale] = useState<CompletedSaleInfo | null>(null);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [heldDrawerOpen, setHeldDrawerOpen] = useState(false);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [sessionDrawerOpen, setSessionDrawerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const { paymentOpen, setPaymentOpen, openPayment } = usePosPaymentDialog({
    cartCount: cart.length,
    setMobileCartOpen,
  });

  const [customer, setCustomer] = useState<CustomerOption | null>(null);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customerResults, setCustomerResults] = useState<CustomerOption[]>([]);
  const [customerSearching, setCustomerSearching] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickName, setQuickName] = useState("");
  const [quickPhone, setQuickPhone] = useState("");
  const [quickBusy, setQuickBusy] = useState(false);
  const [dueDate, setDueDate] = useState<string>(() => defaultDueDate(receivableDefaultTermDays));
  const [completedSale, setCompletedSale] = useState<CompletedSaleInfo | null>(null);

  const idempotencyKey = useRef(newUuid());
  // POS-IDEM-01: kunci quote boleh dipakai ulang sampai checkout dicoba;
  const checkoutAttempted = useRef(false);
  const checkoutInFlight = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  // POS2-03/A-28: Enter cepat = scan; fokus awal di kotak cari; addProduct mengembalikan fokus.
  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  const { prefs: display, update: updateDisplay, reset: resetDisplay } = usePosDisplayPrefs();
  const hydrated = useHydrated();
  const [fullscreenOverride, setFullscreenOverride] = useState<boolean | null>(null);
  const fullscreen = fullscreenOverride ?? (hydrated && display.autoFullscreen);

  // POS2-01: sidik jari keadaan yang menentukan quote — gudang,
  // kelompok harga, dan baris lengkap (qty, diskon, nomor seri).
  const cartSignature = useMemo(
    () =>
      JSON.stringify({
        warehouseId: selectedWarehouse,
        groupId,
        // POS-05: ikatan kelompok harga bergantung pada pelanggan.
        customerId: customer?.id ?? null,
        // FIX-GDG Tahap 4 (butir b): reservasi mengubah hasil quote
        // (domain mengecualikan stok tereservasi ini dari pengurangan
        // stok bebas) — wajib masuk sidik agar quote diperbarui.
        reservationId,
        lines: cart.map((line) => ({
          productId: line.productId,
          // S4: kemasan adalah bagian identitas baris — quote wajib
          // dihitung ulang saat satuan baris berganti.
          packagingId: line.packagingId ?? null,
          qty: line.qty,
          discountType: line.discountType ?? null,
          discountValue: line.discountValue ?? 0,
          promotionId: line.promotionId ?? null,
          promotionVersion: line.promotionVersion ?? null,
          serialNumbers: (line.serialNumbers ?? []).map((value) => value.trim()),
        })),
      }),
    [cart, selectedWarehouse, groupId, customer?.id, reservationId],
  );

  // ARS2-01: hook stabil (persistensi, quote, tahanan, offline); urutan efek dipertahankan.
  const { cartLoaded, resumeGuardRef, storedActiveRef } = useCartPersistence({
    storageKey,
    resumeId,
    warehouses,
    groups,
    cart,
    cache,
    groupId,
    selectedWarehouse,
    heldSaleId,
    heldTotal,
    reservationId,
    customer,
    dueDate,
    setCart,
    setCache,
    setGroupId,
    setSelectedWarehouse,
    setHeldSaleId,
    setHeldTotal,
    setReservationId,
    setCustomer,
    setDueDate,
  });

  const { resetPaymentInputs, resetNewSaleContext } = useTerminalReset({
    setEntries,
    setNonCashConfirmedFor,
    setCustomer,
    setCustomerQuery,
    setCustomerResults,
    setDueDate,
    receivableDefaultTermDays,
  });

  const offlineQuotePayload = useMemo(() => {
    if (!posOfflineEnabled) return null;
    const g = groups.find((row) => row.id === groupId);
    return {
      enabled: true,
      catalog: cache,
      group: g
        ? {
            roundingStep: g.roundingStep,
            roundingDirection: g.roundingDirection as "down" | "up" | "nearest",
            roundCashTotal: g.roundCashTotal,
          }
        : null,
      priceRules: g?.priceRules, taxRate: offlineTaxRate,
      companyRoundingMode: offlineRoundingMode,
      promotions,
    };
  }, [posOfflineEnabled, groups, groupId, cache, offlineTaxRate, offlineRoundingMode, promotions]);

  const {
    quote, quoting, quoteError, quoteBusy, quoteLine, setQuoteResult, setQuoteNonce,
  } = useQuote({
    cart, selectedWarehouse, groupId, customerId: customer?.id ?? null,
    reservationId, cartSignature, serialIncomplete, setCache, offlineQuote: offlineQuotePayload,
  });
  const total = quote?.total ?? 0;
  const clearQuoteForResume = useCallback(() => setQuoteResult(null), [setQuoteResult]);

  const {
    holdOpen,
    setHoldOpen,
    holdLabel,
    setHoldLabel,
    resumeOffer,
    resumeHolding,
    hold,
    applyResume,
    resumeById,
    resumeHoldActiveFirst,
    resumeCancel,
  } = useHeldSales({
    resumeId,
    cart,
    groupId,
    selectedWarehouse,
    reservationId,
    customerId: customer?.id ?? null,
    dueDate,
    warehouses,
    groups,
    setCart,
    setGroupId,
    setSelectedWarehouse,
    setReservationId,
    setHeldSaleId,
    setHeldTotal,
    setCustomer,
    setDueDate,
    resumeGuardRef,
    storedActiveRef,
    onHoldSuccess: () => {
      resetNewSaleContext();
      searchRef.current?.focus();
    },
    onResumeApplied: resetPaymentInputs,
    clearQuote: clearQuoteForResume,
  });

  const resetNewSale = useNewSaleReset({
    storageKey,
    setCart,
    resetNewSaleContext,
    setGroupId,
    setHeldSaleId,
    setHeldTotal,
    setReservationId,
    setQuoteResult,
    searchRef,
  });

  const {
    online,
    queuedCount,
    setQueuedCount,
    oldestQueuedAt,
    setOldestQueuedAt,
    syncing,
    syncOfflineQueue,
  } = useOfflineQueue({ posOfflineEnabled, companyId, userId });

  // POS2-05: konfirmasi hanya berlaku untuk metode & total yang
  // persis dikonfirmasi kasir.
  const nonCashConfirmed =
    nonCashConfirmedFor !== null &&
    nonCashConfirmedFor.methodId === singleMethod &&
    nonCashConfirmedFor.total === total;
  // Metode kredit pelanggan ikut dikenal peta metode agar simulasi
  // alokasi campuran (mixedPlan) memperlakukannya sebagai pembayaran
  // non-tunai — tetapi ia tidak dirender di daftar metode biasa.
  // POS-1 (D-19): metode utang (tipe credit) juga dikenal peta ini agar
  // alokasi & kembalian disimulasikan sebagai pembayaran kredit.
  const methodById = useMemo(() => {
    const all: Method[] = [...methods];
    if (creditMethod) {
      all.push({
        id: creditMethod.id,
        code: "CUSTCREDIT",
        name: creditMethod.name,
        type: "customer_credit",
        instructions: null,
      });
    }
    if (debtMethod) {
      all.push({
        id: debtMethod.id,
        code: "CREDIT",
        name: debtMethod.name,
        type: "credit",
        instructions: null,
      });
    }
    return new Map(all.map((m) => [m.id, m]));
  }, [methods, creditMethod, debtMethod]);
  const single = methodById.get(singleMethod);
  const isCreditSingle = single?.type === "credit";
  const cashTendered = Number(entries[singleMethod || "__none"]?.tendered ?? 0);

  const { search, setSearch, products, page, pageFull, searching, resultsCurrent, scanBarcode, goToPage } =
    useProductSearch({ cart, cache, initialProducts, initialWarehouse: warehouseId, selectedWarehouse, selectedCategory, setCache, checkoutInFlight, idempotencyKey });

  const cartProductIdsRef = useRef<string[]>([]);
  useEffect(() => {
    cartProductIdsRef.current = cart.map((line) => line.productId);
  }, [cart]);

  const addProduct = useCallback(
    (product: ProductOption, packagingId?: string | null) => {
      if (checkoutInFlight.current) return;
      // POS-1: produk terlacak stok yang habis tidak dapat masuk
      // keranjang — penjaga ini juga menolak jalur scan barcode, yang
      // menambahkan lewat fungsi yang sama. Diabaikan jika stok minus diizinkan.
      if (product.trackStock && product.stock <= 0 && !allowNegativeStock) {
        toast.error(`Stok ${product.name} habis — produk tidak dapat ditambahkan ke keranjang.`);
        return;
      }
      // S4: pindai barcode kemasan (atau pilihan eksplisit pemanggil)
      // menambahkan baris KEMASAN itu; klik kartu biasa tetap satuan
      // dasar. Baris digabung per (produk, kemasan).
      setCart((current) => addCartLine(current, product.id, packagingId ?? null));
      setCache((current) =>
        mergeProductCache(current, [product], cartProductIdsRef.current),
      );
      setSearch("");
      searchRef.current?.focus();
    },
    [setSearch, allowNegativeStock],
  );

  const applyReservation = useApplyReservation({
    cache,
    selectedWarehouse,
    setReservationId,
    setCart,
    addProduct,
  });

  // T3R-4: sidik jari state pembayaran (metode + nominal + diterima +
  // referensi, termasuk mode & metode tunggal terpilih). Perubahan
  // pembayaran sesudah percobaan checkout harus ikut mengganti kunci
  // idempotensi — bila tidak, checkout ulang memutar ulang penjualan
  // lama dan pembayaran yang sebenarnya diterima tidak tercatat.
  const paymentsFingerprint = useMemo(
    () =>
      JSON.stringify({
        mode,
        singleMethod,
        entries: Object.entries(entries)
          .map(
            ([methodId, entry]) =>
              [methodId, entry.amount, entry.tendered, entry.reference, entry.fee] as const,
          )
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        // POS-1 (D-19): pelanggan & jatuh tempo penjualan utang ikut
        // menjadi sidik jari — menggantinya sesudah percobaan checkout
        // harus memutar kunci agar piutang tidak tercatat ke pelanggan
        // atau tempo yang salah.
        customerId: customer?.id ?? null,
        dueDate,
      }),
    [mode, singleMethod, entries, customer, dueDate],
  );

  // POS-IDEM-01: ganti kunci idempotensi setiap kali isi transaksi
  // berubah SETELAH ada percobaan checkout (sukses maupun gagal) — tanpa
  // ini, checkout ulang atas keranjang yang sudah diedit akan memutar
  // ulang penjualan lama dan item tambahan hilang senyap.
  useEffect(() => {
    if (!checkoutAttempted.current) return;
    checkoutAttempted.current = false;
    idempotencyKey.current = newUuid();
  }, [cart, groupId, heldSaleId, reservationId, selectedWarehouse, paymentsFingerprint]);

  // S4: penyunting baris berkunci (produk, kemasan) — logika murninya
  // hidup di terminal/cart-lines.ts, komponen ini hanya mengikatnya
  // ke state keranjang.
  const setQty = (key: string, qty: number) =>
    setCart((current) => {
      const line = current.find((item) => cartLineKey(item) === key);
      const product = line ? cache[line.productId] : undefined;
      const serialCount =
        line && product?.trackSerial
          ? Math.max(0, Math.floor(cartLineBaseQty({ ...line, qty }, product)))
          : undefined;
      return setCartLineQty(current, key, qty, serialCount);
    });
  const setSerial = (key: string, idx: number, val: string) => setCart((c) => setCartLineSerial(c, key, idx, val));
  const setLinePackaging = (key: string, packId: string | null) => setCart((c) => changeCartLinePackaging(c, key, packId));
  const setLineDiscount = (key: string, t: "percent" | "nominal" | null, v: number) => setCart((c) => setCartLineDiscount(c, key, t, v));
  const setLinePromotion = (key: string, promotion: import("@/lib/pos/promotions").PromotionRule | null) => setCart((c) => setCartLinePromotion(c, key, promotion));

  const {
    mixedPlan,
    change,
    outstanding,
    mixedShortfall,
    cashShortfall,
    cashTenderMissing,
    hasCashUnderpay,
    debtEntryAmount,
    debtActive,
    debtAmount,
    nonCashNeedsConfirm,
  } = usePaymentPlan({
    mode,
    entries,
    methodById,
    total,
    singleMethod,
    single,
    isCreditSingle,
    cashTendered,
    debtMethod,
  });

  const credit = useReturnCredit({
    creditMethod,
    total,
    mixedAppliedTotal: mixedPlan.appliedTotal,
    prefillCreditNumber,
    entries,
    setEntries,
    setMode,
  });
  const { appliedCredit, resetCredit } = credit;

  const { checkout, submitting, pendingCheckout, recoveryError, retryPendingCheckout, discardPendingCheckout } = useTerminalCheckout({
    cart, cartSignature, cartLoaded, sessionOpen, mode, singleMethod, single, cashTendered, entries, methodById,
    outstanding, debtActive, debtAmount, customer, dueDate, total, quote, cache, posOfflineEnabled,
    reservationId, selectedWarehouse, groupId, storageKey, sessionId, userId, companyId, receiptProfile,
    receivableDefaultTermDays, canDiscount, discountThresholdPercent: posDiscountThresholdPercent,
    allowNegativeStock, appliedCredit, setCart, setCustomer,
    setCustomerQuery, setCustomerResults, setDueDate, resetCredit, resetPaymentInputs, setGroupId,
    setQuoteResult,
    heldSaleId, setHeldSaleId, setHeldTotal, setLastSale, setReservationId, setQueuedCount,
    setOldestQueuedAt,
    idempotencyKeyRef: idempotencyKey, checkoutAttemptedRef: checkoutAttempted,
    inFlightRef: checkoutInFlight,
    onCheckoutSuccess: (sale) => {
      setMobileCartOpen(false);
      setPaymentOpen(false);
      setCompletedSale(sale);
      setMode("single");
      setSingleMethod(methods.find((method) => method.type === "cash")?.id ?? methods[0]?.id ?? "");
    },
  });

  useGlobalBarcodeScan({
    scanBarcode,
    addProduct,
    setSearch,
    searchRef,
    enabled: !submitting && !pendingCheckout && !recoveryError && sessionOpen && !holdOpen && !resumeOffer && !completedSale,
  });

  const { payDisabled, payLabel, openDisabled, openLabel } = terminalPayState({
    cartLoaded,
    pendingCheckout,
    recoveryError,
    submitting,
    cartCount: cart.length,
    sessionOpen,
    quote,
    quoting,
    quoteError,
    quoteBusy,
    nonCashNeedsConfirm,
    nonCashConfirmed,
    hasCashUnderpay,
    cashTenderMissing,
    cashShortfall,
    mixedShortfall,
    outstanding,
    total,
    serialIncomplete,
  });

  // A-28 UI-1 (UX-B01/B03): pintasan global terminal (peta tombol di
  // lib/pos/terminal-shortcuts); ditahan selama dialog Tahan/Resume.
  useTerminalShortcuts({
    suspended: submitting || Boolean(pendingCheckout) || Boolean(recoveryError) || holdOpen || Boolean(resumeOffer) || Boolean(completedSale) || paymentOpen || heldDrawerOpen || historyDrawerOpen || sessionDrawerOpen || menuOpen,
    onShortcut: (action: TerminalShortcutAction) => {
      if (checkoutInFlight.current) return;
      switch (action) {
        case "open-held":
          setHeldDrawerOpen(true);
          break;
        case "open-history":
          setHistoryDrawerOpen(true);
          break;
        case "open-session":
          setSessionDrawerOpen(true);
          break;
        case "open-menu":
          setMenuOpen(true);
          break;
        case "focus-search":
          searchRef.current?.focus();
          searchRef.current?.select();
          break;
        case "focus-tendered": {
          // Panel pembayaran kini dialog; buka dulu, lalu fokus ke
          // input tunai. Id tetap satu sumber untuk desktop/mobile.
          if (cart.length === 0) break;
          setMobileCartOpen(false);
          setPaymentOpen(true);
          window.requestAnimationFrame(() =>
            window.requestAnimationFrame(() => focusPosTenderedInput(false)),
          );
          break;
        }
        case "exact-cash":
          // Uang Pas: cermin persis chip "Uang Pas" mode tunggal.
          if (mode === "single" && single?.type === "cash" && total > 0) {
            setPaymentOpen(true);
            setEntries((current) => ({
              ...current,
              [singleMethod]: {
                amount: String(total),
                tendered: String(total),
                reference: current[singleMethod]?.reference ?? "",
              },
            }));
          }
          break;
        case "hold":
          if (cart.length > 0) setHoldOpen(true);
          break;
        case "pay":
          // F9 membuka dialog pembayaran; checkout tetap dari tombol
          // Bayar di dalam dialog agar nominal tunai dapat dicek.
          if (cart.length > 0) setPaymentOpen(true);
          break;
        case "toggle-mode":
          setMode((current) => (current === "single" ? "mixed" : "single"));
          break;
        case "clear-cart":
          if (cart.length > 0) {
            setClearCartConfirmOpen(true);
          }
          break;
      }
    },
  });

  const { quickAddCustomer } = usePosCustomerActions({
    debtActive,
    customer,
    setCustomer,
    customerQuery,
    setCustomerResults,
    setCustomerSearching,
    quickName,
    quickPhone,
    setQuickName,
    setQuickPhone,
    setQuickAddOpen,
    setQuickBusy,
  });

  // POS-1 (D-19): isi baris utang campuran sebesar sisa tagihan —
  // nominal utang memang didefinisikan sebagai sisa yang tidak dibayar
  // metode lain.
  function fillDebtRemainder() {
    if (!debtMethod) return;
    const remainder = debtEntryAmount + outstanding;
    if (remainder <= 0) {
      toast.error("Tidak ada sisa tagihan untuk dijadikan piutang.");
      return;
    }
    setEntries((current) => ({
      ...current,
      [debtMethod.id]: {
        amount: String(remainder),
        tendered: "",
        reference: current[debtMethod.id]?.reference ?? "",
      },
    }));
  }

  useExitFullscreenOnEscape({
    fullscreen,
    suspended: submitting || holdOpen || Boolean(resumeOffer) || Boolean(completedSale) || mobileCartOpen || paymentOpen,
    setFullscreenOverride,
  });

  const selectedGroup = groups.find((g) => g.id === groupId);
  const { availablePromotions, applyPromotion } = useTerminalPromotions({
    promotions, cart, cache, quoteLine, setLinePromotion,
  });

  const themeStyle = posDisplayStyle(hydrated ? display : POS_DISPLAY_DEFAULTS);
  const openHeldDrawer = useCallback(() => setHeldDrawerOpen(true), [setHeldDrawerOpen]);
  const openHistoryDrawer = useCallback(() => setHistoryDrawerOpen(true), [setHistoryDrawerOpen]);
  const openSessionDrawer = useCallback(() => setSessionDrawerOpen(true), [setSessionDrawerOpen]);
  const cartPanelProps = {
    cart, cache, quote, quoteLine, total, heldTotal, groupId, setGroupId, groups,
    selectedGroup, heldCount, setCart, onClearCart: resetNewSale, onOpenHeldDrawer: openHeldDrawer, setQty, setSerial,
    setLinePackaging, setLineDiscount, quoteBusy, allowNegativeStock,
    availablePromotions, onApplyPromotion: applyPromotion,
    customer, setCustomer, customerQuery, setCustomerQuery, customerResults, customerSearching,
  };

  const paymentPanelProps = {
    companyName, mode, setMode, methods, single, singleMethod, setSingleMethod,
    entries, setEntries, total, change, cashShortfall, isCreditSingle, debtMethod, debtActive,
    debtAmount, qrisImage, nonCashNeedsConfirm, nonCashConfirmed, setNonCashConfirmedFor,
    creditMethod, credit, customer, setCustomer, customerQuery, setCustomerQuery,
    customerResults, customerSearching, quickAddOpen, setQuickAddOpen, quickName,
    setQuickName, quickPhone, setQuickPhone, quickBusy, quickAddCustomer, dueDate,
    setDueDate, outstanding, mixedPlan, fillDebtRemainder, cart, serialIncomplete,
    quoteError, quote, setQuoteNonce, payDisabled, payLabel, checkout, setHoldOpen,
    sessionOpen, lastSale, canReprint,
    onReopenLastSale: () => lastSale && setCompletedSale({ ...lastSale, skipAutoPrint: true }),
  };

  useCloseMobileCartOnDesktop(setMobileCartOpen);
  return (
    <div
      style={{
        "--pos-cart-w": `${display.cartWidth}px`,
        ...themeStyle,
      } as React.CSSProperties}
      className={cn(
        "pos-terminal-root grid gap-3 rounded-xl bg-[var(--pos-canvas)] p-2.5 pb-20 lg:grid-cols-[minmax(0,1fr)_var(--pos-cart-w)] lg:p-3",
        fullscreen &&
          "fixed inset-0 z-[65] h-dvh rounded-none overflow-y-auto p-3 lg:overflow-hidden",
      )}
    >
      <PosPrintQueue companyId={companyId} userId={userId} />
      <div className="contents" inert={submitting || paymentOpen}>
        <ProductCatalog
          searchRef={searchRef}
          search={search}
          setSearch={setSearch}
          products={products}
          searching={searching}
          resultsCurrent={resultsCurrent}
          page={page}
          pageFull={pageFull}
          goToPage={goToPage}
          scanBarcode={scanBarcode}
          addProduct={addProduct}
          warehouses={warehouses}
          categories={categories}
          selectedWarehouse={selectedWarehouse}
          setSelectedWarehouse={setSelectedWarehouse}
          selectedCategory={selectedCategory}
          setSelectedCategory={setSelectedCategory}
          setReservationId={setReservationId}
          reservations={reservations}
          reservationId={reservationId}
          applyReservation={applyReservation}
          sessionOpen={sessionOpen}
          sessionId={sessionId}
          cashierName={cashierName}
          sessionOpenedAt={sessionOpenedAt}
          canReturn={canReturn}
          canSession={canSession}
          heldCount={heldCount}
          posOfflineEnabled={posOfflineEnabled}
          online={online}
          queuedCount={queuedCount}
          oldestQueuedAt={oldestQueuedAt}
          syncing={syncing}
          syncOfflineQueue={syncOfflineQueue}
          cart={cart}
          display={display}
          updateDisplay={updateDisplay}
          resetDisplay={resetDisplay}
          fullscreen={fullscreen}
          setFullscreenOverride={setFullscreenOverride}
          allowNegativeStock={allowNegativeStock}
          onOpenHeldDrawer={openHeldDrawer}
          onOpenHistoryDrawer={openHistoryDrawer}
          onOpenSessionDrawer={openSessionDrawer}
          menuOpen={menuOpen}
          onMenuOpenChange={setMenuOpen}
        />

        {/* Cart + payment */}
        <aside
          id="pos-cart"
          className={cn(
            "hidden min-w-0 lg:block lg:overflow-x-hidden",
            // POS2-04: panel keranjang sticky saat produk menggulir.
            !fullscreen &&
              "lg:sticky lg:top-16 lg:h-[calc(100dvh-76px)] lg:self-start lg:overflow-y-auto lg:pr-1",
            fullscreen && "lg:min-h-0 lg:overflow-y-auto lg:pr-1",
          )}
        >
          <PosCheckoutWorkspace
            cartProps={cartPanelProps}
            onOpenPayment={openPayment}
            onHold={() => setHoldOpen(true)}
            openDisabled={openDisabled}
            openLabel={openLabel}
            sessionOpen={sessionOpen}
          />
        </aside>
      </div>

      <TerminalMobileSurfaces
        mobileCartOpen={mobileCartOpen}
        onMobileCartOpenChange={(open) => {
          if (!checkoutInFlight.current) setMobileCartOpen(open);
        }}
        onCloseCart={() => setMobileCartOpen(false)}
        submitting={submitting}
        paymentOpen={paymentOpen}
        cartProps={cartPanelProps}
        openPayment={openPayment}
        onHold={() => setHoldOpen(true)}
        openDisabled={openDisabled}
        openLabel={openLabel}
        sessionOpen={sessionOpen}
        cart={cart}
        total={total}
        lastItemName={cache[cart[cart.length - 1]?.productId ?? ""]?.name ?? null}
        themeStyle={themeStyle}
      />

      <PaymentDialog
        open={paymentOpen}
        onOpenChange={setPaymentOpen}
        onClose={() => setPaymentOpen(false)}
        themeStyle={themeStyle}
        finalFocus={searchRef}
        {...paymentPanelProps}
      />

      <PosTerminalModals
        holdOpen={holdOpen}
        holdLabel={holdLabel}
        setHoldLabel={setHoldLabel}
        setHoldOpen={setHoldOpen}
        hold={hold}
        resumeOffer={resumeOffer}
        resumeHolding={resumeHolding}
        resumeHoldActiveFirst={resumeHoldActiveFirst}
        applyResume={applyResume}
        resumeCancel={resumeCancel}
        completedSale={completedSale}
        setCompletedSale={setCompletedSale}
        canReprint={canReprint}
        companyId={companyId}
        userId={userId}
        pendingCheckout={pendingCheckout}
        recoveryError={recoveryError}
        submitting={submitting}
        retryPendingCheckout={() => void retryPendingCheckout()}
        discardPendingCheckout={discardPendingCheckout}
        searchRef={searchRef}
        mobileCartOpen={mobileCartOpen}
        clearCartConfirmOpen={clearCartConfirmOpen}
        onCancelClearCart={() => setClearCartConfirmOpen(false)}
        onConfirmClearCart={() => {
          resetNewSale();
          setClearCartConfirmOpen(false);
        }}
      />

      <HeldOrdersDrawer open={heldDrawerOpen} onOpenChange={setHeldDrawerOpen} onResumeHeld={resumeById} themeStyle={themeStyle} />
      <RecentSalesDrawer open={historyDrawerOpen} onOpenChange={setHistoryDrawerOpen} canReprint={canReprint} themeStyle={themeStyle} />
      <SessionSummaryDrawer open={sessionDrawerOpen} onOpenChange={setSessionDrawerOpen} cashierName={cashierName} canSession={canSession} themeStyle={themeStyle} />
    </div>
  );
}

import { useRef, useState } from "react";
import {
  isDesktop,
  chooseOutputDirectory,
  processBatch,
  batchStatus as loadBatchStatus,
  runBatch,
  retryBatch,
  cancelBatch,
  discardBatch,
  cancelBatchProcessing,
  type BatchStatus,
} from "./desktop";
import type { useModels } from "./useModels";

type EnsureModels = ReturnType<typeof useModels>["ensureDenoiseModels"];

function batchOutcome(result: BatchStatus) {
  return result.jobs.some((job) => job.state === 4)
    ? "Batch cancelled."
    : `Batch export finished: ${result.completed}/${result.jobs.length} complete`;
}

export function useBatchExport({ ensureDenoiseModels, setNotice, setProgress, reportModelDownload, processing }: {
  ensureDenoiseModels: EnsureModels;
  setNotice: (message: string) => void;
  setProgress: (message: string) => void;
  reportModelDownload: (name: string) => void;
  processing: boolean;
}) {
  const batchCancelled = useRef(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchDialogOpen, setBatchDialogOpen] = useState(false);
  const [batchQueue, setBatchQueue] = useState<BatchStatus | null>(null);
  const [batchRecoveryError, setBatchRecoveryError] = useState("");
  const [pending, setPending] = useState(false);
  const blocked = pending || processing || batchBusy;

  function onProgress({ jobs, snapshot, completed, remaining }: Partial<BatchStatus>) {
    if (jobs && snapshot) {
      setBatchQueue(current => current?.snapshot === snapshot
        ? { snapshot, jobs, completed: completed ?? 0, remaining: remaining ?? 0 }
        : current);
    }
  }

  async function recover(show = true) {
    setPending(true);
    try {
      const status = await loadBatchStatus();
      setBatchQueue(status);
      setBatchRecoveryError(status.recoveryError ?? "");
      setBatchDialogOpen(show && Boolean(status.snapshot) && !status.recoveryError);
    } catch (error) {
      setBatchQueue(null);
      setBatchRecoveryError(String(error));
    } finally {
      setPending(false);
    }
  }

  async function start(sources: string[], prepare: (isCancelled: () => boolean) => Promise<Parameters<EnsureModels>[0]>) {
    if (blocked) return;
    if (!isDesktop()) {
      setNotice("Batch export requires the desktop application.");
      return;
    }
    if (!sources.length) {
      setNotice("Select at least one RAW photograph first.");
      return;
    }
    setPending(true);
    let prepared = false;
    let created = false;
    try {
      const directory = await chooseOutputDirectory();
      if (!directory) return;
      setBatchQueue(null);
      setBatchRecoveryError("");
      setPending(false);
      setBatchDialogOpen(true);
      setBatchBusy(true);
      batchCancelled.current = false;
      setProgress("Preparing export…");
      const isCancelled = () => batchCancelled.current;
      const recipes = await prepare(isCancelled);
      await ensureDenoiseModels(recipes, {
        scope: "batch",
        isCancelled,
        onDownload: reportModelDownload,
      });
      prepared = true;
      setProgress("Creating batch queue…");
      const result = await processBatch(
        sources,
        directory,
        recipes,
        isCancelled,
        (status) => {
          created = true;
          setBatchQueue(status);
          setNotice(`Batch export: ${status.completed}/${status.jobs.length} complete`);
        },
      );
      setBatchRecoveryError("");
      setNotice(batchOutcome(result));
    } catch (error) {
      if (!created) setBatchDialogOpen(false);
      await recover(created);
      setNotice(!prepared && batchCancelled.current ? "Batch cancelled." : `Batch export failed: ${String(error)}`);
    } finally {
      setPending(false);
      setProgress("");
      setBatchBusy(false);
    }
  }

  async function closeBatchDialog() {
    if (!batchBusy) {
      setBatchDialogOpen(false);
      return;
    }
    try {
      batchCancelled.current = true;
      setNotice("Cancelling batch after the current processing checkpoint…");
      await cancelBatchProcessing();
    } catch (error) {
      setNotice(`Could not cancel batch: ${String(error)}`);
    }
  }

  async function retry() {
    const snapshot = batchQueue?.snapshot;
    if (blocked || !snapshot || batchRecoveryError) return;
    batchCancelled.current = false;
    setBatchBusy(true);
    try {
      setBatchQueue(await retryBatch(snapshot));
      const result = await (batchCancelled.current ? cancelBatch(snapshot) : runBatch(snapshot));
      setBatchQueue(result);
      setBatchRecoveryError("");
      setNotice(batchOutcome(result));
    } catch (error) {
      setNotice(`Batch export failed: ${String(error)}`);
      await recover();
    } finally {
      setProgress("");
      setBatchBusy(false);
    }
  }

  async function discard() {
    if (blocked || !batchQueue?.snapshot) return;
    setPending(true);
    try {
      setBatchQueue(await discardBatch(batchQueue.snapshot));
      setBatchRecoveryError("");
      setBatchDialogOpen(false);
      setNotice("Batch recovery data was discarded.");
    } catch (error) {
      await recover();
      setNotice(`Could not discard batch recovery data: ${String(error)}`);
    } finally {
      setPending(false);
    }
  }

  return {
    start, recover, onProgress, blocked, batchBusy,
    hasSavedBatch: Boolean(batchQueue?.snapshot || batchRecoveryError),
    open: () => setBatchDialogOpen(true),
    dialog: { batchDialogOpen, batchBusy, batchQueue, batchRecoveryError, blocked, closeBatchDialog, retry, discard },
  };
}

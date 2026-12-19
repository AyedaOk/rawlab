import { useLayoutEffect, useRef } from "react";
import type { useBatchExport } from "./useBatchExport";

type Props = ReturnType<typeof useBatchExport>["dialog"] & { progress: string };

export default function BatchDialog({ batchDialogOpen, batchBusy, batchQueue, batchRecoveryError,
  blocked, closeBatchDialog, retry, discard, progress }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const visible = batchDialogOpen && Boolean(batchBusy || batchQueue?.snapshot || batchRecoveryError);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    // Tab can move focus out of the webview, targeting the body on the next key.
    const isolate = (event: KeyboardEvent) => event.stopPropagation();
    document.addEventListener("keydown", isolate);
    return () => {
      document.removeEventListener("keydown", isolate);
      element.close();
    };
  }, [visible]);
  if (!visible) return null;
  return (
    <dialog ref={dialog} className="modal-backdrop" aria-labelledby="export-dialog-title"
      onCancel={(event) => { event.preventDefault(); void closeBatchDialog(); }}>
      <section className="export-dialog">
        <div className="export-dialog-header">
          <div><h2 id="export-dialog-title">Batch export</h2><p>{batchBusy ? progress || "Preparing export…" : `${batchQueue?.completed ?? 0} complete`}</p></div>
          <button className="subtle" onClick={() => void closeBatchDialog()}>{batchBusy ? "Cancel" : "Close"}</button>
        </div>
        <div className="export-dialog-jobs">
          {batchRecoveryError && <p role="alert">{batchRecoveryError}</p>}
          {batchQueue?.jobs.map((job) => <div className="export-dialog-job" key={`${job.source}:${job.output}`}>
            <span className={`batch-state state-${job.state}`}>{["Pending","Running","Completed","Failed","Cancelled"][job.state]}</span>
            <span>{job.source.split(/[\\/]/).pop()}</span>
            {job.message && <small>{job.message}</small>}
          </div>)}
        </div>
        {!batchBusy && <div className="dialog-actions">
          {!batchRecoveryError && !!batchQueue?.remaining && <button disabled={blocked} className="button" onClick={() => void retry()}>Retry unfinished</button>}
          {batchQueue?.snapshot && <button disabled={blocked} className="button secondary" onClick={() => void discard()}>Discard recovery</button>}
        </div>}
      </section>
    </dialog>
  );
}

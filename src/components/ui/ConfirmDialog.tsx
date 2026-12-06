import type { ReactNode } from "react"
import { Btn } from "./Btn"

interface ConfirmDialogProps {
  title: string
  description: string
  confirmLabel: string
  onCancel: () => void
  onConfirm: () => void
  children?: ReactNode
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  onCancel,
  onConfirm,
  children,
}: ConfirmDialogProps) {
  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center overflow-x-hidden overflow-y-auto bg-slate-950/55 p-3 pt-safe pb-safe backdrop-blur-sm sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
    >
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-description"
        className="my-4 h-auto w-[95%] max-w-sm rounded-2xl bg-white p-5 shadow-2xl sm:p-6"
      >
        <h2 id="confirm-dialog-title" className="text-lg font-bold text-ink">
          {title}
        </h2>
        <p id="confirm-dialog-description" className="mt-2 text-sm text-muted">
          {description}
        </p>
        {children}
        <div className="mt-6 flex justify-end gap-3">
          <Btn type="button" variant="ghost" onClick={onCancel}>
            Batal
          </Btn>
          <Btn type="button" variant="danger" onClick={onConfirm}>
            {confirmLabel}
          </Btn>
        </div>
      </section>
    </div>
  )
}

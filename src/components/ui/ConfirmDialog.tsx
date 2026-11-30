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
      className="fixed inset-0 z-[60] grid place-items-center bg-slate-950/55 p-4 pt-safe pb-safe backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
    >
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-description"
        className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl"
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

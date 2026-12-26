import { useEffect, useRef } from 'react'
import { Field } from './Field'

/** One pending action. The native dialog handles focus containment and Escape. */
export interface Confirmation {
  title: string
  detail: string
  action: string
  askReason?: boolean
  confirm: (reason: string) => void
}

export function ConfirmAction({ request, dismiss }: { request: Confirmation; dismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  return (
    <dialog ref={dialog} className="confirmation" aria-labelledby="confirm-title" aria-describedby="confirm-detail" onCancel={dismiss}>
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault()
        const reason = new FormData(event.currentTarget).get('reason')
        dialog.current?.close()
        dismiss()
        request.confirm(String(reason ?? ''))
      }}>
        <h2 id="confirm-title">{request.title}</h2>
        <p id="confirm-detail">{request.detail}</p>
        {request.askReason && <Field label="Reason (optional)"><textarea name="reason" rows={3} /></Field>}
        <div className="row">
          <button type="button" className="btn" onClick={() => { dialog.current?.close(); dismiss() }}>Cancel</button>
          <button type="submit" className="btn btn-danger">{request.action}</button>
        </div>
      </form>
    </dialog>
  )
}

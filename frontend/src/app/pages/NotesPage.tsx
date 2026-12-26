// APP-OWNED FILE (starter example). Shows the pattern for a business feature:
// a collection from an app migration (pb_migrations/1710000000_app_example_notes.js),
// read and written with the PocketBase SDK; access enforced by its API rules.
import { useCallback, useEffect, useState } from 'react'
import { formatDateTime } from '../../core/lib/format'
import { withMutation } from '../../core/lib/mutationGate'
import { messageOf, pb } from '../../core/lib/pb'
import { useSession } from '../../core/lib/session'
import { Field } from '../../core/ui/Field'
import { Notice, PageHeader } from '../../core/ui/Parts'

interface Note {
  id: string
  title: string
  body: string
  created: string
}

export function NotesPage() {
  const { profile } = useSession()
  const [notes, setNotes] = useState<Note[] | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setNotes(await pb.collection('notes').getFullList<Note>({ sort: '-created' }))
    } catch (err) {
      setError(messageOf(err, 'Could not load notes.'))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function add(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await withMutation(() => pb.collection('notes').create({ title, body, author: profile.id }))
      setTitle('')
      setBody('')
      await load()
    } catch (err) {
      setError(messageOf(err, 'Could not save the note.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <PageHeader title="Notes" lead="Everyone signed in can read these notes." />
      <section className="panel">
        <form onSubmit={add} className="form-stack">
          <Field label="Title">
            <input disabled={saving} value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} />
          </Field>
          <Field label="Note">
            <textarea disabled={saving} value={body} onChange={(e) => setBody(e.target.value)} rows={3} />
          </Field>
          {error && <Notice tone="error">{error}</Notice>}
          <div>
            <button type="submit" disabled={saving} className="btn btn-primary">
              {saving ? 'Saving…' : 'Add note'}
            </button>
          </div>
        </form>
      </section>
      <section className="panel">
        <h2>Shared notes</h2>
        {!notes && !error && <p role="status" className="muted">Loading notes…</p>}
        {notes && notes.length === 0 && <p className="muted">No notes yet. Add the first one above.</p>}
        {notes?.map((n) => (
          <article key={n.id} className="note">
            <h3>{n.title}</h3>
            {n.body && <p>{n.body}</p>}
            <p className="muted small">{formatDateTime(n.created)}</p>
          </article>
        ))}
      </section>
    </>
  )
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ItemDetails, LinkInfo } from '../../../shared/api'
import type { FieldDef, FieldValue, Item, ItemIssue, Schema } from '../../../shared/domain'
import { errorMessage } from '../lib/hooks'
import { renderItemText } from '../lib/markdown'
import { ImpactView } from './ImpactView'
import { focusUsesArrows, workspaceHasKeyboard } from '../lib/shortcuts'
import { fieldLabel, isHeading, optionLabel, typeLabel, typeName } from '../lib/schema'
import { writingHints, type WritingHint } from '../../../shared/writing'
import { HistoryView } from './HistoryView'
import { LinksSection } from './LinksSection'
import { ParentPicker } from './ParentPicker'
import { SuspectLinksDialog } from './SuspectLinksDialog'
import { T } from '../../../shared/text'
import { onTabListKeyDown, rovingTabs } from '../lib/keys'
import { Icon } from '../components/icons'

/** askDelete: opened from the row menu's Delete — the editor shows its delete question at once. */
export type EditorTarget = { kind: 'item'; id: string; askDelete?: boolean; /** Open on this tab (Changes → Impact, T-06). */ tab?: 'impact' } | { kind: 'draft'; item: Item }

type Status = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'error'; message: string; conflict?: boolean }

const same = (a: Item | null, b: Item | null): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Edits one item: its schema fields, parent, order and text; links are changed straight away in their own section. */
export function ItemEditor(props: {
  schema: Schema
  target: EditorTarget
  onSaved: (id: string) => void
  /** A save failed for a reason other than a conflict or invalid input: the window looks for a kept copy (CR102-16). */
  onSaveFailed?: () => void
  /** 1.0.5: a rescue copy was kept (Reload after a conflict) — the screen shows the kept copies. */
  onKeptCopy?: () => void
  onDeleted: () => void
  onMoved: () => void
  /** Links were added, removed or confirmed (this item's file or another one changed). */
  onLinksChanged: () => void
  onNewChild: (type: string, parent: string) => void
  onOpen: (id: string) => void
  onDirtyChange: (dirty: boolean) => void
  onClose: () => void
  /** Changes when items changed elsewhere (moved in the table, outside edits); reloads unless there are unsaved changes. */
  reloadToken: number
  /** Filled with a function that saves the open edit and tells whether it worked ("Save and continue"). */
  /** Hands the parent this editor's save function (null when the editor goes away) — for "Save and continue". */
  onSaveReady?: (save: (() => Promise<boolean>) | null) => void
  /** An old version is shown: everything visible, nothing can be changed. */
  readOnly?: boolean
}) {
  const { schema, target, onDirtyChange, reloadToken, onMoved } = props
  // The editor is re-created (keyed) for every target, so a draft can start its state directly.
  const [details, setDetails] = useState<ItemDetails | null>(null)
  /** The item whose answer arrived: until then "could not be read" is not shown (1.0.2, CRA-09 — it flashed on every open). */
  const [answeredFor, setAnsweredFor] = useState<string | null>(null)
  const [base, setBase] = useState<Item | null>(null)
  const [form, setForm] = useState<Item | null>(target.kind === 'draft' ? target.item : null)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [issues, setIssues] = useState<ItemIssue[]>([])
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [tab, setTab] = useState<'details' | 'history' | 'impact'>(target.kind === 'item' && target.tab === 'impact' ? 'impact' : 'details')
  // 1.0.6 (the owner's report): "Show them" / Impact for the item that is already open switches to the tab too — the
  // first value above is used only when the editor is made
  const [askedTarget, setAskedTarget] = useState(target)
  if (askedTarget !== target) {
    setAskedTarget(target)
    if (target.kind === 'item' && target.tab === 'impact') setTab('impact')
  }
  const [removeIncoming, setRemoveIncoming] = useState(true)
  /** Links from other items to review after a save changed the type, title or text. */
  const [review, setReview] = useState<{ incoming: LinkInfo[]; before: Item; after: Item } | null>(null)
  const rootRef = useRef<HTMLElement>(null)
  const rescueFailed = useRef(false)
  const isNew = target.kind === 'draft'

  const load = useCallback(async () => {
    setStatus({ kind: 'idle' })
    setConfirmDelete(false)
    if (target.kind === 'draft') {
      setDetails(null)
      setBase(null)
      setForm(target.item)
      setIssues([])
      return
    }
    const d = await window.reqochet.getItem(target.id)
    setDetails(d)
    setAnsweredFor(target.id)
    setBase(d?.item ?? null)
    setForm(d?.item ?? null)
    setIssues(d?.issues ?? [])
  }, [target])

  useEffect(() => {
    if (target.kind !== 'item') return
    let live = true
    void window.reqochet.getItem(target.id).then((d) => {
      if (!live) return
      setDetails(d)
      setAnsweredFor(target.id)
      setBase(d?.item ?? null)
      setForm(d?.item ?? null)
      setIssues(d?.issues ?? [])
      if (d && target.askDelete) setConfirmDelete(true)
    }, () => {
      // a failed read: "could not be read", not an endless busy panel (review 1.0.2, CR102-06)
      if (live) setAnsweredFor(target.id)
    })
    return () => {
      live = false
    }
  }, [target])

  const dirty = form !== null && (isNew || !same(form, base))
  // the Text field: formatted while the saved text is shown and nobody is typing in it
  const [editingText, setEditingText] = useState(false)
  const caretAt = useRef<number | null>(null)
  // 0.28.0 writing help: sentence patterns to insert, and hints about the wording (never blocking)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const lastCaret = useRef<number | null>(null)
  const insertPattern = (pattern: string): void => {
    if (!form) return
    // where the caret last was in the text box (kept on every move, so the keyboard and the mouse both work — U-2)
    const at = Math.min(lastCaret.current ?? form.text.length, form.text.length)
    const before = form.text.slice(0, at)
    const glue = before && !before.endsWith('\n') ? '\n' : ''
    const text = `${before}${glue}${pattern}${form.text.slice(at)}`
    caretAt.current = before.length + glue.length + pattern.length
    set({ text })
    setEditingText(true)
  }
  const textPreview = form !== null && base !== null && !editingText && form.text.trim() !== '' && form.text === base.text
  // formatted once per text, not on every keystroke in another field
  const previewText = textPreview ? form.text : ''
  // the same cap as the table: a huge text is shown plain past it instead of freezing the editor
  const previewHtml = useMemo(() => (previewText ? renderItemText(previewText, 200_000) : ''), [previewText])
  const dirtyRef = useRef(dirty)
  useEffect(() => {
    dirtyRef.current = dirty
  }, [dirty])

  const onCloseRef = useRef(props.onClose)
  useEffect(() => {
    onCloseRef.current = props.onClose
  })
  // Data changed elsewhere (e.g. this item was dragged to a new parent): show the current version.
  const firstToken = useRef(reloadToken)
  useEffect(() => {
    if (reloadToken === firstToken.current || target.kind !== 'item') return
    let live = true
    void window.reqochet.getItem(target.id).then((d) => {
      if (!live) return
      // the item is gone (a pull, a revert in Changes): close it — or, with typed edits, say so
      if (!d) {
        if (dirtyRef.current) setStatus({ kind: 'error', message: T.editor.goneWhileEditing })
        else onCloseRef.current()
        return
      }
      if (dirtyRef.current) return
      setDetails(d)
      setBase(d.item)
      setForm(d.item)
      setIssues(d.issues)
    }, () => undefined) // a failed refresh keeps what is shown
    return () => {
      live = false
    }
  }, [reloadToken, target])
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange])
  // "Saved ✓" shows for 2 seconds, then the button is plain "Save" again
  useEffect(() => {
    if (status.kind !== 'saved') return
    const t = window.setTimeout(() => setStatus((st) => (st.kind === 'saved' ? { kind: 'idle' } : st)), 2000)
    return () => window.clearTimeout(t)
  }, [status.kind])

  const save = useCallback(async (): Promise<boolean> => {
    if (!form || status.kind === 'saving') return false
    setStatus({ kind: 'saving' })
    try {
      const r = await window.reqochet.saveItem(form, isNew ? null : (details?.revision ?? null))
      if (r.ok) {
        const before = base
        const saved = r.details.item
        const content = before !== null && (before.title !== saved.title || before.text !== saved.text || before.type !== saved.type)
        const asks = !isNew && content && before !== null && r.details.incoming.length > 0
        if (asks) setReview({ incoming: r.details.incoming, before, after: saved })
        setDetails(r.details)
        setBase(r.details.item)
        setForm(r.details.item)
        setIssues(r.details.issues)
        setStatus({ kind: 'saved' })
        props.onSaved(r.details.item.id)
        // saved; but when the links check opens, "Save and continue" waits for it
        return !asks
      } else {
        setIssues(r.issues ?? [])
        setStatus({ kind: 'error', message: r.message, conflict: r.reason === 'conflict' })
        if (r.reason === 'error') props.onSaveFailed?.()
        return false
      }
    } catch (e) {
      setStatus({ kind: 'error', message: errorMessage(e) })
      props.onSaveFailed?.()
      return false
    }
  }, [form, status.kind, isNew, details, base, props])
  const { onSaveReady } = props
  useEffect(() => {
    if (!onSaveReady) return
    onSaveReady(save)
    return () => onSaveReady(null)
  }, [onSaveReady, save])

  // Ctrl+S saves.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        if (dirty && !props.readOnly) void save()
      } else if (e.altKey && !e.ctrlKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !props.readOnly && !dirty && !isNew && !focusUsesArrows() && workspaceHasKeyboard(rootRef.current)) {
        // Alt+↑ / Alt+↓ moves the open item among its siblings
        e.preventDefault()
        if (!form) return
        void window.reqochet.moveItem(form.id, e.key === 'ArrowUp' ? 'up' : 'down').then(async (r) => {
          if (!r.ok) return setStatus({ kind: 'error', message: r.message })
          await load()
          onMoved()
        })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dirty, save, isNew, form, load, onMoved, props.readOnly])

  if (target.kind === 'item' && details === null && form === null) {
    if (answeredFor !== target.id) return <aside className="editor" aria-label={T.editor.label} aria-busy="true" />
    return (
      <aside className="editor" aria-label={T.editor.label}>
        <p className="muted">{T.editor.unreadable}</p>
      </aside>
    )
  }
  if (!form) return <aside className="editor" aria-label={T.editor.label} />

  const set = (patch: Partial<Item>): void => {
    setForm({ ...form, ...patch })
    if (status.kind === 'saved') setStatus({ kind: 'idle' })
  }
  const setField = (id: string, v: FieldValue | undefined): void => {
    const fields = { ...form.fields }
    if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) delete fields[id]
    else fields[id] = v
    set({ fields })
  }
  const issueFor = (path: string): string | undefined => issues.find((i) => i.path === path)?.message

  const remove = async (): Promise<void> => {
    if (!details) return
    const r = await window.reqochet.deleteItem(form.id, details.revision, { removeIncomingLinks: removeIncoming && details.incoming.length > 0 })
    if (r.ok) props.onDeleted()
    else setStatus({ kind: 'error', message: r.message })
  }
  const move = async (direction: 'up' | 'down'): Promise<void> => {
    const r = await window.reqochet.moveItem(form.id, direction)
    if (!r.ok) setStatus({ kind: 'error', message: r.message })
    else {
      await load()
      props.onMoved()
    }
  }

  return (
    <aside className="editor scroll" aria-label={T.editor.labelFor(form.id)} ref={rootRef}>
      <header className="editor__header">
        <div>
          <div className="editor__heading">
            {details?.number && <span className="editor__number" title={T.editor.number(details.number)}>{details.number}</span>}
            <span className="editor__id">{form.id}</span>
            {dirty && !isNew && (
              <span className="editor__dirty" title={T.editor.unsavedMark} aria-label={T.editor.unsavedMark}>
                •
              </span>
            )}
          </div>
          <div className="editor__type">
            {typeName(schema, form.type)}
            {isNew && T.editor.newNotSaved}
          </div>
        </div>
        <button type="button" className="icon-btn" aria-label={T.common.close} title={T.common.close} onClick={props.onClose}>
          <Icon name="close" />
        </button>
      </header>

      {!isNew && (
        <div className="tabs" role="tablist" aria-label={T.editor.tabs} onKeyDown={onTabListKeyDown} ref={rovingTabs}>
          <button type="button" role="tab" aria-selected={tab === 'details'} className={tab === 'details' ? 'tabs__tab tabs__tab--active' : 'tabs__tab'} onClick={() => setTab('details')}>
            {T.editor.details}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'tabs__tab tabs__tab--active' : 'tabs__tab'} onClick={() => setTab('history')}>
            {T.editor.history}
          </button>
          {/* theme 1b: what depends on this item */}
          <button type="button" role="tab" aria-selected={tab === 'impact'} className={tab === 'impact' ? 'tabs__tab tabs__tab--active' : 'tabs__tab'} onClick={() => setTab('impact')}>
            {T.trace.impactTab}
          </button>
        </div>
      )}

      {tab === 'history' && !isNew ? (
        <div className="editor__body">
          <HistoryView
            schema={schema}
            itemId={form.id}
            reloadToken={reloadToken}
            // not over typed edits, not in an old version (0.27.0)
            {...(props.readOnly || dirty ? {} : { onRestored: () => props.onSaved(form.id) })}
          />
        </div>
      ) : tab === 'impact' && !isNew ? (
        <div className="editor__body">
          <ImpactView schema={schema} itemId={form.id} reloadToken={reloadToken} onOpen={props.onOpen} />
        </div>
      ) : (
      <fieldset className="editor__body editor__fieldset" disabled={props.readOnly === true}>
        <label className="field">
          <span className="field__label">{T.editor.title}</span>
          <input className="input editor__title" dir="auto" value={form.title} autoFocus={isNew} onChange={(e) => set({ title: e.target.value })} placeholder={T.editor.titlePlaceholder} />
        </label>

        <div className="field-grid">
          <label className="field">
            <span className="field__label">{T.editor.type}</span>
            <select className="input" aria-label={T.editor.type} value={form.type} title={T.editor.typeTooltip} onChange={(e) => set({ type: e.target.value })}>
              {schema.itemTypes.map((t) => (
                <option key={t.id} value={t.id}>
                  {typeLabel(t)}
                </option>
              ))}
              {!schema.itemTypes.some((t) => t.id === form.type) && <option value={form.type}>{form.type}</option>}
            </select>
          </label>
          {schema.fields.map((f) => (
            <FieldInput key={f.id} def={f} value={form.fields[f.id]} error={issueFor(`fields.${f.id}`)} onChange={(v) => setField(f.id, v)} />
          ))}
        </div>

        <div className="field">
          <span className="field__label">{T.editor.parent}</span>
          <ParentPicker schema={schema} value={form.parent} selfId={form.id} onChange={(p) => set(p ? { parent: p } : { parent: undefined })} onShow={props.onOpen} />
          {issueFor('parent') && <span className="field__error">{issueFor('parent')}</span>}
        </div>

        {!props.readOnly && (
          <div className="writing__bar">
            <select
              className="select-btn writing__patterns"
              aria-label={T.writing.patterns}
              value=""
              onChange={(e) => {
                const p = T.writing.patternList[Number(e.target.value)]
                if (p) insertPattern(p.text)
              }}
            >
              <option value="">{T.writing.patterns}</option>
              {T.writing.patternList.map((p, i) => (
                <option key={p.name} value={i} title={p.text}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {/* saved text is shown formatted; a click (or Enter) on it, or "Edit", opens the plain text */}
        {textPreview ? (
          <div className="field">
            <span className="field__label field__label--row">
              {T.editor.text}
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  caretAt.current = form.text.length
                  setEditingText(true)
                }}
              >
                {T.editor.editText}
              </button>
            </span>
            <div
              className="input text-preview markdown"
              role="button"
              tabIndex={0}
              // the spoken name is the text itself (what is shown); the tooltip tells what a click does (1.0.2, axe)
              title={T.editor.editTextTooltip}
              onClick={(e) => {
                // a click on a link (or on bold text inside one) opens the link, not the text box
                if (e.target instanceof Element && e.target.closest('a')) return
                // the cursor goes where the user clicked (0.16.3 step 2), or to the end
                caretAt.current = caretFromClick(e.clientX, e.clientY, form.text)
                setEditingText(true)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.target === e.currentTarget) {
                  e.preventDefault()
                  caretAt.current = form.text.length
                  setEditingText(true)
                }
              }}
              dangerouslySetInnerHTML={{ __html: previewHtml }}
            />
          </div>
        ) : (
          <div className="field">
            {/* the label names only the text box; the button sits beside it */}
            <span className="field__label--row">
              <label className="field__label" htmlFor="editor-text">
                {T.editor.text}
              </label>
              {form.text.trim() !== '' && base !== null && form.text === base.text && (
                <button type="button" className="link-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => setEditingText(false)}>
                  {T.editor.previewText}
                </button>
              )}
            </span>
            <textarea
              ref={textRef}
              spellCheck
              onSelect={(e) => (lastCaret.current = e.currentTarget.selectionStart)}
              id="editor-text"
              dir="auto"
              className="input textarea"
              value={form.text}
              autoFocus={editingText}
              onFocus={(e) => {
                const at = caretAt.current
                caretAt.current = null
                if (at !== null) e.currentTarget.setSelectionRange(at, at)
              }}
              onChange={(e) => set({ text: e.target.value })}
              onBlur={() => setEditingText(false)}
              placeholder={T.editor.textPlaceholder}
              rows={8}
            />
          </div>
        )}

        {!props.readOnly && <WritingHints hints={writingHints(form.text, schema, !isHeading(schema, form.type))} />}

        <LinksSection
          schema={schema}
          itemId={form.id}
          details={details}
          lockedReason={isNew ? T.editor.linksAfterSave : dirty ? T.editor.linksLocked : null}
          onChanged={async () => {
            await load()
            props.onLinksChanged()
          }}
          onOpen={props.onOpen}
        />

        {issues.filter((i) => !i.path.startsWith('fields.') && i.path !== 'parent').map((i) => (
          <p key={`${i.path}-${i.message}`} className={i.severity === 'error' ? 'notice notice--error' : 'notice notice--warn'}>
            {i.message}
          </p>
        ))}
      </fieldset>
      )}

      {props.readOnly ? null : (
      <footer className="editor__footer">
        {status.kind === 'error' && (
          <p className="notice notice--error" role="alert">
            {status.message}{' '}
            {status.conflict && (
              <button
                type="button"
                className="link-btn"
                onClick={() =>
                  // 1.0.5 (the owner, D-7): the typed version is kept as a copy first; the kept-copies window then lists it
                  void (async () => {
                    // a copy that cannot be written does not block Reload for good: the second click loads (CR105-08)
                    const kept = form && !rescueFailed.current ? await window.reqochet.keepRescueCopy(form).catch((e: unknown) => ({ ok: false as const, message: errorMessage(e) })) : null
                    if (kept && !kept.ok) {
                      rescueFailed.current = true
                      return setStatus({ kind: 'error', message: T.editor.rescueFailed(kept.message), conflict: true })
                    }
                    rescueFailed.current = false
                    await load()
                    if (kept?.ok) props.onKeptCopy?.()
                  })()
                }
              >
                {T.editor.reload}
              </button>
            )}
          </p>
        )}
        {confirmDelete ? (
          <div className="actions">
            <span>
              {T.editor.deleteAsk(form.id)}
              {(details?.incoming.length ?? 0) > 0 && (
                <label className="check">
                  <input type="checkbox" checked={removeIncoming} onChange={(e) => setRemoveIncoming(e.target.checked)} />
                  {T.editor.removeIncoming(details?.incoming.length ?? 0)}
                </label>
              )}
            </span>
            <button type="button" className="btn btn--danger" onClick={() => void remove()}>{T.editor.delete}</button>
            <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>{T.common.cancel}</button>
          </div>
        ) : (
          <div className="actions actions--spread">
            <div className="actions">
              <button type="button" className="btn btn--primary" onClick={() => void save()} disabled={!dirty || status.kind === 'saving'} title={T.editor.saveTooltip}>
                {status.kind === 'saving' ? T.editor.saving : status.kind === 'saved' && !dirty ? T.editor.saved : T.common.save}
              </button>
              {dirty && !isNew && (
                <button type="button" className="btn" onClick={() => { setForm(base); setStatus({ kind: 'idle' }) }}>
                  {T.editor.discard}
                </button>
              )}
            </div>
            {!isNew && (
              <div className="actions">
                <button type="button" className="icon-btn" title={T.editor.moveUpTooltip} aria-label={T.editor.moveUp} disabled={dirty} onClick={() => void move('up')}><Icon name="arrowUp" size={14} /></button>
                <button type="button" className="icon-btn" title={T.editor.moveDownTooltip} aria-label={T.editor.moveDown} disabled={dirty} onClick={() => void move('down')}><Icon name="arrowDown" size={14} /></button>
                <select
                  className="select-btn"
                  value=""
                  disabled={dirty}
                  aria-label={T.editor.addChild}
                  onChange={(e) => e.target.value && props.onNewChild(e.target.value, form.id)}
                >
                  <option value="">{T.editor.addChildOption}</option>
                  {schema.itemTypes.map((t) => (
                    <option key={t.id} value={t.id}>{typeLabel(t)}</option>
                  ))}
                </select>
                <button type="button" className="btn btn--quiet-danger" onClick={() => setConfirmDelete(true)} disabled={dirty}>
                  {T.editor.delete}
                </button>
              </div>
            )}
          </div>
        )}
      </footer>
      )}
      {review && (
        <SuspectLinksDialog
          schema={schema}
          itemId={form.id}
          incoming={review.incoming}
          before={review.before}
          after={review.after}
          onOpen={props.onOpen}
          onDone={(changed) => {
            setReview(null)
            if (!changed) return
            void window.reqochet.getItem(form.id).then((d) => {
              if (d && !dirtyRef.current) {
                setDetails(d)
                setBase(d.item)
                setForm(d.item)
              }
            })
            props.onLinksChanged()
          }}
        />
      )}
    </aside>
  )
}

function FieldInput({ def, value, error, onChange }: { def: FieldDef; value: FieldValue | undefined; error: string | undefined; onChange: (v: FieldValue | undefined) => void }) {
  const str = value === undefined ? '' : Array.isArray(value) ? value.join(', ') : String(value)
  const [suggestions, setSuggestions] = useState<string[] | null>(null)
  const loadSuggestions = (): void => {
    if (suggestions) return
    void window.reqochet.getFieldValues(def.id).then(setSuggestions, () => setSuggestions([]))
  }
  let control
  switch (def.type) {
    case 'enum':
      control = (
        <select className="input" value={str} onChange={(e) => onChange(e.target.value || undefined)}>
          <option value="">—</option>
          {def.options?.map((o) => <option key={o} value={o}>{optionLabel(def, o)}</option>)}
          {str && !def.options?.includes(str) && <option value={str}>{T.editor.notAllowed(str)}</option>}
        </select>
      )
      break
    case 'list':
      control = (
        <ListInput value={str} onChange={onChange} />
      )
      break
    case 'number':
      control = <input className="input" type="number" value={str} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />
      break
    case 'date':
      control = <input className="input" type="date" value={str} onChange={(e) => onChange(e.target.value || undefined)} />
      break
    default:
      // suggest the values this field already has in the repository (owners, components…)
      control = (
        <>
          <input className="input" list={`values-${def.id}`} value={str} onFocus={loadSuggestions} onChange={(e) => onChange(e.target.value)} />
          {suggestions && (
            <datalist id={`values-${def.id}`}>
              {suggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          )}
        </>
      )
  }
  return (
    <label className={def.type === 'list' ? 'field field--wide' : 'field'}>
      <span className="field__label">{fieldLabel(def)}</span>
      {control}
      {error && <span className="field__error">{error}</span>}
    </label>
  )
}

/** A list field typed as "a, b, c": every keystroke counts (Ctrl+S saves what is typed). */
function ListInput({ value, onChange }: { value: string; onChange: (v: string[]) => void }) {
  const [raw, setRaw] = useState(value)
  const parse = (t: string): string[] => t.split(',').map((x) => x.trim()).filter(Boolean)
  // a new value from outside (another item, a reload) replaces the text; the user's own typing does not jump
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    if (parse(raw).join(', ') !== value) setRaw(value)
  }
  return (
    <input
      className="input"
      value={raw}
      placeholder={T.editor.listPlaceholder}
      onChange={(e) => {
        setRaw(e.target.value)
        onChange(parse(e.target.value))
      }}
    />
  )
}

/**
 * Where in the Markdown source a click on the formatted preview landed: the clicked word's text is looked up in the
 * source (formatting marks differ, the words do not); not found → the end of the text.
 */
function caretFromClick(x: number, y: number, source: string): number {
  const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null }
  const range = doc.caretRangeFromPoint?.(x, y)
  const node = range?.startContainer
  if (!range || !node || node.nodeType !== Node.TEXT_NODE) return source.length
  const text = node.textContent ?? ''
  const at = source.indexOf(text)
  return at < 0 || source.indexOf(text, at + 1) >= 0 ? source.length : at + range.startOffset
}

/** The writing hints under the text (0.28.0): yellow, polite, never blocking. */
function WritingHints({ hints }: { hints: WritingHint[] }) {
  if (hints.length === 0) return null
  const say = (h: WritingHint): string =>
    h.kind === 'vague' ? T.writing.vague(h.word) : h.kind === 'noRequirementWord' ? T.writing.noRequirementWord(h.word) : h.kind === 'twoInOneSentence' ? T.writing.twoInOneSentence(h.word) : T.writing.passive
  return (
    <div className="notice notice--warn writing__hints" role="note" aria-label={T.writing.hintsLabel}>
      <p className="writing__title">{T.writing.hintsLabel}</p>
      <ul>
        {hints.map((h, i) => (
          <li key={i}>{say(h)}</li>
        ))}
      </ul>
      <p className="muted-inline">{T.writing.note}</p>
    </div>
  )
}

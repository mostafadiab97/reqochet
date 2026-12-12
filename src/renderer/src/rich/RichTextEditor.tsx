import 'katex/dist/katex.min.css'
import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react'
import { Selection, TextSelection, type Transaction } from '@tiptap/pm/state'
import { Placeholder } from '@tiptap/extension-placeholder'
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion'
import { T } from '../../../shared/text'
import { Icon, type IconName } from '../components/icons'
import { MenuButton, type MenuEntry } from '../components/MenuButton'
import { useModalKeys } from '../lib/hooks'
import { richExtensions, TEXT_COLORS, type TextColor } from './extensions'
import { loadText, saveText, type LoadedText } from './editorText'

export interface RichTextHandle {
  /** Inserts plain text at the caret (the writing patterns), on a line of its own when the line has text. */
  insertText(text: string): void
}

interface Props {
  value: string
  onChange: (value: string) => void
  readOnly?: boolean
  /** The label's text (the field's name) and the Source box's placeholder. */
  label: string
  placeholder: string
  /** A click on an @ reference. */
  onOpenItem?: (id: string) => void
  /** The item the pictures belong to (R-05: requirements/attachments/<ID>/). */
  itemId: string
  /** A picture could not be added (shown by the editor's owner). */
  onProblem?: (message: string) => void
}

/** Above this size a picture is added only after a question (the owner, R-05). */
const ASK_ABOVE_BYTES = 5 * 1024 * 1024

type RefHit = { id: string; title: string }

/**
 * The item Text editor (1.1.0 Rich text, 3a): formatted editing with a bar like a word processor (R-02), a Source switch
 * that shows the Markdown, `@` references (R-06) and per-paragraph direction for Arabic (R-10). The stored text changes
 * only where the user edits (R-03, editorText.ts); opening an item never changes it.
 */
export const RichTextEditor = forwardRef<RichTextHandle, Props>(function RichTextEditor(props, ref) {
  const labelId = useId()
  const [source, setSource] = useState(false)
  const [barShown, setBarShown] = useState(false)
  const [initial] = useState(() => loadText(props.value))
  const loaded = useRef<LoadedText>(initial)
  const lastValue = useRef(props.value)
  const onChange = useRef(props.onChange)
  const onOpen = useRef(props.onOpenItem)
  const addPictures = useRef<(files: File[], at?: number) => void>(() => undefined)
  useEffect(() => {
    onChange.current = props.onChange
    onOpen.current = props.onOpenItem
  })
  // a large picture waits for the user's answer
  const [asking, setAsking] = useState<{ file: File; go: () => void; skip: () => void } | null>(null)
  // an equation being edited (a click on it, or a new one from the Insert menu)
  const [math, setMath] = useState<{ kind: 'inline' | 'block'; latex: string; pos: number } | null>(null)
  // a click on an equation comes from inside the editor (made once): it is passed on as an event
  const [mathClicks] = useState(() => new EventTarget())
  useEffect(() => {
    const on = (e: Event): void => {
      if (props.readOnly !== true) setMath((e as CustomEvent<{ kind: 'inline' | 'block'; latex: string; pos: number }>).detail)
    }
    mathClicks.addEventListener('math', on)
    return () => mathClicks.removeEventListener('math', on)
  }, [mathClicks, props.readOnly])
  const fileInput = useRef<HTMLInputElement>(null)
  const [extensions] = useState(() => [
    ...richExtensions({
      titleOf: titleLookup(),
      suggestion: refSuggestion(),
      loadPicture: (src) => window.reqochet.readPicture(src).catch(() => null),
      onMath: (kind, latex, pos) => mathClicks.dispatchEvent(new CustomEvent('math', { detail: { kind, latex, pos } }))
    }),
    Placeholder.configure({ placeholder: () => props.placeholder })
  ])

  const editor = useEditor({
    extensions,
    content: initial.doc,
    editable: props.readOnly !== true,
    textDirection: 'auto',
    immediatelyRender: true,
    editorProps: {
      attributes: { class: 'input rich__content markdown', 'aria-labelledby': labelId, 'aria-multiline': 'true', role: 'textbox', spellcheck: 'true' },
      handleClick: (_view, _pos, event) => {
        const target = event.target instanceof Element ? event.target : null
        const refEl = target?.closest('.item-ref')
        if (refEl instanceof HTMLElement && refEl.dataset['id']) {
          onOpen.current?.(refEl.dataset['id'])
          return true
        }
        const link = target?.closest('a[href]')
        if (link && (event.ctrlKey || event.metaKey)) {
          window.open(link.getAttribute('href') ?? '', '_blank')
          return true
        }
        return false
      },
      handlePaste: (_view, event) => {
        const files = [...(event.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
        if (files.length === 0) return false
        addPictures.current(files)
        return true
      },
      handleDrop: (view, event) => {
        const files = [...(event.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'))
        if (files.length === 0) return false
        event.preventDefault()
        addPictures.current(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos)
        return true
      },
      handleKeyDown: (_view, event) => {
        if (event.altKey && event.key === 'F10') {
          setBarShown(true)
          requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-bar="${labelId}"] button[tabindex="0"]`)?.focus())
          return true
        }
        return false
      }
    },
    onFocus: () => setBarShown(true),
    onUpdate: ({ editor: e }) => {
      const md = saveText(loaded.current, e.getJSON())
      if (md === lastValue.current) return
      lastValue.current = md
      onChange.current(md)
    }
  })

  // a new value from outside (another item, a reload, Source) replaces the document; the user's own typing does not
  useEffect(() => {
    if (!editor || source || props.value === lastValue.current) return
    lastValue.current = props.value
    loaded.current = loadText(props.value)
    editor.commands.setContent(loaded.current.doc, { emitUpdate: false })
  }, [editor, props.value, source])

  useEffect(() => {
    editor?.setEditable(props.readOnly !== true)
  }, [editor, props.readOnly])

  // pictures (R-05): saved as files of the item, then linked at the caret (or where they were dropped)
  useEffect(() => {
    addPictures.current = (files, at) => {
      if (!editor || props.readOnly === true) return
      const one = async (file: File): Promise<void> => {
        const r = await window.reqochet.addPicture(props.itemId, file.name || 'picture.png', file.type, new Uint8Array(await file.arrayBuffer())).catch((e: unknown) => ({ ok: false as const, message: String(e) }))
        if (!r.ok) {
          props.onProblem?.(r.message)
          return
        }
        const node = { type: 'image', attrs: { src: r.path, alt: file.name.replace(/\.[^.]*$/, '') } }
        if (at !== undefined) editor.chain().focus().insertContentAt(at, node).run()
        else editor.chain().focus().insertContent(node).run()
      }
      const next = (rest: File[]): void => {
        const [file, ...more] = rest
        if (!file) return
        const go = (): void => void one(file).then(() => next(more))
        // Cancel skips only this picture; the rest still come (CR110-13)
        if (file.size > ASK_ABOVE_BYTES) setAsking({ file, go, skip: () => next(more) })
        else go()
      }
      next(files)
    }
  })

  useImperativeHandle(
    ref,
    () => ({
      insertText(text: string) {
        if (!editor) return
        if (source) {
          const v = props.value
          onChange.current(v && !v.endsWith('\n') ? `${v}\n${text}` : `${v}${text}`)
          return
        }
        const { $from } = editor.state.selection
        const chain = editor.chain().focus()
        if ($from.parent.textContent.trim() !== '') chain.splitBlock()
        chain.insertContent({ type: 'text', text }).run()
      }
    }),
    [editor, source, props.value]
  )

  const leaveSource = (): void => {
    setSource(false)
    // the effect above reads the Source text into the document (lastValue still holds the editor's own last text)
    requestAnimationFrame(() => editor?.commands.focus())
  }

  return (
    <div className="field rich">
      <span className="field__label--row">
        <span className="field__label" id={labelId}>
          {props.label}
        </span>
        {props.readOnly !== true && (
          <button
            type="button"
            className={`link-btn rich__source${source ? ' rich__source--on' : ''}`}
            title={source ? undefined : T.richText.sourceHint}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (source ? leaveSource() : setSource(true))}
          >
            <Icon name="source" /> {source ? T.richText.formatted : T.richText.source}
          </button>
        )}
      </span>
      {props.readOnly !== true && !source && barShown && editor && (
        <FormatBar
          editor={editor}
          id={labelId}
          onPicture={() => fileInput.current?.click()}
          onEquation={(kind) => {
            const around = editor.state.selection.from
            if (kind === 'inline') editor.chain().focus().insertInlineMath({ latex: 'x^2' }).run()
            else editor.chain().focus().insertBlockMath({ latex: 'x^2' }).run()
            // the new equation is the one of that kind nearest to where the caret was
            const type = kind === 'inline' ? 'inlineMath' : 'blockMath'
            let pos = -1
            editor.state.doc.descendants((n, p) => {
              if (n.type.name === type && (pos < 0 || Math.abs(p - around) < Math.abs(pos - around))) pos = p
            })
            if (pos >= 0) setMath({ kind, latex: 'x^2', pos })
          }}
        />
      )}
      {math && editor && (
        <MathBox
          latex={math.latex}
          onDone={(latex) => {
            if (latex !== null) {
              // the caret goes after the equation, so the next typing or insert does not replace it
              // the caret goes after the equation (a new empty line after one on its own line), so the next typing
              // or insert does not replace it
              const after = ({ tr }: { tr: Transaction }): boolean => {
                const end = Math.min(math.pos + 1, tr.doc.content.size)
                if (math.kind === 'block') {
                  const next = tr.doc.resolve(end).nodeAfter
                  if (next?.type.name !== 'paragraph') tr.insert(end, tr.doc.type.schema.nodes['paragraph']!.create())
                  tr.setSelection(TextSelection.create(tr.doc, end + 1))
                } else tr.setSelection(Selection.near(tr.doc.resolve(end)))
                return true
              }
              if (math.kind === 'inline') editor.chain().updateInlineMath({ latex, pos: math.pos }).command(after).focus().run()
              else editor.chain().updateBlockMath({ latex, pos: math.pos }).command(after).focus().run()
            }
            setMath(null)
          }}
        />
      )}
      <input
        ref={fileInput}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        multiple
        hidden
        tabIndex={-1}
        aria-label={T.richText.picture}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          addPictures.current(files)
        }}
      />
      {asking && (
        <BigPictureQuestion
          file={asking.file}
          onAnswer={(add) => {
            const { go, skip } = asking
            setAsking(null)
            if (add) go()
            else skip()
          }}
        />
      )}
      {source ? (
        <textarea
          id="editor-text"
          className="input textarea rich__source-box"
          aria-labelledby={labelId}
          dir="auto"
          spellCheck
          autoFocus
          value={props.value}
          placeholder={props.placeholder}
          rows={10}
          onChange={(e) => {
            // the document is read again from this text when the user goes back to Formatted
            lastValue.current = '\u0000source'
            onChange.current(e.target.value)
          }}
        />
      ) : (
        <EditorContent editor={editor} />
      )}
    </div>
  )
})

/** The formatting bar (R-02, R-10): one tab stop, arrow keys move inside it, Esc goes back to the text. */
function FormatBar(props: { editor: Editor; id: string; onPicture: () => void; onEquation: (kind: 'inline' | 'block') => void }) {
  const { editor } = props
  const t = T.richText
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      highlight: e.isActive('highlight'),
      color: (e.getAttributes('themeColor')['color'] as string | undefined) ?? null,
      level: ([1, 2, 3] as const).find((l) => e.isActive('heading', { level: l })) ?? 0,
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      task: e.isActive('taskList'),
      quote: e.isActive('blockquote'),
      code: e.isActive('code'),
      codeBlock: e.isActive('codeBlock'),
      link: e.isActive('link'),
      href: (e.getAttributes('link')['href'] as string | undefined) ?? ''
    })
  })
  const [linkOpen, setLinkOpen] = useState(false)
  const bar = useRef<HTMLDivElement>(null)
  const [current, setCurrent] = useState(0)
  const chain = () => editor.chain().focus()

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    const buttons = [...(bar.current?.querySelectorAll<HTMLButtonElement>(':scope > button, :scope > .menu-btn > button') ?? [])]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'Escape') {
      e.preventDefault()
      editor.commands.focus()
      return
    }
    if (at < 0) return
    const rtl = getComputedStyle(bar.current!).direction === 'rtl'
    const step = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : e.key === 'Home' ? -at : e.key === 'End' ? buttons.length - 1 - at : 0
    if (step === 0) return
    e.preventDefault()
    const next = (at + step + buttons.length) % buttons.length
    setCurrent(next)
    buttons[next]?.focus()
  }

  let index = 0
  // `active` null = an action, not a switch: no pressed state is announced (UX-02)
  const btn = (icon: IconName, label: string, keys: string | null, active: boolean | null, run: () => void): ReactNode => {
    const i = index++
    return (
      <button
        key={icon}
        type="button"
        className={`icon-btn icon-btn--small rich__btn${active ? ' rich__btn--on' : ''}`}
        aria-label={label}
        aria-pressed={active ?? undefined}
        aria-keyshortcuts={keys ?? undefined}
        title={keys ? `${label} (${keys})` : label}
        tabIndex={i === current ? 0 : -1}
        onMouseDown={(e) => e.preventDefault()}
        onFocus={() => setCurrent(i)}
        onClick={run}
      >
        <Icon name={icon} />
      </button>
    )
  }
  const styleEntries = (): MenuEntry[] => [
    { kind: 'item', label: t.paragraph, checked: state.level === 0, onSelect: () => chain().setParagraph().run() },
    ...([1, 2, 3] as const).map((l): MenuEntry => ({ kind: 'item', label: [t.h1, t.h2, t.h3][l - 1]!, checked: state.level === l, onSelect: () => chain().setHeading({ level: l }).run() }))
  ]
  const inTable = editor.isActive('table')
  const tableEntries = (): MenuEntry[] => [
    { kind: 'item', label: t.tableInsert, disabled: inTable, onSelect: () => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
    { kind: 'sep' },
    { kind: 'item', label: t.rowAbove, disabled: !inTable, onSelect: () => chain().addRowBefore().run() },
    { kind: 'item', label: t.rowBelow, disabled: !inTable, onSelect: () => chain().addRowAfter().run() },
    { kind: 'item', label: t.columnBefore, disabled: !inTable, onSelect: () => chain().addColumnBefore().run() },
    { kind: 'item', label: t.columnAfter, disabled: !inTable, onSelect: () => chain().addColumnAfter().run() },
    { kind: 'item', label: t.rowDelete, disabled: !inTable, onSelect: () => chain().deleteRow().run() },
    { kind: 'item', label: t.columnDelete, disabled: !inTable, onSelect: () => chain().deleteColumn().run() },
    { kind: 'sep' },
    { kind: 'item', label: t.headerRow, disabled: !inTable, onSelect: () => chain().toggleHeaderRow().run() },
    { kind: 'item', label: t.mergeCells, disabled: !editor.can().mergeCells(), onSelect: () => chain().mergeCells().run() },
    { kind: 'item', label: t.splitCell, disabled: !editor.can().splitCell(), onSelect: () => chain().splitCell().run() },
    { kind: 'sep' },
    { kind: 'item', label: t.tableDelete, danger: true, disabled: !inTable, onSelect: () => chain().deleteTable().run() }
  ]
  const colorEntries = (): MenuEntry[] => [
    ...TEXT_COLORS.map((c: TextColor): MenuEntry => ({ kind: 'item', label: t[c], checked: state.color === c, onSelect: () => chain().setMark('themeColor', { color: c }).run() })),
    { kind: 'sep' },
    { kind: 'item', label: t.colorNone, onSelect: () => chain().unsetMark('themeColor').run() }
  ]
  return (
    <div ref={bar} className="rich__bar" role="toolbar" aria-label={t.toolbar} data-bar={props.id} onKeyDown={onKeyDown}>
      {btn('bold', t.bold, 'Control+B', state.bold, () => chain().toggleBold().run())}
      {btn('italic', t.italic, 'Control+I', state.italic, () => chain().toggleItalic().run())}
      {btn('underline', t.underline, 'Control+U', state.underline, () => chain().toggleUnderline().run())}
      {btn('strike', t.strike, 'Control+Shift+S', state.strike, () => chain().toggleStrike().run())}
      {btn('highlight', t.highlight, 'Control+Shift+H', state.highlight, () => chain().toggleHighlight().run())}
      <MenuButton label={t.color} icon="textColor" entries={colorEntries} />
      <span className="rich__sep" aria-hidden="true" />
      <MenuButton label={t.style} icon="heading" entries={styleEntries} />
      {btn('listBullet', t.bullet, 'Control+Shift+8', state.bullet, () => chain().toggleBulletList().run())}
      {btn('listOrdered', t.ordered, 'Control+Shift+7', state.ordered, () => chain().toggleOrderedList().run())}
      {btn('listChecks', t.task, 'Control+Shift+9', state.task, () => chain().toggleTaskList().run())}
      {btn('quote', t.quote, 'Control+Shift+B', state.quote, () => chain().toggleBlockquote().run())}
      <span className="rich__sep" aria-hidden="true" />
      {btn('code', t.code, 'Control+E', state.code, () => chain().toggleCode().run())}
      {btn('codeBlock', t.codeBlock, 'Control+Alt+C', state.codeBlock, () => chain().toggleCodeBlock().run())}
      {btn('link', t.link, null, state.link, () => setLinkOpen((o) => !o))}
      {btn('atSign', t.itemRef, null, null, () => chain().insertContent('@').run())}
      {btn('picture', t.picture, null, null, props.onPicture)}
      <MenuButton label={t.table} icon="table" entries={tableEntries} />
      <MenuButton
        label={t.insert}
        icon="plus"
        entries={() => [
          { kind: 'item', label: t.equation, onSelect: () => props.onEquation('inline') },
          { kind: 'item', label: t.equationBlock, onSelect: () => props.onEquation('block') },
          { kind: 'item', label: t.diagram, onSelect: () => chain().insertContent({ type: 'codeBlock', attrs: { language: 'mermaid' }, content: [{ type: 'text', text: 'flowchart LR\n  A[Request] --> B[Check] --> C[Done]' }] }).run() }
        ]}
      />
      {linkOpen && <LinkBox href={state.href} onDone={() => setLinkOpen(false)} editor={editor} />}
    </div>
  )
}

/** The owner's 5 MB question (R-05): a large picture is added only when the user says so. */
function BigPictureQuestion(props: { file: File; onAnswer: (add: boolean) => void }) {
  const panel = useRef<HTMLDivElement>(null)
  useModalKeys(panel, () => props.onAnswer(false))
  const t = T.richText
  return (
    <div className="modal" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && props.onAnswer(false)}>
      <div ref={panel} tabIndex={-1} className="modal__panel modal__panel--narrow" role="alertdialog" aria-modal="true" aria-labelledby="big-picture-title" aria-describedby="big-picture-text">
        <header className="modal__header">
          <h2 className="modal__title" id="big-picture-title">
            {t.pictureBigTitle}
          </h2>
        </header>
        <div className="modal__body">
          <p id="big-picture-text">{t.pictureBig(props.file.name, (props.file.size / 1024 / 1024).toFixed(1))}</p>
        </div>
        <footer className="modal__footer actions">
          <button type="button" className="btn btn--primary" onClick={() => props.onAnswer(false)}>
            {T.common.cancel}
          </button>
          <button type="button" className="btn" onClick={() => props.onAnswer(true)}>
            {t.pictureAdd}
          </button>
        </footer>
      </div>
    </div>
  )
}

/** Edits an equation's LaTeX (Enter applies, Esc cancels); the equation shows formatted in the text. */
function MathBox(props: { latex: string; onDone: (latex: string | null) => void }) {
  const [latex, setLatex] = useState(props.latex)
  const t = T.richText
  return (
    <span className="rich__link rich__math-box">
      <input
        className="input input--small"
        aria-label={t.mathLabel}
        value={latex}
        autoFocus
        dir="ltr"
        spellCheck={false}
        onChange={(e) => setLatex(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            props.onDone(latex)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            props.onDone(null)
          }
        }}
      />
      <button type="button" className="btn btn--small" onClick={() => props.onDone(latex)}>
        {t.mathApply}
      </button>
      <button type="button" className="btn btn--small" onClick={() => props.onDone(null)}>
        {T.common.cancel}
      </button>
    </span>
  )
}

/** A small box for a link's address (no browser dialogs in the app). */
function LinkBox(props: { href: string; editor: Editor; onDone: () => void }) {
  const [href, setHref] = useState(props.href)
  const t = T.richText
  const apply = (): void => {
    const h = href.trim()
    const c = props.editor.chain().focus().extendMarkRange('link')
    if (h) c.setLink({ href: h }).run()
    else c.unsetLink().run()
    props.onDone()
  }
  return (
    <span className="rich__link">
      <input
        className="input input--small"
        aria-label={t.linkAddress}
        placeholder={t.linkPlaceholder}
        value={href}
        autoFocus
        dir="ltr"
        onChange={(e) => setHref(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            apply()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            props.onDone()
            props.editor.commands.focus()
          }
        }}
      />
      <button type="button" className="btn btn--small" onClick={apply}>
        {t.linkApply}
      </button>
      {props.href && (
        <button
          type="button"
          className="btn btn--small"
          onClick={() => {
            props.editor.chain().focus().extendMarkRange('link').unsetLink().run()
            props.onDone()
          }}
        >
          {t.linkRemove}
        </button>
      )}
    </span>
  )
}

/** Item titles for the @ references, asked once per editor (a rename shows the next time the item opens). */
function titleLookup(): (id: string) => Promise<string | null> {
  const titles = new Map<string, Promise<string | null>>()
  return (id) => {
    let t = titles.get(id)
    if (!t) {
      t = window.reqochet.getItem(id).then(
        (d) => (d ? d.item.title : null),
        () => null
      )
      titles.set(id, t)
    }
    return t
  }
}

/**
 * `@` search (R-06): a small list under the caret, filled from the item search; ↑ ↓ choose, Enter or Tab inserts, Esc
 * closes. Plain DOM (it lives outside React's tree, as the suggestion plugin drives it).
 */
function refSuggestion() {
  return {
    char: '@',
    allowSpaces: true,
    items: async ({ query }: { query: string }): Promise<RefHit[]> => {
      const r = await window.reqochet.queryItems(query.trim() ? { text: query, sort: { by: 'relevance' }, limit: 8, brief: true } : { limit: 8, brief: true })
      return r.items.map((i) => ({ id: i.id, title: i.title }))
    },
    command: ({ editor, range, props }: { editor: Editor; range: { from: number; to: number }; props: { id: string } }) => {
      editor
        .chain()
        .focus()
        .insertContentAt(range, [
          { type: 'itemRef', attrs: { id: props.id } },
          { type: 'text', text: ' ' }
        ])
        .run()
    },
    render: () => {
      let box: HTMLDivElement | null = null
      // the list lives outside the text box: what is chosen is read out (UX-03)
      let live: HTMLDivElement | null = null
      let hits: RefHit[] = []
      let active = 0
      let pick: ((hit: RefHit) => void) | null = null
      const draw = (): void => {
        if (!box) return
        box.replaceChildren()
        if (live) live.textContent = hits.length === 0 ? T.richText.refNone : T.richText.refCount(hits.length, hits[active]?.title ?? '')
        if (hits.length === 0) {
          const none = document.createElement('div')
          none.className = 'ref-pop__none'
          none.textContent = T.richText.refNone
          box.append(none)
          return
        }
        hits.forEach((h, i) => {
          const row = document.createElement('div')
          row.className = `ref-pop__row${i === active ? ' ref-pop__row--on' : ''}`
          row.setAttribute('role', 'option')
          row.setAttribute('aria-selected', String(i === active))
          row.id = `ref-pop-${i}`
          const id = document.createElement('span')
          id.className = 'ref-pop__id'
          id.textContent = h.id
          const title = document.createElement('span')
          title.textContent = h.title
          title.dir = 'auto'
          row.append(id, title)
          row.addEventListener('mousedown', (e) => {
            e.preventDefault()
            pick?.(h)
          })
          box!.append(row)
        })
      }
      const place = (rect: DOMRect | null | undefined): void => {
        if (!box || !rect) return
        box.style.insetBlockStart = `${rect.bottom + window.scrollY + 4}px`
        box.style.insetInlineStart = `${(getComputedStyle(document.body).direction === 'rtl' ? window.innerWidth - rect.right : rect.left) + window.scrollX}px`
      }
      const update = (p: SuggestionProps<RefHit, { id: string }>): void => {
        hits = p.items
        active = Math.min(active, Math.max(0, hits.length - 1))
        pick = (h) => p.command({ id: h.id })
        draw()
        place(p.clientRect?.())
      }
      return {
        onStart: (p: SuggestionProps<RefHit, { id: string }>) => {
          box = document.createElement('div')
          box.className = 'ref-pop'
          box.setAttribute('role', 'listbox')
          box.setAttribute('aria-label', T.richText.itemRef)
          live = document.createElement('div')
          live.className = 'sr-only'
          live.setAttribute('aria-live', 'polite')
          document.body.append(box, live)
          active = 0
          update(p)
        },
        onUpdate: update,
        onKeyDown: ({ event }: SuggestionKeyDownProps): boolean => {
          if (event.key === 'Escape') {
            box?.remove()
            box = null
            return true
          }
          if (!box || hits.length === 0) return false
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            active = (active + (event.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length
            draw()
            return true
          }
          if (event.key === 'Enter' || event.key === 'Tab') {
            const h = hits[active]
            if (h) pick?.(h)
            return true
          }
          return false
        },
        onExit: () => {
          box?.remove()
          box = null
          live?.remove()
          live = null
        }
      }
    }
  }
}

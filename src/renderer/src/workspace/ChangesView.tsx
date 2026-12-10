import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react'
import type { CompareEntry, CompareOptions, GitResult, GitState, ItemChange, LinkChange, RevertPart } from '../../../shared/api'
import type { Schema } from '../../../shared/domain'
import { errorMessage } from '../lib/hooks'
import { linkName, typeName } from '../lib/schema'
import { ChangeView } from './ChangeView'
import { describeSchema, numberLabel, WORKING, type Preset } from './compareRange'
import { CommitTools } from './GitPanels'
import type { ChangesState } from './screen/useChanges'
import { T } from '../../../shared/text'
import { Chevron, Icon } from '../components/icons'
import { isRtlDocument } from '../lib/language'

const SHOW = 400
/** Changes rendered at a time in the continuous list. */
const PAGE = 25
/** At most this many changes are drawn at once while scrolling. */
const MAX_CARDS = 150

type Kind = CompareEntry['kind']
// read when drawing: the language switch replaces the texts in place (CRA-08)
const kindLabel = (k: Kind): string => (T.compare.kinds as Record<Kind, string>)[k]
const KINDS: Kind[] = ['added', 'modified', 'moved', 'deleted']
const KIND_LETTER: Record<Kind, string> = { added: 'A', modified: 'M', moved: 'P', deleted: 'D' }
type Group = 'staged' | 'changes'
/** 1.0.6: "commit everything when nothing is staged, without asking" (Settings → Environment). */
export const COMMIT_ALL_KEY = 'reqochet.commitAllWithoutAsking'
/** What a folded card remembers: its change, so it opens again when the change changes. */
const foldKey = (e: CompareEntry): string => JSON.stringify(e.diff ?? null)

/** A true/false choice remembered on this PC (1.0.4: the list hidden or shown). */
function useRemembered(key: string, initial: boolean): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState<boolean>(() => {
    try {
      const v = localStorage.getItem(key)
      return v === null ? initial : v === '1'
    } catch {
      return initial
    }
  })
  const set = (v: boolean): void => {
    setValue(v)
    try {
      localStorage.setItem(key, v ? '1' : '0')
    } catch {
      // private window: not remembered
    }
  }
  return [value, set]
}

const LIST_KEY = 'reqochet.changesListWidth'
const LIST_MIN = 200
const LIST_AUTO = 320

/**
 * The changed-items list's width (1.0.4, the owner: resizable like the item panel), dragged or with ← → (Home = the
 * automatic width), remembered on this PC. Never more than 60 % of the window.
 */
function useListWidth(): { style: CSSProperties; handle: ReactElement } {
  const [width, setWidth] = useState<number | null>(() => {
    try {
      const n = Number(localStorage.getItem(LIST_KEY))
      return Number.isFinite(n) && n >= LIST_MIN ? n : null
    } catch {
      return null
    }
  })
  useEffect(() => {
    try {
      if (width === null) localStorage.removeItem(LIST_KEY)
      else localStorage.setItem(LIST_KEY, String(width))
    } catch {
      // private window: not remembered
    }
  }, [width])
  const clamp = (w: number): number => Math.round(Math.max(LIST_MIN, Math.min(w, window.innerWidth * 0.6)))
  // UI-3 (UI/UX review 1.0.4): the separator says the list's real width (also the automatic one) and its limits
  const handleRef = useRef<HTMLDivElement | null>(null)
  const [shownWidth, setShownWidth] = useState(LIST_AUTO)
  useEffect(() => {
    const measure = (): void => {
      const w = handleRef.current?.previousElementSibling?.getBoundingClientRect().width
      if (w) setShownWidth(Math.round(w))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [width])
  const start = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault()
    // measured from the list's own edge (start side of the body)
    const handle = e.currentTarget
    const body = handle.parentElement?.getBoundingClientRect()
    if (!body) return
    // CR104-06: the pointer is captured, so a release outside the window or a cancel ends the drag
    handle.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent): void => setWidth(clamp(isRtlDocument() ? body.right - ev.clientX : ev.clientX - body.left))
    const end = (): void => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
      handle.removeEventListener('lostpointercapture', end)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
    handle.addEventListener('lostpointercapture', end)
  }
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const wider = isRtlDocument() ? 'ArrowLeft' : 'ArrowRight'
    const narrower = isRtlDocument() ? 'ArrowRight' : 'ArrowLeft'
    // from the width the list has now (the automatic one is a share of the window)
    const now = width ?? e.currentTarget.previousElementSibling?.getBoundingClientRect().width ?? LIST_AUTO
    if (e.key === 'Home') setWidth(null)
    else if (e.key === wider || e.key === narrower) setWidth(clamp(now + (e.key === wider ? 24 : -24)))
    else return
    e.preventDefault()
  }
  const handle = (
    <div
      className="changes-view__splitter"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={T.changesView.listWidth}
      ref={handleRef}
      aria-valuenow={shownWidth}
      aria-valuemin={LIST_MIN}
      aria-valuemax={Math.round(window.innerWidth * 0.6)}
      title={T.changesView.listWidth}
      onPointerDown={start}
      onKeyDown={onKey}
      onDoubleClick={() => setWidth(null)}
    />
  )
  return { style: width ? ({ '--rm-changes-list-width': `min(${width}px, 60vw)` } as CSSProperties) : {}, handle }
}

const when = (iso: string): string => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

/**
 * The Changes view, in the wide middle area: one place for uncommitted changes and for
 * comparing versions. "Show" picks what (uncommitted changes by default, what the last pull brought in, the last
 * commit, any two versions); the changed items are listed on top — per requirement and per link, not file lines —
 * and the selected item's difference is shown below, old and new side by side. For uncommitted changes
 * every part of the difference can be taken back on its own (↶), or the whole item discarded.
 */
export function ChangesView(props: {
  schema: Schema
  changes: ChangesState
  git: GitState | null
  /** Why files cannot be changed right now (unsaved edit), or null. */
  blocked: string | null
  pulling: boolean
  onPull: () => void
  onRevert: (id: string, part: RevertPart) => Promise<void>
  onDiscard: (entry: CompareEntry) => Promise<void>
  /** Discards these files (several chosen items, or everything) — 0.11.0. */
  onDiscardPaths: (paths: string[], keepStaged?: boolean) => Promise<void>
  onOpenItem: (id: string) => void
  /** Opens the item on its Impact tab (theme 1b). */
  onOpenImpact?: (id: string) => void
  /** The commit box's outcome (1.0.3: the box sits at the top of this view; there is no side panel any more). */
  onCommitResult?: (r: GitResult) => void
  /** "Commit and push": push the way the Git bar does. */
  onPush?: () => void
  onClose: () => void
}) {
  const { schema, changes: c, git } = props
  const { options, data } = c
  const [tab, setTab] = useState<'items' | 'links'>('items')
  const [kinds, setKinds] = useState<Set<Kind>>(new Set())
  const [filter, setFilter] = useState('')
  const [showReviewed, setShowReviewed] = useState(false)
  const [shown, setShown] = useState(SHOW)
  const [working, setWorking] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState<string | null>(null)
  // 1.0.6 (the owner): a staging list like VS Code — confirmations for a row's or the group's discard
  const [confirmGroup, setConfirmGroup] = useState(false)
  const [ask, setAsk] = useState<null | 'nothing' | 'link'>(null)
  const [commitMode, setCommitMode] = useState<'staged' | 'all'>('staged')
  const [commitAllWithoutAsking, setCommitAllWithoutAsking] = useRemembered(COMMIT_ALL_KEY, false)
  const [announce, setAnnounce] = useState('')
  const focusAfter = useRef<{ group: Group; index: number } | null>(null)
  const listRef = useRef<HTMLUListElement | null>(null)
  // folded cards (like GitHub): kept while the view is open; a card whose change changes again opens by itself
  const [folded, setFolded] = useState<ReadonlyMap<string, string>>(new Map())
  const uncommitted = c.preset === 'uncommitted'
  const [commitOpen, setCommitOpen] = useState(false)
  const commitButton = useRef<HTMLButtonElement | null>(null)
  const [undoOpen, setUndoOpen] = useState(false)
  const undoButton = useRef<HTMLButtonElement | null>(null)
  const [listHidden, setListHidden] = useRemembered('reqochet.changesListHidden', false)
  const { style: listStyle, handle: listHandle } = useListWidth()

  const counts = useMemo(() => {
    const n: Record<Kind, number> = { added: 0, modified: 0, moved: 0, deleted: 0 }
    for (const e of data?.entries ?? []) n[e.kind]++
    return n
  }, [data])
  const visible = useMemo(() => {
    const words = filter.trim().toLowerCase()
    return (data?.entries ?? []).filter((e) => (kinds.size === 0 || kinds.has(e.kind)) && (!words || `${e.id} ${e.title} ${e.numberAfter ?? ''}`.toLowerCase().includes(words)))
  }, [data, kinds, filter])
  // staged / not staged per item, from Git's index (GitState.changes); an item without a file change counts as not staged
  const stageOf = useMemo(() => {
    const byPath = new Map((git?.changes ?? []).map((x) => [x.path, x]))
    const out = new Map<string, { staged: boolean; unstaged: boolean }>()
    for (const e of data?.entries ?? []) {
      const files = e.paths.map((p) => byPath.get(p)).filter((x) => x !== undefined)
      const staged = files.some((x) => x.staged === true)
      out.set(e.id, { staged, unstaged: files.length === 0 || files.some((x) => x.unstaged ?? !x.staged) })
    }
    return out
  }, [git, data])
  // files that are not items (schema.yaml, the folder's setup files): rows of their own, so they can be staged too
  const others = useMemo(() => (uncommitted ? (git?.changes ?? []).filter((x) => !x.id) : []), [uncommitted, git])
  const otherStaged = others.filter((x) => x.staged)
  const otherUnstaged = others.filter((x) => x.unstaged ?? !x.staged)
  const stagedList = useMemo(() => (uncommitted ? visible.filter((e) => stageOf.get(e.id)?.staged) : []), [uncommitted, visible, stageOf])
  const changeList = useMemo(() => (uncommitted ? visible.filter((e) => stageOf.get(e.id)?.unstaged !== false) : []), [uncommitted, visible, stageOf])
  const stagedAll = useMemo(() => (uncommitted ? (data?.entries ?? []).filter((e) => stageOf.get(e.id)?.staged) : []), [uncommitted, data, stageOf])
  // the cards on the right follow the list: staged first (1.0.6, UI/UX review S7)
  const cardsInOrder = useMemo(() => (uncommitted ? [...visible.filter((e) => stageOf.get(e.id)?.staged), ...visible.filter((e) => !stageOf.get(e.id)?.staged)] : visible), [uncommitted, visible, stageOf])
  // a staged item linking to a new item that is not staged: the link would point to nothing in this commit
  const brokenLinks = useMemo(() => {
    if (!data) return []
    const stagedIds = new Set(stagedAll.map((e) => e.id))
    const newUnstaged = new Set((data.entries ?? []).filter((e) => e.kind === 'added' && !stageOf.get(e.id)?.staged).map((e) => e.id))
    return data.links.filter((l) => l.change === 'added' && stagedIds.has(l.source) && newUnstaged.has(l.target))
  }, [data, stagedAll, stageOf])
  // a folded card opens by itself when its change changes again (GitHub's "Viewed"): folded = remembered and unchanged
  const foldedNow = useMemo(() => {
    if (folded.size === 0) return new Set<string>()
    const byId = new Map((data?.entries ?? []).filter((e) => folded.has(e.id)).map((e) => [e.id, e]))
    return new Set([...folded].filter(([id, key]) => byId.has(id) && foldKey(byId.get(id) as CompareEntry) === key).map(([id]) => id))
  }, [data, folded])
  const titleOf = (id: string): string => data?.entries.find((e) => e.id === id)?.title || id
  const linksAdded = data?.links.filter((l) => l.change === 'added').length ?? 0
  const linksRemoved = (data?.links.length ?? 0) - linksAdded

  const toggleKind = (k: Kind): void => {
    setShown(SHOW)
    setKinds((prev) => {
      const s = new Set(prev)
      if (s.has(k)) s.delete(k)
      else s.add(k)
      return s
    })
  }
  const act = async (op: () => Promise<void>): Promise<void> => {
    setWorking(true)
    try {
      await op()
    } catch (e) {
      c.setError(errorMessage(e))
    } finally {
      setWorking(false)
    }
  }

  /** Stages or unstages these entries' files (and other files: project settings); the focus goes to the next row (UI/UX S2). */
  const stage = (entries: CompareEntry[], on: boolean, from?: { group: Group; index: number }, extra: string[] = []): void =>
    void act(async () => {
      const paths = [...new Set([...entries.flatMap((e) => e.paths), ...extra])]
      const r = on ? await window.reqochet.stageChanges(paths) : await window.reqochet.unstageChanges(paths)
      if (from) focusAfter.current = from
      props.onCommitResult?.(r)
      if (!r.ok) c.setError(r.message)
      else setAnnounce(on ? T.staging.movedToStaged(entries.length + extra.length) : T.staging.movedToChanges(entries.length + extra.length))
    })
  const discardEntries = (entries: CompareEntry[], extra: string[] = []): Promise<void> => props.onDiscardPaths([...new Set([...entries.flatMap((e) => e.paths), ...extra])], true)
  /** "Commit N staged…": the link check, the "nothing staged" question, then the commit window. */
  const startCommit = (): void => {
    if (stagedAll.length + otherStaged.length === 0) {
      if (commitAllWithoutAsking) openCommit('all')
      else setAsk('nothing')
      return
    }
    if (brokenLinks.length > 0) setAsk('link')
    else openCommit('staged')
  }
  const openCommit = (mode: 'staged' | 'all'): void => {
    setAsk(null)
    setCommitMode(mode)
    setCommitOpen(true)
  }

  const commitLabel = (x: CompareOptions['commits'][number]): string => `${x.hash.slice(0, 7)} ${x.message} — ${x.author}, ${when(x.date)}`
  const refOptions = (withWorking: boolean) => (
    <>
      {withWorking && <option value={WORKING}>{T.compare.working}</option>}
      {options && options.refs.length > 0 && (
        <optgroup label={T.compare.refsGroup}>
          {options.refs.map((r) => (
            <option key={`${r.kind}-${r.name}`} value={r.hash}>
              {T.compare.refKinds[r.kind]} {r.name}
            </option>
          ))}
        </optgroup>
      )}
      {options && options.commits.length > 0 && (
        <optgroup label={T.compare.commitsGroup}>
          {options.commits.map((x) => (
            <option key={x.hash} value={x.hash}>
              {commitLabel(x)}
            </option>
          ))}
        </optgroup>
      )}
    </>
  )

  const locked = props.blocked ?? (working ? T.changesView.working : null)
  const offerPull = c.preset === 'lastPull' && git?.hasRemote === true && !c.pullAnswered

  // the continuous list shows a window of the changes (10,000 cards at once would freeze the window): more load as the
  // end scrolls into view, earlier ones with a button; picking an item on the left moves the window to it
  const [range, setRange] = useState({ from: 0, to: PAGE })
  const [current, setCurrent] = useState<string | null>(null)
  const scrollTo = useRef<string | null>(null)
  const diffsRef = useRef<HTMLDivElement | null>(null)
  const sentinelRef = useRef<HTMLParagraphElement | null>(null)
  // a new comparison or filter starts at the top; a Discard or ↶ (fewer entries) keeps the place
  const listKey = `${data?.from.ref ?? ''}..${data?.to.ref ?? ''}|${filter}|${[...kinds].join()}`
  const [shownKey, setShownKey] = useState(listKey)
  if (shownKey !== listKey) {
    setShownKey(listKey)
    setRange({ from: 0, to: PAGE })
    setCurrent(null)
  } else if (range.from > 0 && range.from >= visible.length) {
    setRange({ from: Math.max(0, visible.length - PAGE), to: visible.length })
  }
  // the change at the top of the right side is marked on the left; before any scrolling, the first one
  const shownCurrent = current ?? cardsInOrder[range.from]?.id ?? null
  const goTo = (id: string): void => {
    const k = cardsInOrder.findIndex((e) => e.id === id)
    if (k < 0) return
    // a folded card opens when its row is picked
    if (foldedNow.has(id))
      setFolded((m) => {
        const n = new Map(m)
        n.delete(id)
        return n
      })
    setCurrent(id)
    c.select(id)
    if (k < range.from || k >= range.to) setRange({ from: k, to: Math.min(visible.length, k + PAGE) })
    scrollTo.current = id
  }
  // after a stage / unstage: the next row of the same group, else the previous, else the group's header button
  useEffect(() => {
    const f = focusAfter.current
    if (!f || !listRef.current) return
    focusAfter.current = null
    const rows = [...listRef.current.querySelectorAll<HTMLElement>(`[data-group="${f.group}"] button.compare__file`)]
    const target = rows[Math.min(f.index, rows.length - 1)] ?? listRef.current.querySelector<HTMLElement>(`[data-group-head="${f.group}"] button`) ?? listRef.current.querySelector<HTMLElement>('button.compare__file')
    target?.focus()
  })
  // after the render that shows the picked card
  useEffect(() => {
    const id = scrollTo.current
    if (!id) return
    const el = diffsRef.current?.querySelector(`[data-id="${CSS.escape(id)}"]`)
    if (el) {
      el.scrollIntoView({ block: 'start' })
      scrollTo.current = null
    }
  })
  useEffect(() => {
    const el = sentinelRef.current
    if (!el) return
    const io = new IntersectionObserver((seen) => {
      if (!seen.some((x) => x.isIntersecting)) return
      // at most MAX_CARDS are drawn: the oldest leave at the top ("Show earlier changes" brings them back) —
      setRange((r) => {
        const to = Math.min(visible.length, r.to + PAGE)
        return { from: Math.max(r.from, to - MAX_CARDS), to }
      })
    }, { root: diffsRef.current, rootMargin: '400px' })
    io.observe(el)
    return () => io.disconnect()
  }, [range, visible.length, tab])
  // the left list follows the scrolling: the first card at the top is marked there
  useEffect(() => {
    const box = diffsRef.current
    if (!box) return
    const onScroll = (): void => {
      const top = box.getBoundingClientRect().top
      for (const card of box.querySelectorAll<HTMLElement>('.compare__card')) {
        if (card.getBoundingClientRect().bottom > top + 8) {
          setCurrent(card.dataset['id'] ?? null)
          return
        }
      }
    }
    box.addEventListener('scroll', onScroll, { passive: true })
    return () => box.removeEventListener('scroll', onScroll)
  }, [range, tab])

  const [exported, setExported] = useState<string | null>(null)
  const exportAs = async (format: 'csv' | 'markdown'): Promise<void> => {
    if (!data) return
    try {
      const r = await window.reqochet.exportCompare(data.from.ref, data.to.ref, format)
      if (r.ok) setExported(r.path)
      else if (!r.canceled) c.setError(r.message)
    } catch (e) {
      c.setError(errorMessage(e))
    }
  }


  // ---- 1.0.6 staging list (the owner, 7 Dec 2026; mockup round 3) ----
  const showPush = git !== null && git.hasRemote && (git.ahead > 0 || (git.pendingBaselines ?? 0) > 0 || !git.upstream)
  const stagingTop = git && (
    <li className="staging__top">
      <div className="staging__git">
        <span className="chip staging__branch" title={T.staging.branchTooltip(git.branch ?? T.git.noBranch)}>
          <Icon name="branch" />
          <span dir="ltr" className="staging__branch-name">
            {git.detached ? T.git.noBranch : (git.branch ?? '—')}
          </span>
        </span>
        <span className="toolbar__spacer" />
        {git.hasRemote && (
          <button type="button" className="icon-btn icon-btn--small staging__pull" title={props.blocked ?? T.git.pullTooltip} disabled={props.pulling || props.blocked !== null} onClick={props.onPull}>
            <Icon name="refresh" />
            <span className="sr-only">{T.git.pullN(0)}</span>
            {git.behind > 0 && <span className="staging__count">{git.behind}</span>}
          </button>
        )}
        {showPush && props.onPush && (
          <button type="button" className="btn btn--small btn--accent" title={props.blocked ?? T.git.pushTooltip} disabled={props.pulling || props.blocked !== null || locked !== null} onClick={props.onPush}>
            {git.ahead === 0 && (git.pendingBaselines ?? 0) > 0 ? T.git.pushBaselines(git.pendingBaselines ?? 0) : T.git.push(git.ahead)}
          </button>
        )}
      </div>
      {uncommitted && (
        <>
      <button type="button" className="btn btn--primary staging__commit" ref={commitButton} aria-expanded={commitOpen} aria-controls="commit-panel" disabled={locked !== null} title={locked ?? T.staging.commitTooltip} onClick={startCommit}>
        {stagedAll.length + otherStaged.length > 0 ? T.staging.commitStaged(stagedAll.length + otherStaged.length) : T.changesView.openCommit}
      </button>
      <p className="staging__hint muted-inline">
        <span>{T.staging.hint}</span>
        {git.canUndoCommit && git.lastCommitMessage && (
          <button type="button" className="link-btn" ref={undoButton} onClick={() => setUndoOpen(true)} title={T.changesPanel.undoTooltip}>
            {T.changesPanel.undoCommit}
          </button>
        )}
      </p>
        </>
      )}
      <span className="sr-only" role="status" aria-live="polite">
        {announce}
      </span>
    </li>
  )
  const rowFor = (e: CompareEntry, g: Group, index: number): ReactElement => {
    const st = stageOf.get(e.id)
    const both = g === 'changes' && st?.staged === true
    const confirming = g === 'changes' && confirmDiscard === `row:${e.id}`
    return (
      <li key={`${g}:${e.id}`} className="changes-view__item staging__row">
        <button
          type="button"
          className={e.id === shownCurrent ? 'compare__file compare__row--selected' : 'compare__file'}
          aria-current={e.id === shownCurrent ? 'true' : undefined}
          title={`${e.summary}\n${g === 'staged' ? T.staging.unstageKey : T.staging.stageKey}`}
          data-index={index}
          onClick={() => goTo(e.id)}
          onKeyDown={(ev) => {
            // Space stages / unstages the row (Enter shows it, as a click)
            if (ev.key === ' ') {
              ev.preventDefault()
              stage([e], g === 'changes', { group: g, index })
            }
          }}
        >
          <span className={`changes__kind changes__kind--${e.kind === 'modified' ? 'modified' : e.kind === 'moved' ? 'renamed' : e.kind}`} title={kindLabel(e.kind)}>
            {KIND_LETTER[e.kind]}
          </span>
          <span className="compare__number">{numberLabel(e)}</span>
          <span className="compare__file-text">
            <span className="compare__name" dir="auto">
              {e.title || T.common.noTitle}
            </span>
            <span className="compare__file-id">{e.id}</span>
          </span>
          {both && <span className="chip staging__since">{T.staging.sinceStaged}</span>}
          {e.kind === 'modified' && e.contentChanged && e.incoming > 0 && (
            <span className="compare__impact" title={T.compare.impactTooltip}>
              {T.compare.impact(e.incoming)}
            </span>
          )}
        </button>
        {confirming ? (
          <span className="actions staging__confirm">
            <button type="button" className="btn btn--small btn--danger" disabled={locked !== null} onClick={() => void act(async () => {
                await discardEntries([e])
                setConfirmDiscard(null)
              })}>
              {e.kind === 'added' && !both ? T.changesPanel.deleteIt : T.changesPanel.undoChange}
            </button>
            <button type="button" className="btn btn--small" onClick={() => setConfirmDiscard(null)}>
              {T.changesPanel.keep}
            </button>
          </span>
        ) : g === 'staged' ? (
          <button type="button" className="icon-btn icon-btn--small" aria-label={T.staging.unstage(e.title || e.id)} title={`${T.staging.unstage(e.title || e.id)} (${T.staging.spaceKey})`} disabled={locked !== null} onClick={() => stage([e], false, { group: g, index })}>
            <Icon name="minus" />
          </button>
        ) : (
          <>
            <button type="button" className="icon-btn icon-btn--small" aria-label={T.staging.discard(e.title || e.id)} title={both ? T.staging.discardBackToStaged : e.kind === 'added' ? T.changesPanel.discardNewTooltip : T.changesPanel.discardTooltip} disabled={locked !== null} onClick={() => setConfirmDiscard(`row:${e.id}`)}>
              <Icon name="undo" />
            </button>
            <button type="button" className="icon-btn icon-btn--small" aria-label={T.staging.stage(e.title || e.id)} title={`${T.staging.stage(e.title || e.id)} (${T.staging.spaceKey})`} disabled={locked !== null} onClick={() => stage([e], true, { group: g, index })}>
              <Icon name="plus" />
            </button>
          </>
        )}
      </li>
    )
  }
  const group = (g: Group, list: CompareEntry[], extra: ItemChange[] = []): ReactElement => (
    <li className="staging__group" data-group={g}>
      <div className="staging__head" data-group-head={g}>
        <h3 className="staging__title">{g === 'staged' ? T.staging.staged : T.staging.changes}</h3>
        <span className="chip">{list.length + extra.length}</span>
        <span className="toolbar__spacer" />
        {g === 'changes' && list.length + extra.length > 0 && confirmGroup ? (
          <span className="actions">
            <span className="staging__ask">{T.staging.discardAllAsk(list.length + extra.length)}</span>
            <button type="button" className="btn btn--small btn--danger" disabled={locked !== null} onClick={() => void act(async () => {
                await discardEntries(list, extra.map((x) => x.path))
                setConfirmGroup(false)
              })}>
              {T.changesView.discardAll}
            </button>
            <button type="button" className="btn btn--small" onClick={() => setConfirmGroup(false)}>
              {T.changesPanel.keep}
            </button>
          </span>
        ) : (
          <>
            {g === 'changes' && list.length + extra.length > 0 && (
              <button type="button" className="btn btn--small btn--danger-outline" disabled={locked !== null} title={locked ?? T.staging.discardAllTooltip} onClick={() => setConfirmGroup(true)}>
                {T.staging.discardAll}
              </button>
            )}
            {list.length + extra.length > 0 && (
              <button type="button" className="btn btn--small" disabled={locked !== null} title={locked ?? undefined} onClick={() => stage(list, g === 'changes', undefined, extra.map((x) => x.path))}>
                {g === 'staged' ? T.staging.unstageAll : T.staging.stageAll}
              </button>
            )}
          </>
        )}
      </div>
      <ul className="staging__rows">
        {list.length === 0 && extra.length === 0 ? <li className="muted-inline staging__empty">{g === 'staged' ? T.staging.emptyStaged : T.staging.emptyChanges}</li> : list.slice(0, shown).map((e, i) => rowFor(e, g, i))}
        {extra.map((x) => (
          <li key={`${g}:${x.path}`} className="changes-view__item staging__row staging__row--file">
            <span className="compare__file staging__file" title={x.path}>
              <span className="changes__kind changes__kind--modified">S</span>
              <span className="compare__file-text">
                <span className="compare__name">{x.label}</span>
              </span>
            </span>
            {g === 'staged' ? (
              <button type="button" className="icon-btn icon-btn--small" aria-label={T.staging.unstage(x.label)} title={T.staging.unstage(x.label)} disabled={locked !== null} onClick={() => stage([], false, undefined, [x.path])}>
                <Icon name="minus" />
              </button>
            ) : (
              <button type="button" className="icon-btn icon-btn--small" aria-label={T.staging.stage(x.label)} title={T.staging.stage(x.label)} disabled={locked !== null} onClick={() => stage([], true, undefined, [x.path])}>
                <Icon name="plus" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </li>
  )
  // ↑ / ↓ move between the rows of the list (one Tab stop per row button; the row's own buttons follow it)
  const onListKey = (ev: ReactKeyboardEvent): void => {
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>('button.compare__file') ?? [])]
    const at = rows.indexOf(document.activeElement as HTMLElement)
    if (at < 0) return
    ev.preventDefault()
    rows[Math.max(0, Math.min(rows.length - 1, at + (ev.key === 'ArrowDown' ? 1 : -1)))]?.focus()
  }

  const bar = (
    // 1.0.4 (the owner): one bar for everything — what to show, the filters, choosing and discarding, Commit, Close
    <div className="changes-view__bar" role="toolbar" aria-label={T.changesView.bar}>
      <button
        type="button"
        className="icon-btn"
        aria-label={listHidden ? T.changesView.showList : T.changesView.hideList}
        title={listHidden ? T.changesView.showList : T.changesView.hideList}
        onClick={() => setListHidden(!listHidden)}
        disabled={!data || tab !== 'items'}
      >
        <Icon name="sidebar" />
      </button>
      <h2 className="compare__title">{T.changesView.title}</h2>
      <select
        className="input compare__preset"
        aria-label={T.changesView.show}
        value={c.preset}
        onChange={(e) => {
          c.choose(e.target.value as Preset)
          setShown(SHOW)
          setConfirmDiscard(null)
          setConfirmGroup(false)
        }}
        disabled={!options}
      >
        <option value="uncommitted">{T.changesView.uncommitted(git?.changes.length ?? 0, new Set((git?.changes ?? []).flatMap((c) => (c.id ? [c.id] : []))).size)}</option>
        <option value="lastPull" disabled={!options?.lastPull}>
          {T.compare.lastPull(options?.lastPull ? when(options.lastPull.date) : null)}
        </option>
        <option value="lastCommit" disabled={(options?.commits.length ?? 0) < 2}>
          {T.compare.lastCommit}
        </option>
        <option value="custom">{T.compare.custom}</option>
        <option value="branch">{T.compare.branch}</option>
      </select>
      {data && (
        <span className="compare__chips" role="group" aria-label={T.compare.show}>
          {/* only the kinds that occur (no "Added 0"); Links shows the changed links instead of the items */}
          {KINDS.filter((k) => counts[k] > 0).map((k) => (
            <button
              key={k}
              type="button"
              className={kinds.has(k) && tab === 'items' ? `chip chip--${k} chip--on` : `chip chip--${k}`}
              aria-pressed={kinds.has(k) && tab === 'items'}
              onClick={() => {
                setTab('items')
                toggleKind(k)
              }}
            >
              {kindLabel(k)} {counts[k]}
            </button>
          ))}
          <button type="button" className={tab === 'links' ? 'chip chip--on' : 'chip'} aria-pressed={tab === 'links'} onClick={() => setTab(tab === 'links' ? 'items' : 'links')}>
            {T.compare.linksChip(linksAdded, linksRemoved)}
          </button>
          {data.schema && <span className="chip chip--static chip--warn">{T.compare.schemaChanged}</span>}
        </span>
      )}
      {data && <input className="input compare__filter" type="search" placeholder={T.compare.filter} aria-label={T.compare.filterLabel} value={filter} onChange={(e) => setFilter(e.target.value)} />}
      {/* UI-1 (UI/UX review 1.0.4): Export, Commit… and Close stay together at the end; only the rest wraps */}
      <span className="changes-view__end">
      {!uncommitted && data && (
        <>
          <button type="button" className="btn" onClick={() => void exportAs('csv')} title={T.compare.exportCsvTooltip}>
            {T.compare.exportCsv}
          </button>
          <button type="button" className="btn" onClick={() => void exportAs('markdown')} title={T.compare.exportMdTooltip}>
            {T.compare.exportMd}
          </button>
        </>
      )}
      {/* 1.0.6 (the owner): Commit, Undo commit and the Git actions moved to the top of the list; Close is an icon */}
      <button type="button" className="icon-btn" aria-label={T.changesView.close} title={T.changesView.close} onClick={props.onClose}>
        <Icon name="close" />
      </button>
      </span>
    </div>
  )

  return (
    <section className="changes-view" aria-label={T.changesView.label}>
    <div className="compare">
      {bar}
      {exported && (
        <p className="compare__pull" role="status">
          {T.compare.exportedTo(exported)}{' '}
          <button type="button" className="link-btn" onClick={() => void window.reqochet.showInFolder(exported)}>
            {T.exportDialog.showInFolder}
          </button>
        </p>
      )}
      {c.preset === 'custom' && options && (
        <div className="compare__custom">
          <label className="field">
            <span className="field__label">{T.compare.from}</span>
            <select className="input" aria-label={T.compare.fromLabel} value={c.custom.from} onChange={(e) => c.setCustom((x) => ({ ...x, from: e.target.value }))}>
              <option value="">{T.compare.choose}</option>
              {refOptions(false)}
            </select>
          </label>
          <label className="field">
            <span className="field__label">{T.compare.to}</span>
            <select className="input" aria-label={T.compare.toLabel} value={c.custom.to} onChange={(e) => c.setCustom((x) => ({ ...x, to: e.target.value }))}>
              {refOptions(true)}
            </select>
          </label>
        </div>
      )}

      {c.preset === 'branch' && options && (
        <div className="compare__custom">
          <label className="field">
            <span className="field__label">{T.compare.branchLabel}</span>
            <select className="input" aria-label={T.compare.branchLabel} value={c.branch?.name ?? ''} onChange={(e) => void c.chooseBranch(e.target.value)}>
              <option value="">{T.compare.choose}</option>
              {options.refs
                .filter((r) => r.kind !== 'tag' && !(r.kind === 'branch' && r.name === git?.branch))
                .map((r) => (
                  <option key={`${r.kind}-${r.name}`} value={r.name}>
                    {T.compare.refKinds[r.kind]} {r.name}
                  </option>
                ))}
            </select>
          </label>
          {c.branch && <p className="muted-inline">{T.compare.branchRange(c.branch.name)}</p>}
        </div>
      )}

      {offerPull && (
        <div className="notice compare__offer" role="alertdialog" aria-label={T.git.pullFirstLabel}>
          <span>{T.changesView.pullFirst}</span>
          <span className="actions">
            <button
              type="button"
              className="btn btn--small btn--primary"
              disabled={props.pulling || props.blocked !== null}
              title={props.blocked ?? undefined}
              onClick={() => {
                c.answerPull()
                props.onPull()
              }}
            >
              {props.pulling ? T.compare.pulling : T.changesView.pullFirstButton}
            </button>
            <button type="button" className="btn btn--small" onClick={c.answerPull}>
              {T.changesView.withoutPull}
            </button>
          </span>
        </div>
      )}

      {c.error && <p className="notice notice--error" role="alert">{c.error}</p>}
      {!c.range && options && <p className="muted compare__empty">{T.compare.nothingYet}</p>}
      {c.loading && <p className="muted compare__empty" role="status">{T.compare.comparing}</p>}

      {data && (
        <>
          {!uncommitted && (
            <p className="compare__range">
              <span className="muted-inline">{T.compare.rangeFrom}</span> {data.from.label} <span className="muted-inline">{T.compare.rangeTo}</span> {data.to.label}
            </p>
          )}
          {/* the schema details fold away; the chip above already says the settings changed */}
          {data.schema && (
            <details className="compare__schema">
              <summary>{T.compare.schemaChanged}</summary>
              <p className="notice notice--warn">{T.compare.schema(describeSchema(data.schema))}</p>
            </details>
          )}

          {/* CR106-03: with the list hidden or the Links tab open, the Git area (branch, Pull, Push, Commit) sits on its own
              — the top bar does not show them while this view is open */}
          {git && props.onCommitResult && (listHidden || tab === 'links') && !(data.entries.length === 0 && data.reviewedOnly.length === 0) && (
            <ul className="compare__files staging__only" aria-label={T.compare.changedItems}>
              {stagingTop}
            </ul>
          )}
          {tab === 'items' ? (
            data.entries.length === 0 && data.reviewedOnly.length === 0 ? (
              git && props.onCommitResult ? (
                // 1.0.6: the Git area (branch, Pull, Push) stays at hand with nothing to show; project settings that
                // changed alone are still listed, to stage or discard (CR106-04)
                <ul className="compare__list compare__files compare__files--empty scroll" aria-label={T.compare.changedItems}>
                  {stagingTop}
                  {uncommitted && others.length > 0 ? (
                    <>
                      {group('staged', [], otherStaged)}
                      {group('changes', [], otherUnstaged)}
                    </>
                  ) : (
                    <li className="muted compare__empty">{uncommitted ? T.changesPanel.none : T.compare.noChange}</li>
                  )}
                </ul>
              ) : (
                <p className="muted compare__empty">{uncommitted ? T.changesPanel.none : T.compare.noChange}</p>
              )
            ) : (
              //c: the changed items on the left like the files of a GitHub pull request,
              // every change one after another on the right
              <div className={listHidden ? 'compare__body compare__body--no-list' : 'compare__body'} style={listStyle}>
                {!listHidden && (
                <ul className="compare__list compare__files scroll" aria-label={T.compare.changedItems} ref={listRef} onKeyDown={onListKey}>
                  {git && props.onCommitResult && stagingTop}
                  {uncommitted ? (
                    <>
                      {group('staged', stagedList, otherStaged)}
                      {group('changes', changeList, otherUnstaged)}
                    </>
                  ) : (
                    <>
                  {visible.slice(0, shown).map((e) => (
                      <li key={e.id}>
                        <button
                          type="button"
                          className={e.id === shownCurrent ? 'compare__file compare__row--selected' : 'compare__file'}
                          aria-current={e.id === shownCurrent ? 'true' : undefined}
                          title={e.summary}
                          onClick={() => goTo(e.id)}
                        >
                          <span className={`changes__kind changes__kind--${e.kind === 'modified' ? 'modified' : e.kind === 'moved' ? 'renamed' : e.kind}`} title={kindLabel(e.kind)}>
                            {KIND_LETTER[e.kind]}
                          </span>
                          <span className="compare__number">{numberLabel(e)}</span>
                          <span className="compare__file-text">
                            <span className="compare__name" dir="auto">
                              {e.title || T.common.noTitle}
                            </span>
                            <span className="compare__file-id">{e.id}</span>
                          </span>
                          {e.kind === 'modified' && e.contentChanged && e.incoming > 0 && (
                            <span className="compare__impact" title={T.compare.impactTooltip}>
                              {T.compare.impact(e.incoming)}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                    </>
                  )}
                  {visible.length > shown && (
                    <li>
                      <button type="button" className="link-btn compare__more" onClick={() => setShown((x) => x + SHOW)}>
                        {T.compare.showMore(visible.length - shown)}
                      </button>
                    </li>
                  )}
                  {visible.length === 0 && data.reviewedOnly.length === 0 && <li className="muted compare__empty">{T.compare.noMatch}</li>}
                  {/* items whose file changed only by a link review: one row in the list, like the others (0.15.1 step 3) */}
                  {data.reviewedOnly.length > 0 && (
                    <li className="compare__reviewed">
                      <button type="button" className="compare__file compare__row--reviewed" aria-expanded={showReviewed} onClick={() => setShowReviewed((v) => !v)}>
                        <span className="changes__kind changes__kind--reviewed" title={T.compare.reviewedTooltip}>
                          L
                        </span>
                        <span className="compare__name">
                          <Chevron open={showReviewed} /> {T.compare.reviewedOnly(data.reviewedOnly.length)}
                        </span>
                      </button>
                      {showReviewed && (
                        <span className="compare__reviewed-ids">
                          <span className="muted-inline">{T.compare.reviewedWhy}</span>
                          {data.reviewedOnly.slice(0, 500).map((id) => (
                            <button key={id} type="button" className="link-btn tree__id" title={T.compare.openTooltip} onClick={() => props.onOpenItem(id)}>
                              {id}
                            </button>
                          ))}
                          {data.reviewedOnly.length > 500 && T.common.ellipsis}
                        </span>
                      )}
                    </li>
                  )}
                </ul>
                )}
                {!listHidden && listHandle}

                <div className="compare__diffs scroll" ref={diffsRef} role="region" aria-label={T.compare.allChanges}>
                  {range.from > 0 && (
                    <button type="button" className="btn btn--small compare__earlier" onClick={() => setRange((r) => ({ from: Math.max(0, r.from - PAGE), to: r.to }))}>
                      {T.compare.showEarlier(range.from)}
                    </button>
                  )}
                  {/* 1.0.6: Collapse all / Expand all above the first item (like GitHub) */}
                  <div className="compare__fold-all">
                    <button type="button" className="icon-btn icon-btn--small" aria-label={T.staging.collapseAll} title={T.staging.collapseAll} onClick={() => setFolded(new Map(cardsInOrder.map((e) => [e.id, foldKey(e)])))}>
                      <Icon name="collapseAll" />
                    </button>
                    <button type="button" className="icon-btn icon-btn--small" aria-label={T.staging.expandAll} title={T.staging.expandAll} disabled={foldedNow.size === 0} onClick={() => setFolded(new Map())}>
                      <Icon name="expandAll" />
                    </button>
                  </div>
                  {cardsInOrder.slice(range.from, range.to).map((e) => {
                    const st = uncommitted ? stageOf.get(e.id) : undefined
                    const isFolded = foldedNow.has(e.id)
                    const fold = (): void =>
                      setFolded((m) => {
                        const n = new Map(m)
                        if (n.has(e.id)) n.delete(e.id)
                        else n.set(e.id, foldKey(e))
                        return n
                      })
                    return (
                    <section key={e.id} className={isFolded ? 'compare__card compare__card--folded' : 'compare__card'} data-id={e.id} aria-label={T.compare.detailLabel(e.id)}>
                      <header className="changes-view__detail-head compare__card-head">
                        <button type="button" className="icon-btn icon-btn--small compare__fold" aria-expanded={!isFolded} aria-label={T.staging.fold(e.title || e.id)} title={isFolded ? T.staging.expand : T.staging.collapse} onClick={fold}>
                          <Chevron open={!isFolded} />
                        </button>
                        <span className={`changes__kind changes__kind--${e.kind === 'modified' ? 'modified' : e.kind === 'moved' ? 'renamed' : e.kind}`} title={kindLabel(e.kind)}>
                          {KIND_LETTER[e.kind]}
                        </span>
                        <span className="compare__number">{numberLabel(e)}</span>
                        <span className="tree__id">{e.id}</span>
                        <strong className="compare__detail-title" dir="auto">
                          {e.title || T.common.noTitle}
                        </strong>
                        {st?.staged && <span className="chip staging__chip">{T.staging.stagedChip}</span>}
                        <span className="muted-inline">
                          {typeName(schema, e.type)} · {e.summary}
                        </span>
                        <span className="toolbar__spacer" />
                        {e.kind !== 'deleted' && (
                          <button type="button" className="icon-btn icon-btn--small" aria-label={T.compare.openItem} title={T.compare.openItem} onClick={() => props.onOpenItem(e.id)}>
                            <Icon name="external" />
                          </button>
                        )}
                      </header>
                      {!isFolded && (
                        <>
                          {st?.staged && <p className="muted staging__note">{st.unstaged ? T.staging.bothNote : T.staging.stagedNote}</p>}
                          {e.kind === 'modified' && e.contentChanged && e.incoming > 0 && (
                            <p className="notice notice--warn">
                              {T.compare.suspectWarning(e.incoming)}
                              {e.kind === 'modified' && props.onOpenImpact && (
                                <>
                                  {' '}
                                  <button type="button" className="link-btn" title={T.trace.impactHint} onClick={() => props.onOpenImpact?.(e.id)}>
                                    {T.staging.showThem}
                                  </button>
                                </>
                              )}
                            </p>
                          )}
                          <ChangeView
                            key={`${data.from.ref}..${data.to.ref}:${e.id}`}
                            schema={schema}
                            diff={e.diff}
                            unreadable={e.unreadable}
                            revertLocked={locked}
                            {...(uncommitted && !st?.staged ? { onRevert: (part: RevertPart) => void act(() => props.onRevert(e.id, part)) } : {})}
                          />
                        </>
                      )}
                    </section>
                    )
                  })}
                  {range.to < visible.length && (
                    <p className="muted-inline compare__sentinel" ref={sentinelRef}>
                      {T.compare.loadingMore}
                    </p>
                  )}
                </div>
              </div>
            )
          ) : (
            <LinkList schema={schema} links={data.links} filter={filter} onOpen={(id) => {
              setTab('items')
              goTo(id)
            }} />
          )}
          {shownOther(data.otherFiles).length > 0 && <p className="muted-inline compare__other">{T.compare.otherFiles(shownOther(data.otherFiles).join(', '))}</p>}
        </>
      )}
    </div>
      {ask === 'nothing' && (
        <AskDialog
          title={T.staging.nothingTitle}
          body={<p>{T.staging.nothingAsk(git?.changes.length ?? 0)}</p>}
          check={{ label: T.staging.dontAsk, note: T.staging.dontAskNote }}
          buttons={[
            { label: T.staging.commitAll(git?.changes.length ?? 0), onClick: (ticked) => {
                if (ticked) setCommitAllWithoutAsking(true)
                openCommit('all')
              } },
            { label: T.common.cancel, primary: true, focus: true, onClick: () => setAsk(null) }
          ]}
          onClose={() => setAsk(null)}
        />
      )}
      {ask === 'link' && (
        <AskDialog
          title={T.staging.linkTitle}
          body={
            <>
              <p>{T.staging.linkAsk}</p>
              <ul className="staging__links">
                {brokenLinks.slice(0, 10).map((l) => (
                  <li key={`${l.source}>${l.target}`}>{T.staging.linkRow(titleOf(l.source), titleOf(l.target))}</li>
                ))}
                {brokenLinks.length > 10 && <li>{T.staging.andMore(brokenLinks.length - 10)}</li>}
              </ul>
            </>
          }
          buttons={[
            { label: T.staging.stageToo, primary: true, focus: true, onClick: () => {
                const targets = new Set(brokenLinks.map((l) => l.target))
                const entries = (data?.entries ?? []).filter((e) => targets.has(e.id))
                void act(async () => {
                  const r = await window.reqochet.stageChanges([...new Set(entries.flatMap((e) => e.paths))])
                  props.onCommitResult?.(r)
                  if (r.ok) openCommit('staged')
                  else c.setError(r.message)
                })
              } },
            { label: T.staging.commitAnyway, onClick: () => openCommit('staged') },
            { label: T.common.cancel, onClick: () => setAsk(null) }
          ]}
          onClose={() => setAsk(null)}
        />
      )}
      {undoOpen && git?.lastCommitMessage && props.onCommitResult && (
        <UndoCommitDialog
          message={git.lastCommitMessage}
          onResult={props.onCommitResult}
          onClose={() => {
            setUndoOpen(false)
            undoButton.current?.focus()
          }}
        />
      )}
      {/* CR104-04: kept while the view is open (only hidden), so a message typed and closed is still there */}
      {uncommitted && git && props.onCommitResult && (
        <CommitPanel
          open={commitOpen}
          git={git}
          mode={commitMode}
          going={[...(commitMode === 'staged' ? stagedAll : (data?.entries ?? [])).map((e) => e.title || e.id), ...(commitMode === 'staged' ? otherStaged : others).map((x) => x.label)]}
          blocked={props.blocked}
          onResult={props.onCommitResult}
          {...(props.onPush ? { onPush: props.onPush } : {})}
          onClose={() => {
            setCommitOpen(false)
            commitButton.current?.focus()
          }}
        />
      )}
    </section>
  )
}

/**
 * The commit panel (1.0.4, the owner): opens beside the changes like the "new item" panel — summary, optional details,
 * author with "Change…", what gets committed, then Commit (and Commit and push). Esc or × closes it.
 */
/** A small question window (1.0.6): buttons in order; the one with `focus` gets the keyboard (Enter); Esc cancels. */
function AskDialog(props: { title: string; body: ReactElement; check?: { label: string; note: string }; buttons: { label: string; primary?: boolean; focus?: boolean; onClick: (ticked: boolean) => void }[]; onClose: () => void }): ReactElement {
  const [ticked, setTicked] = useState(false)
  const first = useRef<HTMLButtonElement | null>(null)
  useEffect(() => first.current?.focus(), [])
  return (
    <div className="modal modal--top" role="presentation">
      <div
        className="modal__panel modal__panel--narrow"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="ask-title"
        aria-describedby="ask-body"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            props.onClose()
          }
        }}
      >
        <header className="modal__header">
          <h2 id="ask-title">{props.title}</h2>
        </header>
        <div className="modal__body" id="ask-body">
          {props.body}
          {props.check && (
            <label className="check staging__check">
              <input type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} />
              <span>
                {props.check.label}
                <br />
                <span className="muted-inline">{props.check.note}</span>
              </span>
            </label>
          )}
        </div>
        <footer className="modal__footer">
          {props.buttons.map((b) => (
            <button key={b.label} type="button" ref={b.focus ? first : undefined} className={b.primary ? 'btn btn--primary' : 'btn'} onClick={() => b.onClick(ticked)}>
              {b.label}
            </button>
          ))}
        </footer>
      </div>
    </div>
  )
}

/** Asks once before taking back the last (not pushed) commit; its changes stay as uncommitted changes. */
function UndoCommitDialog(props: { message: string; onResult: (r: GitResult) => void; onClose: () => void }): ReactElement {
  const keep = useRef<HTMLButtonElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => keep.current?.focus(), [])
  const undo = async (): Promise<void> => {
    setBusy(true)
    try {
      const r = await window.reqochet.undoLastCommit()
      props.onResult(r)
      if (r.ok) props.onClose()
      else setError(r.message)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="modal" role="presentation">
      <div
        className="modal__panel modal__panel--narrow"
        role="dialog"
        aria-modal="true"
        aria-labelledby="undo-commit-title"
        aria-describedby="undo-commit-ask"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            props.onClose()
          }
        }}
      >
        <header className="modal__header">
          <h2 id="undo-commit-title">{T.changesPanel.undoCommit}</h2>
        </header>
        <div className="modal__body">
          <p id="undo-commit-ask">{T.changesPanel.undoAsk(props.message)}</p>
          {error && (
            <p className="notice notice--error" role="alert">
              {error}
            </p>
          )}
        </div>
        <footer className="modal__footer">
          <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void undo()}>
            {T.changesPanel.undoCommit}
          </button>
          <button type="button" className="btn" ref={keep} onClick={props.onClose}>
            {T.changesPanel.keep}
          </button>
        </footer>
      </div>
    </div>
  )
}

function CommitPanel(props: { open: boolean; git: GitState; mode: 'staged' | 'all'; going: string[]; blocked: string | null; onResult: (r: GitResult) => void; onPush?: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null)
  // opened: the keyboard starts in the summary
  useEffect(() => {
    if (props.open) ref.current?.querySelector<HTMLInputElement>('.changes__commit input')?.focus()
  }, [props.open])
  // 1.0.5 (the owner): a small window in the middle, like "New document" — not a side panel. It stays mounted (hidden)
  // while the Changes view is open, so a typed message survives closing it (CR104-04).
  return (
    <div className="modal" role="presentation" hidden={!props.open}>
      <div
        id="commit-panel"
        ref={ref}
        className="modal__panel modal__panel--narrow commit-panel"
        role="dialog"
        aria-modal="true"
        aria-label={T.changesView.commitLabel}
        onKeyDown={(e) => {
          // CR104-05: Esc inside the "Change…" form or a confirmation is left to them
          if (e.key === 'Escape' && !(e.target as HTMLElement).closest('.changes__identity, .changes__undo')) {
            e.stopPropagation()
            props.onClose()
          }
        }}
      >
        <header className="modal__header">
          <h2 className="modal__title">{T.changesView.commitTitle}</h2>
          <button type="button" className="icon-btn" aria-label={T.common.close} title={T.common.close} onClick={props.onClose}>
            <Icon name="close" />
          </button>
        </header>
        <div className="modal__body commit-panel__body">
          {/* with nothing to commit only "Undo last commit" is left here; the view says "No uncommitted changes" once */}
          <CommitTools
            state={props.git}
            blockedReason={props.blocked}
            // a done commit (or undo) closes the window, like "New document" after Create
            onResult={(r) => {
              props.onResult(r)
              if (r.ok) props.onClose()
            }}
            note={T.changesPanel.subtitle}
            staged={props.mode === 'staged'}
            going={props.going}
            {...(props.onPush ? { onPush: props.onPush } : {})}
          />
        </div>
      </div>
    </div>
  )
}

function LinkList({ schema, links, filter, onOpen }: { schema: Schema; links: LinkChange[]; filter: string; onOpen: (id: string) => void }) {
  const words = filter.trim().toLowerCase()
  const shown = links.filter((l) => !words || `${l.source} ${l.target}`.toLowerCase().includes(words))
  if (links.length === 0) return <p className="muted compare__empty">{T.compare.noLinks}</p>
  return (
    <ul className="compare__list changes-view__list scroll" aria-label={T.compare.changedLinks}>
      {shown.map((l) => (
        <li key={`${l.change}-${l.source}-${l.type}-${l.target}`} className="compare__link">
          <span className={l.change === 'added' ? 'changes__kind changes__kind--added' : 'changes__kind changes__kind--deleted'} title={l.change}>
            {l.change === 'added' ? '+' : '−'}
          </span>
          <button type="button" className="link-btn tree__id" onClick={() => onOpen(l.source)}>
            {l.source}
          </button>
          <span className="muted-inline">{linkName(schema, l.type)}</span>
          <span className="tree__id">{l.target}</span>
          <span className="muted-inline">— {l.change === 'added' ? T.compare.linkAdded : T.compare.linkRemoved}</span>
        </li>
      ))}
    </ul>
  )
}

/** Git's own helper files (.gitkeep keeps an empty folder, .gitattributes sets line endings) mean nothing to a reader. */
function shownOther(files: string[]): string[] {
  return files.filter((f) => !/(^|[\\/])\.git(keep|attributes)$/.test(f))
}
